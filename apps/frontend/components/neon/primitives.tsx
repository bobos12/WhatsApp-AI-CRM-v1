import type { CSSProperties } from 'react';

export const FILL_ON = "'FILL' 1, 'wght' 500, 'opsz' 24";
export const FILL_OFF = "'FILL' 0, 'wght' 400, 'opsz' 24";

/** A Material Symbols Rounded glyph. */
export function Icon({ name, size, fv, style }: { name: string; size: number; fv?: string; style?: CSSProperties }) {
  return (
    <span className="neo-ms" aria-hidden="true" style={{ fontSize: size, fontVariationSettings: fv, ...style }}>
      {name}
    </span>
  );
}

export const LOGO_PATH =
  'M12.92 2.00L12.66 2.09L5.87 8.83L5.35 9.57L5.02 10.27L4.84 10.84L4.71 11.74L4.74 12.61L5.02 13.90L5.52 14.93L6.38 15.96L7.23 16.62L7.93 16.97L9.24 17.30L10.49 17.34L10.77 17.25L10.84 16.90L10.84 13.95L10.77 13.75L10.58 13.64L6.81 13.64L6.62 13.49L6.60 13.31L13.12 6.86L13.18 6.90L13.16 10.10L13.29 10.36L17.19 10.40L17.36 10.51L17.40 10.71L17.23 10.95L10.91 17.12L10.88 21.80L11.06 22.00L11.32 21.93L18.06 15.26L18.63 14.47L18.96 13.79L19.16 13.18L19.29 12.31L19.26 11.39L18.98 10.12L18.46 9.07L17.75 8.19L16.75 7.40L15.54 6.88L14.54 6.70L13.18 6.70L13.18 2.39L13.14 2.20Z';

export const BRAND = 'Neon';

/** The logo tile: 38px / radius 12 in the sidebar, 42px / radius 13 on the phone. */
export function LogoTile({ tile, glyph, radius, label }: { tile: number; glyph: number; radius: number; label: string }) {
  return (
    <span
      role="img"
      aria-label={label}
      style={{ flex: 'none', width: tile, height: tile, borderRadius: radius, background: 'var(--logoBg)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
    >
      <svg className="neo-logoglyph" width={glyph} height={glyph} viewBox="0 0 24 24" aria-hidden="true">
        <path d={LOGO_PATH} style={{ fill: 'var(--logoFill)' }} />
      </svg>
    </span>
  );
}

/** Numbers render with en-US grouping, as in the design. */
export const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

/** First letter of a name, for avatar circles. */
export function initialOf(name: string): string {
  const s = name.replace(/^[^\p{L}\p{N}]+/u, '');
  return (Array.from(s)[0] ?? '•').toUpperCase();
}

/** Initials for a person ("Ahmed Sharaf" → "AS"). */
export function initialsOf(name: string): string {
  return name.split(/\s+/).filter(Boolean).map((p) => Array.from(p)[0]).join('').slice(0, 2).toUpperCase();
}

/** Tile tints from the design: background, foreground. */
export const TINT = {
  g: ['rgba(61,245,166,.12)', 'var(--accT)'],
  b: ['var(--line)', 'var(--text)'],
  y: ['rgba(255,181,71,.12)', 'var(--ambT)'],
  p: ['rgba(200,255,138,.10)', 'var(--limeT)'],
  r: ['rgba(255,181,71,.10)', 'var(--ambT)'],
  t: ['rgba(61,245,166,.10)', 'var(--mintT)'],
} as const;
export type Tint = keyof typeof TINT;

/** The design's count bubble (as on the home quick links). */
export function Badge({ value, edge = -32 }: { value: string; edge?: number }) {
  return (
    <span
      className="neo-num"
      style={{
        position: 'absolute', top: 4, right: '50%', marginRight: edge, minWidth: 18, height: 18, padding: '0 5px', boxSizing: 'border-box', borderRadius: 999,
        background: '#3DF5A6', color: '#062417', fontSize: 10, fontWeight: 600, letterSpacing: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
        border: '2px solid var(--card)',
      }}
    >
      {value}
    </span>
  );
}
