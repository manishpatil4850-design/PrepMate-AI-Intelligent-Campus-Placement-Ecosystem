import { Loader2 } from 'lucide-react';
import { AppProvider, useApp } from './context/AppContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthScreen } from './components/AuthScreen';
import { LayoutShell } from './components/LayoutShell';
import { DashboardView } from './components/DashboardView';
import { ResumeAnalyzerView } from './components/ResumeAnalyzerView';
import { MockInterviewerView } from './components/MockInterviewerView';
import { ReadinessView } from './components/ReadinessView';
import { CareerRoadmapView } from './components/CareerRoadmapView';
import { DsaPracticeView } from './components/DsaPracticeView';
import { AptitudeView } from './components/AptitudeView';
import { InternshipPortalView } from './components/InternshipPortalView';
import { ProfileSettingsView } from './components/ProfileSettingsView';
import { GapPredictorView } from './components/GapPredictorView';
import { AdaptiveLearningView } from './components/AdaptiveLearningView';
import { TpoAnalyticsView } from './components/TpoAnalyticsView';
import { ToastContainer } from './components/Toast';

function WorkspaceRouter() {
  const { authReady, isAuthenticated, activeNav } = useApp();

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0B1120] text-slate-600 dark:text-slate-300">
        <div className="flex items-center gap-3 text-sm font-medium">
          <Loader2 className="h-5 w-5 animate-spin text-indigo-600" />
          <span>Loading PrepMate AI...</span>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <>
        <AuthScreen />
        <ToastContainer />
      </>
    );
  }

  return (
    <>
      <LayoutShell>
        {activeNav === 'dashboard' && <DashboardView />}
        {activeNav === 'resume' && <ResumeAnalyzerView />}
        {activeNav === 'interview' && <MockInterviewerView />}
        {activeNav === 'readiness' && <ReadinessView />}
        {activeNav === 'gap' && <GapPredictorView />}
        {activeNav === 'adaptive' && <AdaptiveLearningView />}
        {activeNav === 'roadmap' && <CareerRoadmapView />}
        {activeNav === 'dsa' && <DsaPracticeView />}
        {activeNav === 'aptitude' && <AptitudeView />}
        {activeNav === 'portal' && <InternshipPortalView />}
        {activeNav === 'tpo' && <TpoAnalyticsView />}
        {activeNav === 'profile' && <ProfileSettingsView />}
      </LayoutShell>
      <ToastContainer />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <WorkspaceRouter />
      </AppProvider>
    </ErrorBoundary>
  );
}
