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
import NeonShell, { Workspace } from '../../components/neon/NeonShell';

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    // Tablet and up: the glass sidebar and the workspace float on the storm
    // sky. A phone stays edge to edge (bottom nav instead).
    // Pinned frame: the document never scrolls, only panes inside it, so the
    // bottom nav can't jump. Height still follows --app-h for the keyboard.
    <NeonShell>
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
            <Workspace>
              <TopChrome>
                <Header />
                <ImpersonationBanner />
                <AppUpdateBanner />
                <WhatsAppConnectBanner />
                <SendingBlockedBanner />
              </TopChrome>
              <AppMain>{children}</AppMain>
            </Workspace>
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
    </NeonShell>
  );
}
