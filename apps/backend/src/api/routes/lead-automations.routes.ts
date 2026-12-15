import { Router, type Response } from 'express';
import { z } from 'zod';
import { checkPermission, type AuthRequest } from '../../auth/auth.middleware';
import { HttpError, isManager } from '../../auth/authorize';
import { prisma } from '../../lib/prisma';
import { aiConfigService } from '../../services/ai-config.service';
import { getChannel } from '../../providers/channel.service';
import {
  createAutomation,
  deleteAutomation,
  getAutomationOr404,
  listAutomations,
  listRuns,
  retryAutomationRun,
  serializeAutomation,
  setAutomationActive,
  updateAutomation,
} from '../../integrations/automations/automations.service';

/** The Integrations → Automations tab. Mounted at /api/integrations/automations. */
const router = Router();

function fail(res: Response, error: unknown) {
  if (error instanceof HttpError) return res.status(error.status).json({ error: error.message, code: error.code });
  if (error instanceof z.ZodError) {
    return res.status(400).json({ error: error.issues[0]?.message ?? 'Invalid input', code: 'FIELD_INVALID', path: error.issues[0]?.path });
  }
  return res.status(500).json({ error: error instanceof Error ? error.message : 'Unknown error' });
}

function requireManager(req: AuthRequest) {
  if (!isManager(req.user?.role)) throw new HttpError(403, 'Only a manager can change automations.');
}

router.get('/', checkPermission('read', 'integrations'), async (_req: AuthRequest, res) => {
  try {
    res.json(await listAutomations());
  } catch (error) {
    fail(res, error);
  }
});

/**
 * What the builder needs in one call: approved/pending templates with their
 * blanks, people and teams to assign, connected sheets, and the two switches
 * that decide whether automations can actually act (WhatsApp, AI agent).
 */
router.get('/options', checkPermission('read', 'integrations'), async (_req: AuthRequest, res) => {
  try {
    const [templates, users, teams, sources, tags, channel] = await Promise.all([
      prisma.messageTemplate.findMany({
        where: { metaTemplateId: { not: null } },
        select: { id: true, name: true, content: true, language: true, category: true, metaStatus: true, metaRejectedReason: true, variables: true },
        orderBy: { updatedAt: 'desc' },
      }),
      prisma.user.findMany({ where: { role: { in: ['ADMIN', 'SUPER_ADMIN', 'TEAM_LEAD', 'AGENT'] } }, select: { id: true, name: true, role: true, teamId: true }, orderBy: { name: 'asc' } }),
      prisma.team.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      prisma.integrationSource.findMany({
        where: { status: { not: 'DISCONNECTED' } },
        select: { id: true, name: true, type: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.tag.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 500 }),
      getChannel().catch(() => null),
    ]);
    res.json({
      templates: templates.map((t) => ({ ...t, variables: Array.isArray(t.variables) ? t.variables : [] })),
      users,
      teams,
      sources,
      tags,
      whatsappReady: Boolean(channel?.cloud),
      aiEnabled: (await aiConfigService.load()).enabled,
    });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/', checkPermission('create', 'integrations'), async (req: AuthRequest, res) => {
  try {
    requireManager(req);
    res.status(201).json(await createAutomation(req.body, { id: req.user?.id, teamId: req.user?.teamId }));
  } catch (error) {
    fail(res, error);
  }
});

router.get('/:id', checkPermission('read', 'integrations'), async (req: AuthRequest, res) => {
  try {
    res.json(serializeAutomation(await getAutomationOr404(req.params.id)));
  } catch (error) {
    fail(res, error);
  }
});

router.put('/:id', checkPermission('update', 'integrations'), async (req: AuthRequest, res) => {
  try {
    requireManager(req);
    res.json(await updateAutomation(req.params.id, req.body, req.user?.id));
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:id/active', checkPermission('update', 'integrations'), async (req: AuthRequest, res) => {
  try {
    requireManager(req);
    const { isActive } = z.object({ isActive: z.boolean() }).parse(req.body);
    res.json(await setAutomationActive(req.params.id, isActive, req.user?.id));
  } catch (error) {
    fail(res, error);
  }
});

router.delete('/:id', checkPermission('delete', 'integrations'), async (req: AuthRequest, res) => {
  try {
    requireManager(req);
    await deleteAutomation(req.params.id, req.user?.id);
    res.json({ success: true });
  } catch (error) {
    fail(res, error);
  }
});

router.get('/:id/runs', checkPermission('read', 'integrations'), async (req: AuthRequest, res) => {
  try {
    await getAutomationOr404(req.params.id);
    res.json(await listRuns(req.params.id, Number(req.query.limit) || 50));
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:id/runs/:runId/retry', checkPermission('update', 'integrations'), async (req: AuthRequest, res) => {
  try {
    requireManager(req);
    await retryAutomationRun(req.params.id, req.params.runId);
    res.json({ success: true });
  } catch (error) {
    fail(res, error);
  }
});

export default router;
