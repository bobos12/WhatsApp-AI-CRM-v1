'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import Link from 'next/link';
import BroadcastForm, { type BroadcastPayload } from '../../../../components/broadcasts/BroadcastForm';
import { api } from '../../../../lib/api';
import { useDirection } from '../../../../hooks/useDirection';
import { CAMPAIGN_RECIPIENTS_KEY } from '../../../../components/pages/campaign-handoff';

interface Contact {
  id: string;
  phone: string;
  name: string | null;
  contactTags?: { tag: { id: string; name: string; color: string } }[];
}

export default function NewBroadcastPage() {
  const router = useRouter();
  const { t } = useTranslation('broadcasts');
  const { isRTL: isRtl } = useDirection();
  const [contacts, setContacts] = useState<Contact[]>([]);
  // Numbers picked on the contacts page ("send campaign" on a selection).
  const [preset] = useState<string[] | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const raw = sessionStorage.getItem(CAMPAIGN_RECIPIENTS_KEY);
      sessionStorage.removeItem(CAMPAIGN_RECIPIENTS_KEY);
      const list = raw ? JSON.parse(raw) : null;
      return Array.isArray(list) && list.length ? list.map(String) : null;
    } catch { return null; }
  });

  const fetchContacts = useCallback(async () => {
    try {
      const data = await api.getCached('/api/contacts', 2 * 60_000);
      setContacts(Array.isArray(data) ? data : []);
    } catch (error) {
      console.error('Failed to fetch contacts:', error);
      setContacts([]);
    }
  }, []);

  useEffect(() => {
    fetchContacts();
  }, [fetchContacts]);

  // Set once the campaign exists. If sending it then fails (no connection, a
  // template that just lost approval…), tapping Send again updates and retries
  // this campaign instead of creating a second copy of it.
  const savedId = useRef<string | null>(null);

  const handleSave = async (broadcast: BroadcastPayload) => {
    if (savedId.current) {
      await api.put(`/api/broadcasts/${savedId.current}`, broadcast);
    } else {
      const created = await api.post<{ id: string }>('/api/broadcasts', broadcast);
      savedId.current = created?.id ?? null;
    }
    const id = savedId.current;

    // A scheduled broadcast is dispatched by the backend scheduler when its time
    // comes; only an immediate one is sent from here.
    if (!broadcast.scheduledAtLocal && id) {
      await api.post(`/api/broadcasts/${id}/send`, {});
    }

    // Straight to the campaign, where its progress is live.
    router.push(id ? `/broadcasts/${id}` : '/broadcasts');
  };

  const BackIcon = isRtl ? ArrowRight : ArrowLeft;

  return (
    <div className="space-y-6">
      {/* Page header — hidden on mobile (wizard handles its own back navigation) */}
      <div className="hidden sm:flex items-center gap-4">
        <Link
          href="/broadcasts"
          className="flex items-center gap-2 rounded-xl border border-line bg-raised px-3 py-2 text-sm font-medium text-ink-2 transition hover:bg-line/60"
        >
          <BackIcon className="h-4 w-4" />
          {t('back')}
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-ink">{t('form.createTitle')}</h1>
          <p className="text-ink-3">{t('form.createSubtitle')}</p>
        </div>
      </div>

      <BroadcastForm
        contacts={contacts}
        initialValues={preset ? { name: '', message: '', recipients: preset } : undefined}
        onBack={() => router.push('/broadcasts')}
        onSave={handleSave}
        confirmBeforeSave
      />
    </div>
  );
}
