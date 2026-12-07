import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Code2,
  Compass,
  FileSearch,
  MessageSquareCode,
  UserCheck,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useApp } from '../context/AppContext';
import { DSA_PROBLEMS } from '../data/curatedData';
import { extractRepeatedlyMisunderstoodTopics } from '../utils/improvement';
import { calculateRoadmapProgress } from '../utils/scoring';
import type { NavSection } from '../types';

export function DashboardView() {
  const {
    profile,
    readiness,
    resumeAnalyses,
    interviews,
    codingProgress,
    aptitudeResults,
    adaptiveSessions,
    roadmap,
    recentActivities,
    setActiveNav,
    dataLoading,
    theme,
  } = useApp();

  const solvedDsa = codingProgress.filter((p) => p.status === 'solved').length;
  const completedInterviews = interviews.filter((i) => i.status === 'completed');
  const latestResume = resumeAnalyses[0];
  const avgAptitude =
    aptitudeResults.length > 0
      ? Math.round(aptitudeResults.reduce((sum, r) => sum + r.scorePercent, 0) / aptitudeResults.length)
      : null;
  const avgInterview =
    completedInterviews.length > 0
      ? Math.round(
          completedInterviews.reduce((sum, i) => sum + (i.overallScore ?? 0), 0) /
            completedInterviews.length
        )
      : null;
  const roadmapPct = roadmap
    ? calculateRoadmapProgress(roadmap.completedTaskIds, roadmap.totalTasks)
    : null;

  const radarData = readiness.categories.map((c) => ({
    subject: c.label.split(' ')[0],
    fullLabel: c.label,
    score: c.score ?? 0,
    completed: c.status === 'complete',
  }));

  const recentScoresBarData = [
    ...aptitudeResults.slice(0, 4).map((a, idx) => ({
      name: `Apt ${idx + 1}`,
      score: a.scorePercent,
      label: a.category,
    })),
    ...completedInterviews.slice(0, 3).map((i, idx) => ({
      name: `Int ${idx + 1}`,
      score: i.overallScore ?? 0,
      label: `${i.interviewType} Interview`,
    })),
    ...resumeAnalyses.slice(0, 2).map((r, idx) => ({
      name: `Res ${idx + 1}`,
      score: r.overallScore,
      label: r.fileName,
    })),
  ].slice(0, 7);

  const recommendedActions: Array<{
    title: string;
    description: string;
    cta: string;
    nav: NavSection;
  }> = [];

  if (!latestResume) {
    recommendedActions.push({
      title: 'Run your first AI Resume Audit',
      description: 'Upload your PDF resume to measure ATS readiness and missing role keywords.',
      cta: 'Analyze Resume',
      nav: 'resume',
    });
  } else if (latestResume.overallScore < 80) {
    recommendedActions.push({
      title: 'Strengthen ATS resume keywords',
      description: `Current score is ${latestResume.overallScore}/100. Add missing keywords like ${latestResume.missingKeywords.slice(0, 3).join(', ') || 'role skills'}.`,
      cta: 'Review Report',
      nav: 'resume',
    });
  }

  if (completedInterviews.length === 0) {
    recommendedActions.push({
      title: 'Complete a baseline Mock Interview',
      description: `Practice a Technical or HR round for ${profile?.targetRole || 'your target role'} with instant grading.`,
      cta: 'Start Interview',
      nav: 'interview',
    });
  }

  if (aptitudeResults.length === 0) {
    recommendedActions.push({
      title: 'Take a timed Aptitude benchmark',
      description: 'Test Quantitative, Logical, and Verbal speed to unlock your aptitude readiness pillar.',
      cta: 'Start Test',
      nav: 'aptitude',
    });
  }

  if (!roadmap) {
    recommendedActions.push({
      title: 'Generate your AI Career Roadmap',
      description: 'Create a 6-phase weekly study plan calibrated to your daily study hours.',
      cta: 'Build Roadmap',
      nav: 'roadmap',
    });
  }

  if (solvedDsa < 10) {
    recommendedActions.push({
      title: 'Build consistent DSA problem depth',
      description: `You have solved ${solvedDsa} of ${DSA_PROBLEMS.length} core campus placement problems.`,
      cta: 'Practice DSA',
      nav: 'dsa',
    });
  }

  const misunderstoodTopics = extractRepeatedlyMisunderstoodTopics(adaptiveSessions);
  if (misunderstoodTopics.length > 0) {
    recommendedActions.unshift({
      title: `Reinforce weak topic: ${misunderstoodTopics[0].topic}`,
      description: `Missed ${misunderstoodTopics[0].missCount}x in Adaptive Learning. Run a targeted remediation drill.`,
      cta: 'Drill Topic',
      nav: 'adaptive',
    });
  }

  recommendedActions.push({
    title: 'Run AI Placement Gap Predictor',
    description: `Compare your verified skills and scores against configurable ${profile?.targetRole || 'Software Developer'} benchmarks.`,
    cta: 'Predict Gaps',
    nav: 'gap',
  });

  recommendedActions.push({
    title: 'Train weak topics with AI Adaptive Learning',
    description: 'Practice difficulty-calibrated drills that automatically reinforce repeatedly missed concepts.',
    cta: 'Start Drill',
    nav: 'adaptive',
  });

  const gridStroke = theme === 'dark' ? '#1E293B' : '#E2E8F0';
  const tickColor = theme === 'dark' ? '#94A3B8' : '#475569';

  if (dataLoading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-24 rounded-xl bg-slate-200 dark:bg-slate-800/70" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="h-28 rounded-xl bg-slate-200 dark:bg-slate-800/70" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Header Welcome & Student Context */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-6 border-b border-slate-200 dark:border-slate-800">
        <div>
          <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
            Student Placement Workspace
          </p>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Welcome back, {profile?.name?.split(' ')[0] || 'Student'}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-600 dark:text-slate-400">
            <span>{profile?.targetRole || 'Target role not set'}</span>
            {profile?.college && (
              <>
                <span aria-hidden="true">·</span>
                <span>{profile.college}</span>
              </>
            )}
            {profile?.degree && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  {profile.degree} {profile.branch ? `in ${profile.branch}` : ''} ({profile.graduationYear})
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setActiveNav('resume')}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F172A] px-4 py-2 text-sm font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            Analyze Resume
          </button>
          <button
            type="button"
            onClick={() => setActiveNav('interview')}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 transition-colors whitespace-nowrap"
          >
            Practice Mock Interview
          </button>
        </div>
      </section>

      {/* 6 Core Placement KPIs (Flat single-elevation stat grid) */}
      <section aria-label="Key Placement Metrics">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <button
            type="button"
            onClick={() => setActiveNav('readiness')}
            className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 hover:border-indigo-400 dark:hover:border-indigo-500/60 transition-colors"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Placement Readiness
              </span>
              <BarChart3 className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-3xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {readiness.overallScore !== null ? `${readiness.overallScore}` : '—'}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {readiness.overallScore !== null ? '/ 100' : 'Incomplete'}
              </span>
            </div>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">
              {readiness.completedCount} of {readiness.totalCategories} assessment pillars completed
            </p>
          </button>

          <button
            type="button"
            onClick={() => setActiveNav('resume')}
            className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 hover:border-indigo-400 dark:hover:border-indigo-500/60 transition-colors"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Resume Analysis Score
              </span>
              <FileSearch className="h-4 w-4 text-violet-600 dark:text-violet-400" />
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-3xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {latestResume ? `${latestResume.overallScore}` : '—'}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {latestResume ? `ATS ${latestResume.atsScore}/100` : 'Not analyzed'}
              </span>
            </div>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 truncate">
              {latestResume ? latestResume.fileName : 'Upload a PDF resume for Gemini feedback'}
            </p>
          </button>

          <button
            type="button"
            onClick={() => setActiveNav('dsa')}
            className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 hover:border-indigo-400 dark:hover:border-indigo-500/60 transition-colors"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Coding & DSA Progress
              </span>
              <Code2 className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-3xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {solvedDsa}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                / {DSA_PROBLEMS.length} solved
              </span>
            </div>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">
              {codingProgress.filter((p) => p.status === 'attempted').length} in progress across 10 topics
            </p>
          </button>

          <button
            type="button"
            onClick={() => setActiveNav('aptitude')}
            className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 hover:border-indigo-400 dark:hover:border-indigo-500/60 transition-colors"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Aptitude Performance
              </span>
              <BookOpen className="h-4 w-4 text-violet-600 dark:text-violet-400" />
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-3xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {avgAptitude !== null ? `${avgAptitude}%` : '—'}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {aptitudeResults.length > 0 ? `${aptitudeResults.length} test(s)` : 'Incomplete'}
              </span>
            </div>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">
              Quantitative, Logical Reasoning & Verbal
            </p>
          </button>

          <button
            type="button"
            onClick={() => setActiveNav('interview')}
            className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 hover:border-indigo-400 dark:hover:border-indigo-500/60 transition-colors"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Interview Performance
              </span>
              <MessageSquareCode className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-3xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {avgInterview !== null ? `${avgInterview}` : '—'}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {avgInterview !== null ? '/ 100 avg' : 'No completed rounds'}
              </span>
            </div>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">
              {completedInterviews.length} completed AI mock interview{completedInterviews.length === 1 ? '' : 's'}
            </p>
          </button>

          <button
            type="button"
            onClick={() => setActiveNav('roadmap')}
            className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 hover:border-indigo-400 dark:hover:border-indigo-500/60 transition-colors"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Career Roadmap
              </span>
              <Compass className="h-4 w-4 text-violet-600 dark:text-violet-400" />
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-3xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {roadmapPct !== null ? `${roadmapPct}%` : '—'}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {roadmap ? `${roadmap.completedTaskIds.length}/${roadmap.totalTasks} tasks` : 'Not generated'}
              </span>
            </div>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 truncate">
              {roadmap ? roadmap.targetCareer : 'Generate your tailored weekly learning plan'}
            </p>
          </button>
        </div>
      </section>

      {/* Analytics Charts Row */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Readiness Breakdown Radar */}
        <div className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Placement Readiness Pillars
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Scores across completed modules (incomplete categories display at 0 until evaluated)
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveNav('readiness')}
              className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap"
            >
              Adjust weights
            </button>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <RadarChart data={radarData} outerRadius="74%">
                <PolarGrid stroke={gridStroke} />
                <PolarAngleAxis dataKey="subject" tick={{ fill: tickColor, fontSize: 12 }} />
                <PolarRadiusAxis angle={30} domain={[0, 100]} tick={false} axisLine={false} />
                <Radar
                  name="Score"
                  dataKey="score"
                  stroke="#6366F1"
                  fill="#6366F1"
                  fillOpacity={0.28}
                  strokeWidth={2}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: theme === 'dark' ? '#0F172A' : '#FFFFFF',
                    borderColor: gridStroke,
                    borderRadius: '0.5rem',
                    fontSize: '12px',
                  }}
                />
              </RadarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Assessment Score Distribution */}
        <div className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Recent Assessment Scores
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Recorded scores from Aptitude tests, AI Mock Interviews, and Resume Audits
              </p>
            </div>
          </div>

          {recentScoresBarData.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-center px-6">
              <UserCheck className="h-8 w-8 text-slate-400 mb-3" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                No completed assessments yet
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-xs">
                Complete an aptitude test, resume analysis, or mock interview to chart your real scores here.
              </p>
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={recentScoresBarData} margin={{ top: 10, right: 12, left: -16, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                  <XAxis dataKey="name" tick={{ fill: tickColor, fontSize: 12 }} axisLine={false} tickLine={false} />
                  <YAxis domain={[0, 100]} tick={{ fill: tickColor, fontSize: 12 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: theme === 'dark' ? '#0F172A' : '#FFFFFF',
                      borderColor: gridStroke,
                      borderRadius: '0.5rem',
                      fontSize: '12px',
                    }}
                    formatter={(value: unknown) => [`${value} / 100`, 'Score']}
                  />
                  <Bar dataKey="score" fill="#6366F1" radius={[6, 6, 0, 0]} maxBarSize={38} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </section>

      {/* Bottom Split: Recommended Next Actions & Recent Activity */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Recommended Next Actions */}
        <div className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Recommended Next Actions
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Prioritized steps based on your current placement profile
          </p>

          <div className="mt-5 divide-y divide-slate-200 dark:divide-slate-800">
            {recommendedActions.slice(0, 4).map((action) => (
              <div key={action.title} className="py-4 first:pt-0 last:pb-0 flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h3 className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {action.title}
                  </h3>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {action.description}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveNav(action.nav)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 whitespace-nowrap shrink-0 mt-0.5"
                >
                  {action.cta}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
            {recommendedActions.length === 0 && (
              <p className="py-4 text-sm text-slate-600 dark:text-slate-400">
                All core preparation tracks are active. Explore the Internship Portal or take a Hard mock interview to push further.
              </p>
            )}
          </div>
        </div>

        {/* Recent Activities */}
        <div className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Recent Activity
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Synced preparation timeline across all modules
          </p>

          {recentActivities.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm text-slate-600 dark:text-slate-400">
                No activity recorded yet. Start by analyzing a resume or solving a DSA problem.
              </p>
            </div>
          ) : (
            <ul className="mt-5 divide-y divide-slate-200 dark:divide-slate-800">
              {recentActivities.map((act) => (
                <li key={act.id} className="py-3.5 first:pt-0 last:pb-0 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {act.title}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                      {act.detail} · {new Date(act.timestampIso).toLocaleDateString()}
                    </p>
                  </div>
                  {act.scoreLabel && (
                    <span className="font-mono text-xs font-semibold tabular-nums text-indigo-600 dark:text-indigo-400 whitespace-nowrap shrink-0">
                      {act.scoreLabel}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
