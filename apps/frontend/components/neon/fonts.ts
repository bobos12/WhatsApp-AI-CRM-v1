import localFont from 'next/font/local';

// Font files live in the repo so a build never depends on Google Fonts.
// Exposed as CSS variables on the app shell.
export const neonText = localFont({
  src: [
    { path: '../fonts/ibm-plex-sans-arabic-300.woff2', weight: '300' },
    { path: '../fonts/ibm-plex-sans-arabic-400.woff2', weight: '400' },
    { path: '../fonts/ibm-plex-sans-arabic-500.woff2', weight: '500' },
    { path: '../fonts/ibm-plex-sans-arabic-600.woff2', weight: '600' },
  ],
  variable: '--neo-font-ar',
  display: 'swap',
});

export const neonNum = localFont({
  src: '../fonts/inter-latin.woff2',
  weight: '400 600',
  variable: '--neo-font-num',
  display: 'swap',
});
