import type { ReactNode } from 'react';
import Link from 'next/link';

/** Shared layout for the public legal pages (/privacy, /terms). Static, no session. */
export const CONTACT_EMAIL = 'fateen.ksa24@gmail.com';
export const UPDATED = '2026-12-14';

export function LegalPage({ title, titleAr, children, childrenAr }: { title: string; titleAr: string; children: ReactNode; childrenAr: ReactNode }) {
  return (
    <main style={{ minHeight: '100vh', background: '#0B0E0D', color: '#E8EEEB', fontFamily: 'system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif', lineHeight: 1.75 }}>
      <div style={{ maxWidth: 760, margin: '0 auto', padding: '48px 20px 80px' }}>
        <Link href="/" style={{ color: '#3DF5A6', textDecoration: 'none', fontWeight: 600 }}>Neon CRM</Link>
        <article dir="ltr" lang="en" style={{ marginTop: 24 }}>
          <h1 style={{ fontSize: 28, margin: '0 0 4px' }}>{title}</h1>
          <p style={{ color: '#949E99', marginTop: 0 }}>Last updated: {UPDATED}</p>
          {children}
        </article>
        <hr style={{ border: 0, borderTop: '1px solid rgba(255,255,255,.1)', margin: '40px 0' }} />
        <article dir="rtl" lang="ar">
          <h1 style={{ fontSize: 28, margin: '0 0 4px' }}>{titleAr}</h1>
          <p style={{ color: '#949E99', marginTop: 0 }}>آخر تحديث: {UPDATED}</p>
          {childrenAr}
        </article>
      </div>
    </main>
  );
}

export const h2 = { fontSize: 18, margin: '28px 0 6px' } as const;
