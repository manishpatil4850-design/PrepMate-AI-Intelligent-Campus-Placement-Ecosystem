import { AppProvider, useApp } from './context/AppContext';
import { ErrorBoundary } from './components/ErrorBoundary';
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
  const { activeNav } = useApp();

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
