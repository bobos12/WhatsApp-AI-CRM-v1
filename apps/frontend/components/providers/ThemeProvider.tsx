'use client';

import { createContext, useCallback, useContext, useEffect, useState } from 'react';

type Theme = 'light' | 'dark';

interface ThemeContextValue {
  theme: Theme;
  toggle: () => void;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'dark',
  toggle: () => {},
  setTheme: () => {},
});

/** The Neon key; `crm-theme` is still read so nobody's choice is lost. */
const STORAGE_KEY = 'neon-theme';
const LEGACY_KEY = 'crm-theme';

function storedTheme(): Theme | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null;
  }
}

function persist(theme: Theme) {
  try {
    localStorage.setItem(STORAGE_KEY, theme);
    localStorage.setItem(LEGACY_KEY, theme);
  } catch { /* storage blocked */ }
}

export function useTheme() {
  return useContext(ThemeContext);
}

// Status bar colour tracks whatever sits under it: the header surface
// (--surface), or the page canvas (--canvas) where the workspace's phone app
// bar is transparent — TopChrome marks those routes with data-chrome="canvas".
export function syncThemeColor() {
  const root = document.documentElement;
  const dark = root.classList.contains('dark');
  const canvas = root.dataset.chrome === 'canvas';
  const color = canvas ? (dark ? '#0D1011' : '#EEF2F0') : (dark ? '#171A1B' : '#FFFFFF');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
}

let fadeTimer = 0;

function applyTheme(theme: Theme, fade = false) {
  const root = document.documentElement;
  if (fade) {
    // Every colour cross-fades during the switch only (see .theme-fade).
    root.classList.add('theme-fade');
    window.clearTimeout(fadeTimer);
    fadeTimer = window.setTimeout(() => root.classList.remove('theme-fade'), 320);
  }
  root.classList.toggle('dark', theme === 'dark');
  syncThemeColor();
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<Theme>('dark');

  useEffect(() => {
    // Dark is the default look; a stored choice wins.
    const initial = storedTheme() ?? 'dark';
    setTheme(initial);
    applyTheme(initial);
  }, []);

  const choose = useCallback((next: Theme) => {
    setTheme((prev) => {
      if (prev === next) return prev;
      persist(next);
      applyTheme(next, true);
      return next;
    });
  }, []);

  const toggle = useCallback(() => {
    setTheme((prev) => {
      const next: Theme = prev === 'dark' ? 'light' : 'dark';
      persist(next);
      applyTheme(next, true);
      return next;
    });
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, toggle, setTheme: choose }}>
      {children}
    </ThemeContext.Provider>
  );
}
