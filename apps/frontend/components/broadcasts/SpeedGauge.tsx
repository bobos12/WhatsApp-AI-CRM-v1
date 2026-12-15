'use client';

import { useEffect, useState } from 'react';
import { fmt } from '@/components/neon/primitives';

const GA = 150, GS = 240; // speedometer arc: starts bottom-left, sweeps 240° clockwise
const gp = (deg: number, r: number) => {
  const a = (deg * Math.PI) / 180;
  return [60 + r * Math.cos(a), 60 + r * Math.sin(a)] as const;
};
const [sx, sy] = gp(GA, 46), [ex, ey] = gp(GA + GS, 46);
const ARC = `M ${sx.toFixed(2)} ${sy.toFixed(2)} A 46 46 0 1 1 ${ex.toFixed(2)} ${ey.toFixed(2)}`;
const EASE = 'cubic-bezier(.34,1.45,.64,1)';

export const gaugeTone = (pct: number) => (pct >= 90 ? '#FF7A66' : pct >= 70 ? '#FFB547' : '#3DF5A6');

/** Meta's daily limit as a small speedometer: the needle sweeps to today's usage and follows it live. */
export function SpeedGauge({ label, limit, used, remaining, scheduledSoon, caption, size = 124, fluid = false }: {
  label: string; limit: number; used: number; remaining: number; scheduledSoon: number; caption: string; size?: number;
  /** Fill the container's width, up to `size`. */
  fluid?: boolean;
}) {
  const target = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
  const soon = limit > 0 ? Math.min(100 - target, (Math.min(scheduledSoon, remaining) / limit) * 100) : 0;
  // Mount at zero, then sweep: the needle settles like a car's at ignition.
  const [pct, setPct] = useState(0);
  useEffect(() => { const id = requestAnimationFrame(() => setPct(target)); return () => cancelAnimationFrame(id); }, [target]);
  const tone = gaugeTone(target);
  return (
    <svg role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={used} viewBox="0 0 120 104" width={fluid ? '100%' : size} height={fluid ? undefined : (size * 104) / 120} style={{ flex: 'none', overflow: 'visible', ...(fluid ? { maxWidth: size, height: 'auto', display: 'block', margin: '0 auto' } : {}) }}>
      <path d={ARC} fill="none" stroke="var(--card3)" strokeWidth={8} strokeLinecap="round" />
      {soon > 0 && (
        <path d={ARC} pathLength={100} fill="none" stroke="rgba(255,181,71,.75)" strokeWidth={8} strokeLinecap="round"
          strokeDasharray={`0 ${pct} ${soon} 200`} style={{ transition: `stroke-dasharray 1.2s ${EASE}` }} />
      )}
      <path d={ARC} pathLength={100} fill="none" stroke={tone} strokeWidth={8} strokeLinecap="round"
        strokeDasharray={`${pct} 200`} style={{ transition: `stroke-dasharray 1.2s ${EASE}, stroke .4s`, filter: `drop-shadow(0 0 6px ${tone}66)` }} />
      {Array.from({ length: 11 }, (_, i) => {
        const d = GA + (GS * i) / 10;
        const [x1, y1] = gp(d, 34), [x2, y2] = gp(d, i % 5 === 0 ? 28 : 31);
        return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--dim)" strokeWidth={i % 5 === 0 ? 1.6 : 1} strokeLinecap="round" opacity={0.7} />;
      })}
      <g style={{ transformOrigin: '60px 60px', transformBox: 'view-box', transform: `rotate(${GA + (GS * pct) / 100}deg)`, transition: `transform 1.2s ${EASE}` }}>
        <path d="M 60 57.6 L 96 60 L 60 62.4 Z" fill="var(--text)" opacity={0.9} />
      </g>
      <circle cx={60} cy={60} r={5} fill="var(--card2)" stroke={tone} strokeWidth={2} />
      <text x={60} y={88} textAnchor="middle" className="neo-num" style={{ fill: 'var(--text)', fontSize: 16, fontWeight: 600, letterSpacing: 0 }}>{fmt(used)}</text>
      <text x={60} y={101} textAnchor="middle" style={{ fill: 'var(--muted)', fontSize: 9 }}>{caption}</text>
    </svg>
  );
}
