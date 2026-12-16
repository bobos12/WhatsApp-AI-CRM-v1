'use client';

import { forwardRef, useCallback, useEffect, useState, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react';
import { isLite } from '@/lib/lite-motion';

/**
 * Frosted glass with a specular rim. The rim is a per-panel PNG painted from a
 * signed-distance model of the panel's rounded rectangle (ported from the
 * design's glassMaps). Only the specular map is used: refraction was dropped on
 * purpose because it pixelated and shook.
 */

export const GLASS_BLUR = 'blur(22px) saturate(1.8) brightness(1.05)';

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

function paintSpecular(w: number, h: number, radius: number, res: number): ImageData {
  const thickness = 20;
  const lightAngle = -122;
  const W = Math.max(1, Math.round(w * res)), H = Math.max(1, Math.round(h * res));
  const hw = w / 2, hh = h / 2;
  const r = Math.min(radius, hw, hh);
  const bezel = Math.max(1, Math.min(Math.min(28, h / 3, w / 3), hw, hh));
  const spec = new ImageData(W, H);
  const px4 = spec.data;
  const la = (lightAngle * Math.PI) / 180, lc = Math.cos(la), ls = Math.sin(la);
  for (let j = 0; j < H; j++) {
    const py = (j + 0.5) / res - hh;
    for (let i = 0; i < W; i++) {
      const px = (i + 0.5) / res - hw;
      const qx = Math.abs(px) - hw + r, qy = Math.abs(py) - hh + r, mx = Math.max(qx, 0), my = Math.max(qy, 0), len = Math.hypot(mx, my);
      const d = len + Math.min(Math.max(qx, qy), 0) - r;
      if (d > 0) continue;
      let nx: number, ny: number;
      if (qx > 0 && qy > 0) { nx = (Math.sign(px) * mx) / len; ny = (Math.sign(py) * my) / len; }
      else if (qx > qy) { nx = Math.sign(px) || 1; ny = 0; } else { nx = 0; ny = Math.sign(py) || 1; }
      const depth = -d, k = j * W + i;
      let Nz = 1;
      if (depth < bezel) {
        const x = clamp(depth / bezel, 0, 1), om = 1 - Math.max(x, 0.02), q4 = 1 - Math.pow(om, 4);
        const dh = Math.pow(om, 3) * Math.pow(q4, -0.75);
        const slope = Math.min((dh * thickness) / bezel, 2.6);
        const Nx = nx * slope, Ny = ny * slope;
        Nz = 1 / Math.hypot(Nx, Ny, 1);
      }
      const dl = nx * lc + ny * ls, x2 = clamp(depth / bezel, 0, 1), rim = Math.exp(-(depth * depth) / 9), lit = Math.max(dl, 0), back = Math.max(-dl, 0);
      const sv = clamp(0.5 * (rim * (0.08 + 0.5 * Math.pow(lit, 1.6) + 0.22 * back * back) + Math.pow(1 - x2, 3) * (0.22 * lit * lit + 0.07 * back * back) + (1 - Nz) * 0.1), 0, 1);
      px4[k * 4] = px4[k * 4 + 1] = px4[k * 4 + 2] = 255;
      px4[k * 4 + 3] = Math.round(sv * 255);
    }
  }
  return spec;
}

// Maps are cached by size, so coming back to a page paints its rims at once.
const cache = new Map<string, string>();
const pending = new Map<string, Promise<string>>();
let queue: Promise<unknown> = Promise.resolve();

function specularUrl(w: number, h: number, radius: number): Promise<string> {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const res = Math.min(dpr, Math.sqrt(1600000 / (w * h)));
  const key = `${w}x${h}r${radius}@${res.toFixed(3)}`;
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  const running = pending.get(key);
  if (running) return running;
  // One map per task, so a page full of panels never blocks a whole frame.
  const job = queue.then(() => new Promise<string>((resolve) => {
    setTimeout(() => {
      const img = paintSpecular(w, h, radius, res);
      const c = document.createElement('canvas');
      c.width = img.width; c.height = img.height;
      c.getContext('2d')!.putImageData(img, 0, 0);
      c.toBlob((blob) => {
        const url = blob ? URL.createObjectURL(blob) : c.toDataURL('image/png');
        cache.set(key, url);
        pending.delete(key);
        resolve(url);
      }, 'image/png');
    }, 0);
  }));
  queue = job.catch(() => undefined);
  pending.set(key, job);
  return job;
}

/** Measures an element and returns its specular rim as an image URL. */
export function useGlassSpecular<T extends HTMLElement>() {
  const [url, setUrl] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [node, setNode] = useState<T | null>(null);
  const ref = useCallback((n: T | null) => setNode(n), []);

  useEffect(() => {
    // Touch screens get a plain CSS rim: painting these maps stalls a phone.
    if (!node || typeof ResizeObserver === 'undefined' || isLite()) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let size = '';
    const measure = () => {
      const w = Math.round(node.offsetWidth), h = Math.round(node.offsetHeight);
      if (!w || !h) return;
      size = `${w}x${h}`;
      const r = parseFloat(getComputedStyle(node).borderTopLeftRadius) || 20;
      void specularUrl(w, h, r).then((u) => { if (alive) { setUrl(u); setStale(false); } });
    };
    // A rim drawn for another size looks warped when stretched: hide it while
    // the panel is resizing and fade the new one in once it settles.
    const ro = new ResizeObserver(() => {
      if (size && `${Math.round(node.offsetWidth)}x${Math.round(node.offsetHeight)}` !== size) setStale(true);
      clearTimeout(timer); timer = setTimeout(measure, 160);
    });
    // First paint first: the rims arrive once the entrance has settled.
    const start = setTimeout(() => { ro.observe(node); measure(); }, 700);
    let mq: MediaQueryList | null = null;
    const onDpr = () => { measure(); listen(); };
    const listen = () => {
      mq?.removeEventListener('change', onDpr);
      mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      mq.addEventListener('change', onDpr);
    };
    listen();
    return () => {
      alive = false;
      clearTimeout(timer); clearTimeout(start);
      ro.disconnect();
      mq?.removeEventListener('change', onDpr);
    };
  }, [node]);

  return [ref, stale ? null : url] as const;
}

/** The rim layer, painted under the panel's content. */
export function Specular({ url }: { url: string | null }) {
  if (!url) return null;
  return (
    <span
      aria-hidden="true"
      className="neo-fade"
      style={{
        position: 'absolute', inset: 0, borderRadius: 'inherit', pointerEvents: 'none',
        backgroundImage: `url(${url})`, backgroundSize: '100% 100%', imageRendering: 'auto', zIndex: -1,
      }}
    />
  );
}

type GlassProps = HTMLAttributes<HTMLElement> & {
  as?: 'div' | 'article' | 'section' | 'aside' | 'nav';
  /** The design's data-glass key. */
  glass: string;
  style?: CSSProperties;
  children?: ReactNode;
};

/** A frosted panel: isolation, backdrop blur and the specular rim. */
export const Glass = forwardRef<HTMLElement, GlassProps>(function Glass({ as = 'div', glass, style, children, ...rest }, fwd) {
  const [ref, url] = useGlassSpecular<HTMLElement>();
  const setRef = useCallback((n: HTMLElement | null) => {
    ref(n);
    if (typeof fwd === 'function') fwd(n); else if (fwd) fwd.current = n;
  }, [ref, fwd]);
  const Tag = as;
  return (
    <Tag
      {...rest}
      ref={setRef}
      data-glass={glass}
      style={{ isolation: 'isolate', backdropFilter: GLASS_BLUR, WebkitBackdropFilter: GLASS_BLUR, ...style }}
    >
      <Specular url={url} />
      {children}
    </Tag>
  );
});
