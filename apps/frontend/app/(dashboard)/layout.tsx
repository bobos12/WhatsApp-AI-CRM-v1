import { ReactNode, Suspense } from 'react';
import Sidebar from '../../components/layout/Sidebar';
import Header from '../../components/layout/Header';
import BottomNav from '../../components/layout/BottomNav';
import AppMain from '../../components/layout/AppMain';
import CommandPalette from '../../components/layout/CommandPalette';
import NotificationProvider from '../../components/providers/NotificationProvider';
import { RealtimeProvider } from '../../components/providers/RealtimeProvider';
import OnboardingWizard from '../../components/onboarding/OnboardingWizard';
import Toaster from '../../components/ui/Toaster';
import NotificationBanner from '../../components/notifications/NotificationBanner';
import PushPrompt from '../../components/notifications/PushPrompt';
import CrmAssistantBubble from '../../components/layout/CrmAssistantBubble';
import WhatsAppConnectBanner from '../../components/whatsapp/WhatsAppConnectBanner';
import SendingBlockedBanner from '../../components/whatsapp/SendingBlockedBanner';
import { WhatsAppConnectProvider } from '../../components/whatsapp/WhatsAppConnectProvider';
import SetupGate from '../../components/whatsapp/setup/SetupGate';
import AppUpdateBanner from '../../components/layout/AppUpdateBanner';
import ImpersonationBanner from '../../components/layout/ImpersonationBanner';
import ViewportFit from '../../components/layout/ViewportFit';
import NavigationProgress from '../../components/layout/NavigationProgress';
import TopChrome from '../../components/layout/TopChrome';
import TapGuard from '../../components/providers/TapGuard';

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    // Tablet and up: the sidebar and the workspace are two rounded panels
    // floating on the desk. A phone stays edge to edge (bottom nav instead).
    // Pinned frame: the document never scrolls, only panes inside it, so the
    // bottom nav can't jump. Height still follows --app-h for the keyboard.
    <div className="fixed inset-x-0 top-[var(--app-top,0px)] flex h-[var(--app-h,100dvh)] overflow-hidden overscroll-none bg-canvas text-ink sm:bg-desk sm:p-2">
      <ViewportFit />
      <TapGuard />
      <Suspense fallback={null}>
        <NavigationProgress />
      </Suspense>
      <Suspense fallback={null}>
        <NotificationProvider />
      </Suspense>
      <RealtimeProvider>
        {/* One status read for the whole shell — the gate, sidebar line, banner
            and settings all share it. */}
        <WhatsAppConnectProvider>
          {/* Until a number is connected the CRM has nothing to work with, so the
              whole shell waits behind the setup (or "ask your manager") screen. */}
          <SetupGate>
            <OnboardingWizard />
            <Sidebar />
            <div className="relative flex min-w-0 flex-1 flex-col sm:ms-2 sm:overflow-hidden sm:rounded-[var(--r-frame)] sm:border sm:border-line sm:bg-canvas sm:shadow-[0_1px_2px_rgb(0_0_0/0.05)]">
              <TopChrome>
                <Header />
                <ImpersonationBanner />
                <AppUpdateBanner />
                <WhatsAppConnectBanner />
                <SendingBlockedBanner />
              </TopChrome>
              <AppMain>{children}</AppMain>
            </div>
            <BottomNav />
            <CommandPalette />
            <Suspense fallback={null}>
              <NotificationBanner />
            </Suspense>
            <PushPrompt />
            <CrmAssistantBubble />
          </SetupGate>
        </WhatsAppConnectProvider>
      </RealtimeProvider>
      <Toaster />
    </div>
  );
}
