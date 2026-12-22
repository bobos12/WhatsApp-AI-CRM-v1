import { Router } from 'express';
import { prisma } from '../../lib/prisma';
import { authMiddleware, checkPermission } from '../../auth/auth.middleware';
import { assertTeamAccess, HttpError, NotFoundError, teamScope, isManager, type AuthActor } from '../../auth/authorize';
import { qualifyContact, serializeQualification } from '../../lead-qualification/lead-qualification.service';
import { notificationsService } from '../../notifications/notifications.service';
import { emitDataChanged } from '../../realtime/socket';
import type { LeadStatus, Priority } from '@prisma/client';

const router = Router();
router.use(authMiddleware);

function actorOf(req: any): AuthActor {
  return { id: req.user?.id, role: req.user?.role, teamId: req.user?.teamId ?? null };
}

// Points added to the AI score when ranking.
const PRIORITY_BONUS: Record<Priority, number> = { URGENT: 15, HIGH: 10, NORMAL: 5, LOW: 0 };

// Points added by status: hot leads lead the list, unscored new ones trail it.
const STATUS_WEIGHT: Record<LeadStatus, number> = { HOT: 40, QUALIFIED: 30, WARM: 15, CUSTOMER: 10, NEW_LEAD: 0, COLD: -10, LOST: -30, NOT_INTERESTED: -30, SPAM: -60 };

/** A lead loses half its rank for every this many days with no message either way. */
const RANK_HALF_LIFE_DAYS = 7;

/** Important and recently active first; a hot lead left alone for a week fades. */
function rankOf(lead: { score: number; priority: string; status: string; needsAttention: boolean; buyingIntent: boolean; idleSince: Date }, now: number): number {
  const base = lead.score + PRIORITY_BONUS[lead.priority as Priority] + (STATUS_WEIGHT[lead.status as LeadStatus] ?? 0)
    + (lead.needsAttention ? 10 : 0) + (lead.buyingIntent ? 10 : 0);
  const days = Math.max(0, now - lead.idleSince.getTime()) / 86_400_000;
  return base > 0 ? base * 0.5 ** (days / RANK_HALF_LIFE_DAYS) : base - days / 100;
}

const contactSelect = {
  id: true, name: true, phone: true, lifecycleStage: true,
  conversations: {
    where: { isGroup: false },
    select: { id: true, assignedTo: true, lastInboundAt: true, lastMessageAt: true },
    orderBy: { lastMessageAt: { sort: 'desc', nulls: 'last' } },
    take: 1,
  },
} as const;

function shape(q: any) {
  const conv = q.contact?.conversations?.[0] ?? null;
  return {
    ...serializeQualification(q),
    contact: q.contact ? { id: q.contact.id, name: q.contact.name, phone: q.contact.phone, lifecycleStage: q.contact.lifecycleStage } : null,
    conversationId: conv?.id ?? null,
    assignedTo: conv?.assignedTo ?? null,
    // When the customer last wrote; a lead who never has counts from when it arrived.
    lastActivityAt: (conv?.lastInboundAt ?? q.createdAt).toISOString() as string,
    // Last message either way: how long the lead has gone without any action.
    idleSince: (conv?.lastMessageAt ?? conv?.lastInboundAt ?? q.createdAt).toISOString() as string,
  };
}

// ── GET /api/leads — list qualified contacts (team-scoped, strongest recent first)
router.get('/', checkPermission('read', 'leads'), async (req, res) => {
  try {
    const actor = actorOf(req);
    const { status, priority, needsAttention, buyingIntent, noHandoff, search, limit } = req.query as Record<string, string>;

    const where: any = { ...teamScope(actor) };
    if (status && status !== 'ALL') {
      where.status = { in: status.split(',').filter(Boolean) as LeadStatus[] };
    }
    if (priority) where.priority = priority as Priority;
    if (needsAttention === 'true') where.needsAttention = true;
    if (buyingIntent === 'true') where.buyingIntent = true;
    if (search?.trim()) {
      where.contact = {
        OR: [
          { name: { contains: search.trim(), mode: 'insensitive' } },
          { phone: { contains: search.trim() } },
        ],
      };
    }
    // Same definition as the "no agent assigned" stat.
    if (noHandoff === 'true') {
      where.AND = [
        { OR: [{ status: { in: ['HOT', 'QUALIFIED'] as LeadStatus[] } }, { needsAttention: true }, { buyingIntent: true }] },
        { contact: { conversations: { none: { isGroup: false, assignedTo: { not: null } } } } },
      ];
    }

    // Rank every matching lead on a lean read, then load only the top ones in full,
    // so the most important leads come first whatever was updated last.
    const take = Math.min(Math.max(Number(limit) || 500, 1), 1000);
    const lean = await prisma.leadQualification.findMany({
      where,
      select: {
        id: true, score: true, priority: true, status: true, needsAttention: true, buyingIntent: true, createdAt: true,
        contact: { select: { conversations: { where: { isGroup: false }, select: { lastMessageAt: true, lastInboundAt: true }, orderBy: { lastMessageAt: { sort: 'desc', nulls: 'last' } }, take: 1 } } },
      },
    });
    const now = Date.now();
    const ranked = lean
      .map((q) => {
        const c = q.contact?.conversations?.[0];
        const idleSince = c?.lastMessageAt ?? c?.lastInboundAt ?? q.createdAt;
        return { id: q.id, rank: rankOf({ ...q, idleSince }, now), at: idleSince.getTime() };
      })
      .sort((a, b) => b.rank - a.rank || b.at - a.at)
      .slice(0, take);
    const order = new Map(ranked.map((r, i) => [r.id, i]));
    const rows = await prisma.leadQualification.findMany({
      where: { id: { in: ranked.map((r) => r.id) } },
      include: { contact: { select: contactSelect } },
    });
    res.json(rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!).map(shape));
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Unknown error' });
  }
});

// ── GET /api/leads/stats — counts per status + attention/intent (for tabs/badges)
router.get('/stats', checkPermission('read', 'leads'), async (req, res) => {
  try {
    const actor = actorOf(req);
    const where: any = { ...teamScope(actor) };

    // noHandoff: actionable leads whose contact has no 1-to-1 conversation
    // currently assigned to any agent — meaning nobody is handling them.
    const noHandoffWhere: any = {
      ...where,
      OR: [
        { status: { in: ['HOT', 'QUALIFIED'] as LeadStatus[] } },
        { needsAttention: true },
        { buyingIntent: true },
      ],
      contact: {
        conversations: {
          none: { isGroup: false, assignedTo: { not: null } },
        },
      },
    };

    const [byStatus, needsAttention, buyingIntent, total, noHandoff] = await Promise.all([
      prisma.leadQualification.groupBy({ by: ['status'], where, _count: { _all: true } }),
      prisma.leadQualification.count({ where: { ...where, needsAttention: true } }),
      prisma.leadQualification.count({ where: { ...where, buyingIntent: true } }),
      prisma.leadQualification.count({ where }),
      prisma.leadQualification.count({ where: noHandoffWhere }),
    ]);

    const statusCounts: Record<string, number> = {};
    for (const row of byStatus) statusCounts[row.status] = row._count._all;

    res.json({ total, statusCounts, needsAttention, buyingIntent, noHandoff });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Unknown error' });
  }
});

// ── POST /api/leads/refresh-alerts — fire realtime notifications for every
//    actionable lead (HOT/QUALIFIED/needsAttention/buyingIntent) that has no
//    human agent currently assigned to their conversation.
router.post('/refresh-alerts', checkPermission('update', 'leads'), async (req, res) => {
  try {
    const actor = actorOf(req);
    const scope: any = { ...teamScope(actor) };

    const leads = await prisma.leadQualification.findMany({
      where: {
        ...scope,
        OR: [
          { status: { in: ['HOT', 'QUALIFIED'] as LeadStatus[] } },
          { needsAttention: true },
          { buyingIntent: true },
        ],
      },
      include: {
        contact: {
          select: {
            id: true,
            name: true,
            phone: true,
            conversations: {
              where: { isGroup: false },
              select: { id: true, assignedTo: true },
              orderBy: { lastMessageAt: 'desc' },
              take: 1,
            },
          },
        },
      },
    });

    // Only notify for leads with no agent assigned on their primary conversation.
    const unhandled = leads.filter((q) => {
      const conv = q.contact?.conversations?.[0];
      return conv && !conv.assignedTo;
    });

    let alertCount = 0;
    for (const q of unhandled) {
      const conv = q.contact?.conversations?.[0];
      if (!conv) continue;
      const name = q.contact?.name?.trim() || q.contact?.phone || 'Unknown';
      const bodyEn = q.recommendationEn || q.summaryEn || '';
      const bodyAr = q.recommendationAr || q.summaryAr || '';
      const base = {
        contactId: q.contactId,
        conversationId: conv.id,
        teamId: q.teamId,
        // No assignedTo → notificationsService broadcasts to the whole team.
      };

      if (q.buyingIntent) {
        await notificationsService.create({
          ...base,
          type: 'BUYING_INTENT',
          priority: (q.priority === 'LOW' ? 'HIGH' : q.priority) as Priority,
          titleEn: `Unhandled buying intent — ${name}`,
          titleAr: `نية شراء غير معالجة — ${name}`,
          bodyEn,
          bodyAr,
        });
      } else if (q.needsAttention) {
        await notificationsService.create({
          ...base,
          type: 'NEEDS_ATTENTION',
          priority: (q.priority === 'LOW' || q.priority === 'NORMAL' ? 'HIGH' : q.priority) as Priority,
          titleEn: `No agent — ${name} needs attention`,
          titleAr: `لا يوجد وكيل — ${name} يحتاج اهتمامًا`,
          bodyEn,
          bodyAr,
        });
      } else {
        // HOT or QUALIFIED with no buying intent / needs attention flag
        const labelEn = q.status === 'HOT' ? 'hot lead' : 'qualified lead';
        const labelAr = q.status === 'HOT' ? 'عميل ساخن' : 'عميل مؤهل';
        await notificationsService.create({
          ...base,
          type: 'STATUS_UPGRADE',
          priority: (q.priority === 'LOW' || q.priority === 'NORMAL' ? 'HIGH' : q.priority) as Priority,
          titleEn: `No agent assigned — ${name} is a ${labelEn}`,
          titleAr: `لا يوجد وكيل — ${name} ${labelAr}`,
          bodyEn,
          bodyAr,
        });
      }
      alertCount++;
    }

    res.json({ alertCount, unhandledCount: unhandled.length });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Unknown error' });
  }
});

// ── GET /api/leads/:contactId — single qualification + status history ──────────
// ── POST /api/leads/bulk — change status of, or remove, many leads at once.
//    A manual status change does not fire "status changed" automations, so a
//    bulk edit can never become a mass send.
const LEAD_STATUSES: LeadStatus[] = ['NEW_LEAD', 'QUALIFIED', 'HOT', 'WARM', 'COLD', 'CUSTOMER', 'LOST', 'NOT_INTERESTED', 'SPAM'];
const MAX_BULK = 1000;

router.post('/bulk', async (req: any, res, next) => {
  const action = req.body?.action;
  return checkPermission(action === 'remove' ? 'delete' : 'update', 'leads')(req, res, next);
}, async (req: any, res) => {
  try {
    const { action, status } = req.body ?? {};
    const ids = Array.isArray(req.body?.contactIds) ? [...new Set((req.body.contactIds as unknown[]).filter((x): x is string => typeof x === 'string'))] : [];
    if (!ids.length) throw new HttpError(400, 'contactIds is required');
    if (ids.length > MAX_BULK) throw new HttpError(400, `At most ${MAX_BULK} leads at once`);
    const where = { contactId: { in: ids }, ...teamScope(actorOf(req)) };

    if (action === 'remove') {
      const { count } = await prisma.leadQualification.deleteMany({ where });
      emitDataChanged('leads');
      return res.json({ updated: count });
    }
    if (action !== 'status' || !LEAD_STATUSES.includes(status)) throw new HttpError(400, 'Unknown action or status');

    const rows = await prisma.leadQualification.findMany({ where: { ...where, status: { not: status } }, select: { id: true, contactId: true, teamId: true, status: true, score: true } });
    const reason = `Manual: ${req.user?.name || req.user?.email || 'team member'}`.slice(0, 280);
    for (let i = 0; i < rows.length; i += 100) {
      const chunk = rows.slice(i, i + 100);
      await prisma.$transaction([
        prisma.leadQualification.updateMany({ where: { id: { in: chunk.map((r) => r.id) } }, data: { status } }),
        prisma.leadStatusEvent.createMany({
          data: chunk.map((r) => ({ qualificationId: r.id, contactId: r.contactId, teamId: r.teamId, fromStatus: r.status, toStatus: status, score: r.score, reason })),
        }),
      ]);
    }
    emitDataChanged('leads');
    res.json({ updated: rows.length });
  } catch (error) {
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
    res.status(500).json({ error: error instanceof Error ? error.message : 'Unknown error' });
  }
});

router.get('/:contactId', checkPermission('read', 'leads'), async (req, res) => {
  try {
    const actor = actorOf(req);
    const q = await prisma.leadQualification.findUnique({
      where: { contactId: req.params.contactId },
      include: { contact: { select: contactSelect } },
    });

    if (!q) return res.json({ qualification: null, history: [] });

    // Team scoping: shared (null) or same-team only, unless admin.
    const allowed = isManager(actor.role) || q.teamId == null || q.teamId === actor.teamId;
    if (!allowed) return res.status(403).json({ error: 'Forbidden' });

    const history = await prisma.leadStatusEvent.findMany({
      where: { contactId: req.params.contactId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    res.json({
      qualification: shape(q),
      history: history.map((h) => ({
        id: h.id,
        fromStatus: h.fromStatus,
        toStatus: h.toStatus,
        score: h.score,
        reason: h.reason,
        createdAt: h.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Unknown error' });
  }
});

// ── POST /api/leads/:contactId/analyze — manual "Analyze now" (costs an LLM call)
router.post('/:contactId/analyze', checkPermission('update', 'leads'), async (req, res) => {
  try {
    const result = await qualifyContact(req.params.contactId);
    if (!result) {
      return res.status(409).json({
        error: 'Could not analyze: qualification disabled/unconfigured, no customer messages, or a group chat.',
      });
    }
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Unknown error' });
  }
});

// ── DELETE /api/leads/:contactId — drop the contact from the leads list. The
//    contact and chat stay; a new customer message can qualify them again.
router.delete('/:contactId', checkPermission('delete', 'leads'), async (req, res) => {
  try {
    const { contactId } = req.params;
    const lead = await prisma.leadQualification.findUnique({ where: { contactId }, select: { teamId: true } });
    if (!lead) throw new NotFoundError('Lead not found');
    assertTeamAccess(actorOf(req), lead);
    await prisma.leadQualification.deleteMany({ where: { contactId } });
    res.json({ success: true });
  } catch (error) {
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
    res.status(500).json({ error: error instanceof Error ? error.message : 'Unknown error' });
  }
});

export default router;
