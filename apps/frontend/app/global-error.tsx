'use client';

import { useEffect, useState } from 'react';

/**
 * Last resort, when the app shell itself fails to start. It replaces the root
 * layout, so nothing else is available here — no styles, no translations, no
 * providers. Everything it needs is inline, in both languages.
 */
const COPY = {
  en: {
    title: 'Nexus hit a snag',
    body: "Something went wrong while starting the app. Your data is safe, and reloading usually fixes it.",
    offlineTitle: "You're offline",
    offlineBody: "Check your Wi-Fi or mobile data. We'll reload by ourselves as soon as you're back online.",
    reload: 'Reload',
  },
  ar: {
    title: 'واجه Nexus مشكلة',
    body: 'حدث خطأ أثناء تشغيل التطبيق. بياناتك آمنة، وغالبًا ما تحل إعادة التحميل المشكلة.',
    offlineTitle: 'لا يوجد اتصال بالإنترنت',
    offlineBody: 'تحقق من شبكة Wi-Fi أو بيانات الجوال. سنعيد التحميل تلقائيًا فور عودة الاتصال.',
    reload: 'إعادة التحميل',
  },
};

export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  const [lang, setLang] = useState<'en' | 'ar'>('en');
  const [dark, setDark] = useState(false);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    try { setLang(localStorage.getItem('crm-lang') === 'ar' ? 'ar' : 'en'); } catch { /* storage blocked */ }
    try {
      const theme = localStorage.getItem('crm-theme');
      setDark(theme === 'dark' || (theme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches));
    } catch { /* storage blocked */ }
    setOffline(!navigator.onLine);
    console.error('[nexus] app error', error);
    const onOnline = () => window.location.reload();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [error]);

  const c = COPY[lang];
  const ink = dark ? '#F0F1F1' : '#111714';
  const muted = dark ? '#A8AAAA' : '#69736E';

  return (
    <html lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <body
        style={{
          margin: 0,
          minHeight: '100dvh',
          display: 'grid',
          placeItems: 'center',
          padding: 24,
          background: dark ? '#161717' : '#F4F6F5',
          color: ink,
          fontFamily: 'system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif',
          textAlign: 'center',
        }}
      >
        <main style={{ maxWidth: 420 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/logo-tight.png" alt="" width={56} height={56} style={{ display: 'block', margin: '0 auto 24px' }} />
          <h1 style={{ fontSize: 22, fontWeight: 600, margin: '0 0 8px' }}>{offline ? c.offlineTitle : c.title}</h1>
          <p style={{ fontSize: 15, lineHeight: 1.6, color: muted, margin: '0 0 28px' }}>{offline ? c.offlineBody : c.body}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              height: 42,
              padding: '0 22px',
              border: 0,
              borderRadius: 12,
              background: dark ? '#21C063' : '#128245',
              color: dark ? '#0A140E' : '#FFFFFF',
              fontSize: 15,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {c.reload}
          </button>
        </main>
      </body>
    </html>
  );
}
