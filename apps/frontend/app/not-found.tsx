import ErrorScreen from '@/components/system/ErrorScreen';

/** Any unknown address: where to go instead, in the reader's language. */
export default function NotFound() {
  return <ErrorScreen kind="notFound" variant="page" />;
}
