'use client';

import { createContext, useContext, useEffect, useState } from 'react';

type Theme = 'light' | 'dark';

interface ThemeContextValue {
  theme: Theme;
  toggle: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'dark',
  toggle: () => {},
});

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
  const color = canvas ? (dark ? '#161717' : '#F4F6F5') : (dark ? '#1D1F1F' : '#FFFFFF');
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
    const stored = localStorage.getItem('crm-theme') as Theme | null;
    const preferred = window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
    const initial = stored ?? preferred;
    setTheme(initial);
    applyTheme(initial);
  }, []);

  const toggle = () => {
    setTheme((prev) => {
      const next: Theme = prev === 'dark' ? 'light' : 'dark';
      localStorage.setItem('crm-theme', next);
      applyTheme(next, true);
      return next;
    });
  };

  return (
    <ThemeContext.Provider value={{ theme, toggle }}>
      {children}
    </ThemeContext.Provider>
  );
}
