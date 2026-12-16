'use client';

import { memo, useEffect, useState } from 'react';

type Variant = 'desktop' | 'mobile';
type Markup = { DARK: string; LIGHT: string };

// The sky is pre-generated static markup (clouds, bolts, glows, the logo that
// shows only during a strike), copied verbatim from the design files. Each
// variant is its own chunk, so a phone never downloads the desktop sky.
const cache: Partial<Record<Variant, Markup>> = {};
const load = (v: Variant): Promise<Markup> =>
  v === 'desktop' ? import('./storm-desktop') : import('./storm-mobile');

/**
 * The storm behind the whole app. It moves on desktop; on touch screens
 * neon.css holds it still. Nothing in it is interactive.
 */
function StormBackground({ variant, dark }: { variant: Variant; dark: boolean }) {
  const [markup, setMarkup] = useState<Markup | null>(cache[variant] ?? null);

  useEffect(() => {
    let alive = true;
    if (cache[variant]) { setMarkup(cache[variant]!); return; }
    setMarkup(null);
    void load(variant).then((m) => {
      cache[variant] = { DARK: m.DARK, LIGHT: m.LIGHT };
      if (alive) setMarkup(cache[variant]!);
    });
    return () => { alive = false; };
  }, [variant]);

  return (
    <div
      aria-hidden="true"
      className="neo-sky"
      style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none', opacity: 1 }}
      // Static, generated at build time from our own design files.
      dangerouslySetInnerHTML={markup ? { __html: dark ? markup.DARK : markup.LIGHT } : undefined}
    />
  );
}

export default memo(StormBackground);
