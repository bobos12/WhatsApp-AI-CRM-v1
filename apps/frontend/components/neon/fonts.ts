import { IBM_Plex_Sans_Arabic, Inter } from 'next/font/google';

// Self-hosted by next/font; exposed as CSS variables on the app shell.
export const neonText = IBM_Plex_Sans_Arabic({
  subsets: ['arabic', 'latin'],
  weight: ['300', '400', '500', '600'],
  variable: '--neo-font-ar',
  display: 'swap',
});

export const neonNum = Inter({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--neo-font-num',
  display: 'swap',
});
