import localFont from 'next/font/local'

// Font files live in the repo so a build never depends on Google Fonts. Scoped
// to the landing page through CSS variables, so the app keeps its own stack.
export const nxLatin = localFont({
  src: '../fonts/instrument-sans-latin.woff2',
  weight: '400 700',
  variable: '--nx-font-latin',
  display: 'swap',
})

export const nxArabic = localFont({
  src: [
    { path: '../fonts/ibm-plex-sans-arabic-400.woff2', weight: '400' },
    { path: '../fonts/ibm-plex-sans-arabic-500.woff2', weight: '500' },
    { path: '../fonts/ibm-plex-sans-arabic-600.woff2', weight: '600' },
    { path: '../fonts/ibm-plex-sans-arabic-700.woff2', weight: '700' },
  ],
  variable: '--nx-font-arabic',
  display: 'swap',
})
