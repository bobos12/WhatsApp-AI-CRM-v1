'use client';

import ErrorScreen from '@/components/system/ErrorScreen';

/** Anything that breaks outside the dashboard (login, landing): a friendly full-page screen. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorScreen error={error} reset={reset} variant="page" />;
}
