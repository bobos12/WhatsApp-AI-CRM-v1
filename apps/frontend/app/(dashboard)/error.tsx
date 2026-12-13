'use client';

import ErrorScreen from '@/components/system/ErrorScreen';

/**
 * A page that breaks keeps the app around it: the sidebar and tab bar stay, so
 * the person can retry or simply go somewhere else.
 */
export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorScreen error={error} reset={reset} variant="inline" />;
}
