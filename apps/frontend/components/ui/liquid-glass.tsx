'use client';

import { forwardRef, useCallback, useEffect, useId, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * <LiquidGlass> — the lens layer of the Liquid Glass material.
 *
 * The CSS material (.lg in globals.css) gives every browser the body, rim,
 * sheen and depth. On Chromium (html.lg-refract, decided before paint in
 * bootstrap.js) this component adds what CSS can't: real refraction. It builds
 * a displacement map shaped like the element — flat in the middle, bending
 * along a rounded bezel the way a thick glass edge does — and references it
 * from `backdrop-filter`, displacing R, G and B by slightly different amounts
 * so the very edge picks up a faint chromatic fringe.
 *
 * Cost control: maps are rendered at half resolution, cached by size, rebuilt
 * only when the element's size actually changes, and the filter is used on a
 * handful of floating controls only — never on scrolling content.
 */

const mapCache = new Map<string, string>();

function buildMap(w: number, h: number, radius: number, bezel: number): string {
  const S = 0.5; // half resolution; feImage stretches it back and the field is smooth
  const W = Math.max(8, Math.round(w * S));
  const H = Math.max(8, Math.round(h * S));
  const key = `${W}x${H}r${Math.round(radius)}b${Math.round(bezel)}`;
  const hit = mapCache.get(key);
  if (hit) return hit;

  const R = Math.min(radius, w / 2, h / 2) * S;
  const B = Math.max(1, bezel * S);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const hw = W / 2;
  const hh = H / 2;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const px = x + 0.5 - hw;
      const py = y + 0.5 - hh;
      // Signed distance to the rounded rectangle (negative inside).
      const qx = Math.abs(px) - (hw - R);
      const qy = Math.abs(py) - (hh - R);
      const ox = Math.max(qx, 0);
      const oy = Math.max(qy, 0);
      const outer = Math.hypot(ox, oy);
      const dist = outer + Math.min(Math.max(qx, qy), 0) - R;
      const inset = -dist;
      let nx = 0;
      let ny = 0;
      let m = 0;
      if (inset > 0 && inset < B) {
        if (qx > 0 && qy > 0 && outer > 0) { nx = ox / outer; ny = oy / outer; }
        else if (qx > qy) nx = 1;
        else ny = 1;
        nx *= Math.sign(px) || 1;
        ny *= Math.sign(py) || 1;
        // Circular bezel profile: flat inside, steepening sharply at the rim.
        const t = 1 - inset / B;
        m = 1 - Math.sqrt(1 - t * t);
      }
      const i = (y * W + x) * 4;
      d[i] = 128 + nx * m * 127;
      d[i + 1] = 128 + ny * m * 127;
      d[i + 2] = 128;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const url = canvas.toDataURL('image/png');
  mapCache.set(key, url);
  return url;
}

function lensSupported(): boolean {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('lg-refract');
}

export interface LensOptions {
  /** Corner radius in px, or 'pill' for height / 2. */
  radius?: number | 'pill';
  /** Width of the refracting edge, px. */
  bezel?: number;
  /** Displacement at the rim, px. */
  depth?: number;
  /** Extra displacement between colour channels, px (0 = no fringe). */
  chroma?: number;
  /** Skip the lens entirely (CSS material only). */
  enabled?: boolean;
}

/**
 * Attach the lens to an element. Returns props for the element and an <svg>
 * holding its filter, to render anywhere in the same document.
 */
export function useLens<T extends HTMLElement>({ radius = 'pill', bezel = 18, depth = 26, chroma = 3, enabled = true }: LensOptions = {}) {
  const ref = useRef<T | null>(null);
  const rawId = useId();
  const id = `lg-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [map, setMap] = useState<{ url: string; w: number; h: number } | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled || !lensSupported()) { setMap(null); return; }
    let raf = 0;
    let last = { w: 0, h: 0 };
    const measure = () => {
      raf = 0;
      const w = Math.round(el.offsetWidth);
      const h = Math.round(el.offsetHeight);
      if (!w || !h || (Math.abs(w - last.w) < 2 && Math.abs(h - last.h) < 2)) return;
      last = { w, h };
      const r = radius === 'pill' ? h / 2 : radius;
      const url = buildMap(w, h, r, Math.min(bezel, h / 2, w / 2));
      if (url) setMap({ url, w, h });
    };
    measure();
    const ro = new ResizeObserver(() => { if (!raf) raf = requestAnimationFrame(measure); });
    ro.observe(el);
    return () => { ro.disconnect(); if (raf) cancelAnimationFrame(raf); };
  }, [radius, bezel, enabled]);

  const on = !!map;
  const props = {
    ref,
    'data-lg-lens': on ? 'on' : undefined,
    style: on ? ({ '--lg-filter': `url(#${id})` } as React.CSSProperties) : undefined,
  };

  const svg = on ? (
    <svg aria-hidden="true" focusable="false" width="0" height="0" className="pointer-events-none absolute h-0 w-0 overflow-hidden">
      <filter
        id={id}
        x="0"
        y="0"
        width={map.w}
        height={map.h}
        filterUnits="userSpaceOnUse"
        primitiveUnits="userSpaceOnUse"
        colorInterpolationFilters="sRGB"
      >
        <feImage href={map.url} x="0" y="0" width={map.w} height={map.h} preserveAspectRatio="none" result="map" />
        {chroma > 0 ? (
          <>
            <feDisplacementMap in="SourceGraphic" in2="map" scale={-depth} xChannelSelector="R" yChannelSelector="G" result="dr" />
            <feColorMatrix in="dr" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="r" />
            <feDisplacementMap in="SourceGraphic" in2="map" scale={-(depth + chroma)} xChannelSelector="R" yChannelSelector="G" result="dg" />
            <feColorMatrix in="dg" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="g" />
            <feDisplacementMap in="SourceGraphic" in2="map" scale={-(depth + chroma * 2)} xChannelSelector="R" yChannelSelector="G" result="db" />
            <feColorMatrix in="db" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="b" />
            <feBlend in="r" in2="g" mode="screen" result="rg" />
            <feBlend in="rg" in2="b" mode="screen" />
          </>
        ) : (
          <feDisplacementMap in="SourceGraphic" in2="map" scale={-depth} xChannelSelector="R" yChannelSelector="G" />
        )}
      </filter>
    </svg>
  ) : null;

  return { ref, props, svg };
}

/**
 * Pointer-tracked light for .lg-interactive surfaces: the sheen follows the
 * cursor (or the finger, on press). Writes two CSS variables, once per frame.
 */
export function useGlassPointer<T extends HTMLElement>() {
  const frame = useRef(0);
  const onPointerMove = useCallback((e: React.PointerEvent<T>) => {
    const el = e.currentTarget;
    const x = e.clientX;
    const y = e.clientY;
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const r = el.getBoundingClientRect();
      el.style.setProperty('--lg-x', `${((x - r.left) / r.width) * 100}%`);
      el.style.setProperty('--lg-y', `${((y - r.top) / r.height) * 100}%`);
    });
  }, []);
  const onPointerLeave = useCallback((e: React.PointerEvent<T>) => {
    e.currentTarget.style.removeProperty('--lg-x');
    e.currentTarget.style.removeProperty('--lg-y');
  }, []);
  return { onPointerMove, onPointerDown: onPointerMove, onPointerLeave };
}

type GlassTag = 'div' | 'nav' | 'aside' | 'section' | 'header' | 'footer';

/**
 * A glass surface with the lens attached. `lens={false}` keeps the CSS
 * material only (use for large or text-heavy surfaces).
 */
export const LiquidGlass = forwardRef<HTMLElement, React.HTMLAttributes<HTMLElement> & LensOptions & {
  as?: GlassTag;
  strength?: 'regular' | 'strong' | 'thin';
  lens?: boolean;
  interactive?: boolean;
}>(function LiquidGlass(
  { as: Tag = 'div', strength = 'regular', lens = true, interactive, radius, bezel, depth, chroma, className, style, children, ...rest },
  forwarded,
) {
  const lensApi = useLens<HTMLElement>({ radius, bezel, depth, chroma, enabled: lens });
  const pointer = useGlassPointer<HTMLElement>();
  const setRef = (node: HTMLElement | null) => {
    lensApi.ref.current = node;
    if (typeof forwarded === 'function') forwarded(node);
    else if (forwarded) forwarded.current = node;
  };
  const El = Tag as 'div';
  return (
    <El
      {...rest}
      ref={setRef as React.Ref<HTMLDivElement>}
      data-lg-lens={lensApi.props['data-lg-lens']}
      style={{ ...lensApi.props.style, ...style }}
      className={cn('lg', strength === 'strong' && 'lg-strong', strength === 'thin' && 'lg-thin', interactive && 'lg-interactive', className)}
      {...(interactive ? pointer : {})}
    >
      {lensApi.svg}
      {children}
    </El>
  );
});
