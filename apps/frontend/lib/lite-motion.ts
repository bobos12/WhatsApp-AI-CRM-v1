/**
 * Phones and tablets get the same look drawn the cheap way: a still sky, solid
 * glass, and motion the compositor can run alone. Keep this query in step with
 * the "Touch screens" block in components/neon/neon.css.
 */
export const LITE_QUERY = '(max-width: 639.98px), (hover: none) and (pointer: coarse)';

export const isLite = () => typeof window !== 'undefined' && window.matchMedia(LITE_QUERY).matches;
