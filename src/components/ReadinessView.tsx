import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookmarkPlus,
  CheckCircle2,
  Loader2,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useApp } from '../context/AppContext';
import {
  calculatePlacementReadiness,
  DEFAULT_READINESS_WEIGHTS,
} from '../utils/scoring';
import {
  analyzeSkillGaps,
  compareReadinessSnapshots,
  computeExplainableBreakdown,
  extractRepeatedlyMisunderstoodTopics,
  recommendNextLearningActivities,
} from '../utils/improvement';
import { DSA_PROBLEMS, ROLE_REQUIREMENTS } from '../data/curatedData';
import {
  generateImprovementPlanApi,
  requestReadinessRecommendationsApi,
  type ImprovementPlanApiResult,
  type ReadinessRecommendationApiResult,
  type StreamProgressUpdate,
} from '../lib/api';
import type { NavSection, ReadinessWeights } from '../types';

const CATEGORY_TO_NAV: Record<keyof ReadinessWeights, NavSection> = {
  dsa: 'dsa',
  aptitude: 'aptitude',
  technical: 'interview',
  interview: 'interview',
  resume: 'resume',
};

export function ReadinessView() {
  const {
    profile,
    roadmap,
    resumeAnalyses,
    interviews,
    codingProgress,
    aptitudeResults,
    adaptiveSessions,
    readinessSnapshots,
    readinessWeights,
    updateReadinessWeights,
    saveReadinessSnapshot,
    setActiveNav,
    notify,
    theme,
  } = useApp();

  const [draftWeights, setDraftWeights] = useState<ReadinessWeights>(readinessWeights);
  useEffect(() => {
    setDraftWeights(readinessWeights);
  }, [readinessWeights]);
  const [savingWeights, setSavingWeights] = useState(false);
  const [aiPlan, setAiPlan] = useState<ReadinessRecommendationApiResult | null>(null);
  const [loadingAi, setLoadingAi] = useState(false);

  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [compareSnapshotId, setCompareSnapshotId] = useState<string>(
    readinessSnapshots[0]?.id ?? ''
  );
  const [improvementPlan, setImprovementPlan] = useState<ImprovementPlanApiResult | null>(null);
  const [loadingImprovement, setLoadingImprovement] = useState(false);
  const [improvementStream, setImprovementStream] = useState<StreamProgressUpdate | null>(null);

  const liveReadiness = calculatePlacementReadiness({
    resumeAnalyses,
    interviews,
    codingProgress,
    totalDsaProblems: DSA_PROBLEMS.length,
    aptitudeResults,
    weights: draftWeights,
  });

  const explainableBreakdown = useMemo(
    () => computeExplainableBreakdown(liveReadiness),
    [liveReadiness]
  );

  const selectedPreviousSnapshot = useMemo(() => {
    if (readinessSnapshots.length === 0) return null;
    return (
      readinessSnapshots.find((s) => s.id === compareSnapshotId) ?? readinessSnapshots[0]
    );
  }, [readinessSnapshots, compareSnapshotId]);

  const comparison = useMemo(
    () => compareReadinessSnapshots(selectedPreviousSnapshot, liveReadiness),
    [selectedPreviousSnapshot, liveReadiness]
  );

  const trajectoryChartData = useMemo(() => {
    const sorted = [...readinessSnapshots].sort((a, b) =>
      a.createdAtIso.localeCompare(b.createdAtIso)
    );
    const points = sorted.map((s) => ({
      name: s.label.length > 14 ? `${s.label.slice(0, 13)}…` : s.label,
      score: s.overallScore ?? 0,
    }));
    if (liveReadiness.overallScore !== null) {
      points.push({ name: 'Current', score: liveReadiness.overallScore });
    }
    return points;
  }, [readinessSnapshots, liveReadiness.overallScore]);

  const misunderstoodTopics = useMemo(
    () => extractRepeatedlyMisunderstoodTopics(adaptiveSessions),
    [adaptiveSessions]
  );

  const nextBestActivities = useMemo(() => {
    const targetRole = profile?.targetRole || 'Software Developer';
    const blueprint =
      ROLE_REQUIREMENTS.find((r) => r.role === targetRole) ?? ROLE_REQUIREMENTS[0];
    const latestResumeSkills = resumeAnalyses[0]?.identifiedSkills ?? [];
    const gapReport = analyzeSkillGaps({
      studentSkills: profile?.skills ?? [],
      resumeSkills: latestResumeSkills,
      requirement: blueprint,
      readiness: liveReadiness,
    });
    return recommendNextLearningActivities({
      readiness: liveReadiness,
      gapReport,
      misunderstoodTopics,
      hasRoadmap: Boolean(roadmap),
    });
  }, [profile?.targetRole, profile?.skills, resumeAnalyses, liveReadiness, misunderstoodTopics, roadmap]);

  const weightSum =
    draftWeights.dsa +
    draftWeights.aptitude +
    draftWeights.technical +
    draftWeights.interview +
    draftWeights.resume;

  const chartData = liveReadiness.categories.map((c) => ({
    name: c.label.split(' ')[0],
    score: c.score ?? 0,
    status: c.status,
  }));

  async function handleSaveWeights() {
    setSavingWeights(true);
    try {
      await updateReadinessWeights(draftWeights);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save readiness weights.');
    } finally {
      setSavingWeights(false);
    }
  }

  function handleResetWeights() {
    setDraftWeights({ ...DEFAULT_READINESS_WEIGHTS });
  }

  async function handleGenerateAiCoaching() {
    setLoadingAi(true);
    try {
      const res = await requestReadinessRecommendationsApi({
        targetRole: profile?.targetRole || 'Software Developer',
        overallScore: liveReadiness.overallScore,
        categories: liveReadiness.categories.map((c) => ({
          label: c.label,
          score: c.score,
        })),
      });
      setAiPlan(res);
      notify('success', 'Personalized readiness coaching generated.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to generate recommendations.');
    } finally {
      setLoadingAi(false);
    }
  }

  async function handleSaveSnapshot() {
    setSavingSnapshot(true);
    try {
      const label =
        snapshotLabel.trim() || `Checkpoint ${readinessSnapshots.length + 1}`;
      await saveReadinessSnapshot(label);
      setSnapshotLabel('');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save readiness snapshot.');
    } finally {
      setSavingSnapshot(false);
    }
  }

  async function handleGenerateImprovementPlan() {
    setLoadingImprovement(true);
    setImprovementStream({
      stage: 'Synthesizing personalized improvement trajectory...',
      progress: 12,
      previewText: '',
    });
    try {
      const res = await generateImprovementPlanApi(
        {
          targetRole: profile?.targetRole || 'Software Developer',
          previousScore: comparison.previousScore,
          currentScore: comparison.currentScore,
          improvedAreas: comparison.improvedAreas,
          remainingWeaknesses: comparison.remainingWeaknesses,
          adaptiveMisunderstoodTopics: misunderstoodTopics.slice(0, 5).map((t) => t.topic),
        },
        (update) => setImprovementStream(update)
      );
      setImprovementPlan(res);
      notify('success', 'Personalized placement improvement plan generated.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to generate improvement plan.');
    } finally {
      setLoadingImprovement(false);
      setImprovementStream(null);
    }
  }

  const gridStroke = theme === 'dark' ? '#1E293B' : '#E2E8F0';
  const tickColor = theme === 'dark' ? '#94A3B8' : '#475569';

  return (
    <div className="space-y-8">
      <header className="pb-6 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Placement Readiness Score
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Calculated strictly from completed assessments using configurable category weights. Unattempted tracks remain incomplete.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleGenerateAiCoaching()}
          disabled={loadingAi}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 transition-colors disabled:opacity-60 whitespace-nowrap self-start sm:self-auto"
        >
          {loadingAi ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          {loadingAi ? 'Generating Coaching...' : 'AI Readiness Coaching'}
        </button>
      </header>

      {/* Top Overview + Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 flex flex-col justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Weighted Overall Readiness
            </p>
            <div className="mt-3 flex items-baseline gap-3">
              <span
                data-testid="overall-readiness-score"
                className="text-5xl font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400"
              >
                {liveReadiness.overallScore !== null ? liveReadiness.overallScore : '—'}
              </span>
              <span className="text-sm text-slate-500 dark:text-slate-400">
                {liveReadiness.overallScore !== null ? '/ 100' : 'Incomplete'}
              </span>
            </div>
            <p className="mt-3 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {liveReadiness.completedCount === 0
                ? 'No assessments completed yet. Finish a resume audit, aptitude test, DSA problem, or mock interview to compute your baseline.'
                : `Computed across ${liveReadiness.completedCount} of ${liveReadiness.totalCategories} completed categories. Incomplete pillars are excluded rather than assumed.`}
            </p>
          </div>

          <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div>
              <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                Strongest Areas
              </p>
              <p className="mt-1 text-xs text-slate-700 dark:text-slate-300">
                {liveReadiness.strongestAreas.length > 0
                  ? liveReadiness.strongestAreas.map((a) => `${a.label} (${a.score}/100)`).join(' · ')
                  : 'Complete at least one assessment to identify strengths'}
              </p>
            </div>
            <div>
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                Focus Areas to Improve
              </p>
              <p className="mt-1 text-xs text-slate-700 dark:text-slate-300">
                {liveReadiness.weakestAreas.length > 0
                  ? liveReadiness.weakestAreas.map((a) => `${a.label} (${a.score}/100)`).join(' · ')
                  : liveReadiness.incompleteAreas.length > 0
                    ? `Complete pending: ${liveReadiness.incompleteAreas.map((a) => a.label).join(', ')}`
                    : 'All completed categories are above 75/100'}
              </p>
            </div>
          </div>
        </section>

        <section className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Category Score Comparison
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-4">
            Visual comparison across all five placement pillars
          </p>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} layout="vertical" margin={{ top: 4, right: 20, left: 16, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} horizontal={false} />
                <XAxis type="number" domain={[0, 100]} tick={{ fill: tickColor, fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="name" tick={{ fill: tickColor, fontSize: 12 }} axisLine={false} tickLine={false} width={96} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: theme === 'dark' ? '#0F172A' : '#FFFFFF',
                    borderColor: gridStroke,
                    borderRadius: '0.5rem',
                    fontSize: '12px',
                  }}
                  formatter={(value: unknown, _name: unknown, props: { payload?: { status?: string } }) =>
                    props.payload?.status === 'incomplete' ? ['Incomplete', 'Status'] : [`${value}/100`, 'Score']
                  }
                />
                <Bar dataKey="score" fill="#6366F1" radius={[0, 6, 6, 0]} barSize={22} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Category Breakdown + Configurable Weight Sliders */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Category Details */}
        <section className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white mb-4">
            Individual Category Breakdown
          </h2>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {liveReadiness.categories.map((cat) => (
              <div key={cat.key} className="py-4 first:pt-0 last:pb-0 space-y-2">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-2">
                    {cat.status === 'complete' ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    ) : (
                      <AlertCircle className="h-4 w-4 text-amber-500 shrink-0" />
                    )}
                    <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {cat.label}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                      · Weight {cat.weight}%
                    </span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
                      {cat.score !== null ? `${cat.score}/100` : 'Incomplete'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveNav(CATEGORY_TO_NAV[cat.key])}
                      className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap"
                    >
                      {cat.status === 'incomplete' ? 'Complete' : 'Improve'}
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-200 ${
                      cat.status === 'incomplete' ? 'bg-slate-300 dark:bg-slate-700' : 'bg-indigo-600'
                    }`}
                    style={{ width: `${cat.score ?? 0}%` }}
                  />
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">{cat.detail}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Configurable Weights Panel */}
        <section className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Configurable Weights
              </h2>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              Total: {weightSum}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Tailor scoring priorities to your target company hiring rubric (for example, emphasize DSA for product roles or Aptitude for mass campus drives).
          </p>

          <div className="space-y-4">
            {(
              [
                ['dsa', 'DSA & Problem Solving'],
                ['aptitude', 'Aptitude & Reasoning'],
                ['technical', 'Technical Depth'],
                ['interview', 'Communication & Interview'],
                ['resume', 'Resume & ATS Quality'],
              ] as Array<[keyof ReadinessWeights, string]>
            ).map(([key, label]) => (
              <div key={key}>
                <div className="flex items-center justify-between text-xs mb-1">
                  <label htmlFor={`weight-${key}`} className="font-medium text-slate-700 dark:text-slate-300">
                    {label}
                  </label>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-white">
                    {draftWeights[key]}%
                  </span>
                </div>
                <input
                  id={`weight-${key}`}
                  type="range"
                  min={0}
                  max={60}
                  step={5}
                  value={draftWeights[key]}
                  onChange={(e) =>
                    setDraftWeights((prev) => ({ ...prev, [key]: Number(e.target.value) }))
                  }
                  className="w-full accent-indigo-600"
                />
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={handleResetWeights}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Default
            </button>
            <button
              type="button"
              onClick={() => void handleSaveWeights()}
              disabled={savingWeights}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 transition-colors disabled:opacity-60"
            >
              {savingWeights ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              Save Weights
            </button>
          </div>
        </section>
      </div>

      {/* Gemini AI Personalized Recommendations */}
      {aiPlan && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              Gemini Placement Readiness Action Plan
            </h2>
            <p className="mt-1.5 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
              {aiPlan.summary}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
            {aiPlan.actionPlan.map((step, idx) => (
              <div
                key={idx}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B1120]/60 p-4"
              >
                <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                  {step.priority} Priority · {step.area}
                </p>
                <p className="mt-1 text-sm font-medium text-slate-900 dark:text-slate-100">
                  {step.action}
                </p>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Expected impact: {step.impact}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Placement Improvement Engine: Explainable Formula + Previous vs Current Comparison */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Explainable Score Contributions Table */}
        <section className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Explainable Score Calculation
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Exact weighted point contribution of every completed assessment pillar (no black-box or random scoring).
          </p>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="pb-2 font-medium">Pillar</th>
                  <th className="pb-2 font-medium text-right">Raw Score</th>
                  <th className="pb-2 font-medium text-right">Eff. Weight</th>
                  <th className="pb-2 font-medium text-right">Contribution</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                {explainableBreakdown.map((row) => (
                  <tr key={row.key}>
                    <td className="py-2.5 pr-2 font-sans font-medium text-slate-800 dark:text-slate-200">
                      {row.label}
                    </td>
                    <td className="py-2.5 text-right text-slate-700 dark:text-slate-300">
                      {row.score !== null ? `${row.score}/100` : 'Incomplete'}
                    </td>
                    <td className="py-2.5 text-right text-slate-500 dark:text-slate-400">
                      {row.status === 'complete' ? `${row.effectiveWeightPercent}%` : 'Excluded'}
                    </td>
                    <td className="py-2.5 text-right font-semibold text-indigo-600 dark:text-indigo-400">
                      {row.status === 'complete' ? `+${row.pointContribution}` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Previous vs Current Improvement Comparison */}
        <section className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-indigo-500" />
                Previous vs. Current Progress
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Save milestone snapshots to measure real score gains and remaining weaknesses.
              </p>
            </div>
            {readinessSnapshots.length > 0 && (
              <select
                aria-label="Baseline snapshot to compare against"
                value={selectedPreviousSnapshot?.id ?? ''}
                onChange={(e) => setCompareSnapshotId(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1 text-xs text-slate-800 dark:text-slate-200"
              >
                {readinessSnapshots.map((s) => (
                  <option key={s.id} value={s.id}>
                    vs. {s.label} ({s.overallScore ?? '—'})
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Save Snapshot Form */}
          <div className="flex gap-2">
            <input
              type="text"
              value={snapshotLabel}
              onChange={(e) => setSnapshotLabel(e.target.value)}
              placeholder="Snapshot label (e.g., Week 4 Checkpoint)"
              className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleSaveSnapshot()}
              disabled={savingSnapshot}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              {savingSnapshot ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BookmarkPlus className="h-3.5 w-3.5 text-indigo-500" />}
              Save Snapshot
            </button>
          </div>

          {comparison.hasPrevious ? (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B1120]/60 p-3 text-center">
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Baseline</p>
                  <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-white">
                    {comparison.previousScore ?? '—'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Current</p>
                  <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
                    {comparison.currentScore ?? '—'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Net Delta</p>
                  <p
                    className={`mt-0.5 font-mono text-lg font-semibold tabular-nums ${
                      (comparison.overallDelta ?? 0) > 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : (comparison.overallDelta ?? 0) < 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {comparison.overallDelta === null
                      ? '—'
                      : comparison.overallDelta > 0
                        ? `+${comparison.overallDelta}`
                        : `${comparison.overallDelta}`}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg border border-emerald-200/70 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20 p-3">
                  <p className="font-semibold text-emerald-800 dark:text-emerald-300">
                    Measured Improvements
                  </p>
                  <p className="mt-1 text-emerald-700 dark:text-emerald-200/90">
                    {comparison.improvedAreas.length > 0
                      ? comparison.improvedAreas.join(' · ')
                      : 'Complete more assessments to record score growth.'}
                  </p>
                </div>
                <div className="rounded-lg border border-amber-200/70 dark:border-amber-900/50 bg-amber-50/50 dark:bg-amber-950/20 p-3">
                  <p className="font-semibold text-amber-800 dark:text-amber-300">
                    Remaining Weaknesses
                  </p>
                  <p className="mt-1 text-amber-800 dark:text-amber-200/90">
                    {comparison.remainingWeaknesses.length > 0
                      ? comparison.remainingWeaknesses.join(' · ')
                      : 'All pillars currently >= 70/100.'}
                  </p>
                </div>
              </div>

              {/* Per-pillar delta table */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1">
                {comparison.categoryDeltas.map((d) => (
                  <div
                    key={d.key}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-[#0B1120]/60 px-2.5 py-2 text-center"
                  >
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                      {d.label.split(' ')[0]}
                    </p>
                    <p className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-white">
                      {d.previous ?? '—'} → {d.current ?? '—'}
                    </p>
                    {d.delta !== null && (
                      <p
                        className={`font-mono text-[10px] font-semibold tabular-nums ${
                          d.delta > 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : d.delta < 0
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-400'
                        }`}
                      >
                        {d.delta > 0 ? `+${d.delta}` : d.delta}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No historical snapshots saved yet. Click "Save Snapshot" to capture your baseline and measure improvement over time.
            </p>
          )}
        </section>
      </div>

      {/* Deterministic Next Best Learning Activities */}
      {nextBestActivities.length > 0 && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Recommended Next Best Learning Activities
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Ranked directly from your actual assessment gaps, configured weights, missing skills, and adaptive drills.
            </p>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {nextBestActivities.map((act) => {
              const badgeCls =
                act.priority === 'Critical'
                  ? 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300'
                  : act.priority === 'High'
                    ? 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300'
                    : 'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-300';
              return (
                <div
                  key={act.id}
                  className="py-3.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded border px-2 py-0.5 text-[10px] font-semibold uppercase ${badgeCls}`}>
                        {act.priority}
                      </span>
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        {act.category} · {act.expectedImpact}
                      </span>
                    </div>
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {act.title}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {act.rationale}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveNav(act.targetNav)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40 px-3.5 py-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-950 whitespace-nowrap shrink-0 self-start sm:self-center"
                  >
                    Start Activity
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Progress Trajectory Chart & AI Improvement Plan */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Readiness Trajectory & Personalized Improvement Engine
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Connects your readiness deltas with adaptive learning weaknesses to generate high-leverage next steps.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleGenerateImprovementPlan()}
            disabled={loadingImprovement}
            className="inline-flex items-center gap-2 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40 px-4 py-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-950 disabled:opacity-60 whitespace-nowrap self-start sm:self-auto"
          >
            {loadingImprovement ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            {loadingImprovement ? 'Analyzing Trajectory...' : 'Generate AI Improvement Plan'}
          </button>
        </div>

        {trajectoryChartData.length >= 2 && (
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={trajectoryChartData} margin={{ top: 10, right: 20, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis dataKey="name" tick={{ fill: tickColor, fontSize: 11 }} />
                <YAxis domain={[0, 100]} tick={{ fill: tickColor, fontSize: 11 }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: theme === 'dark' ? '#0F172A' : '#FFFFFF',
                    borderColor: gridStroke,
                    borderRadius: '0.5rem',
                    fontSize: '12px',
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="score"
                  name="Readiness Score"
                  stroke="#6366F1"
                  strokeWidth={2.5}
                  dot={{ r: 4, fill: '#6366F1' }}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}

        {loadingImprovement && improvementStream && (
          <div className="rounded-lg border border-indigo-200/70 dark:border-indigo-900/60 bg-indigo-50/50 dark:bg-indigo-950/20 p-4 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-2 font-medium text-indigo-700 dark:text-indigo-300">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {improvementStream.stage}
              </span>
              <span className="font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
                {improvementStream.progress}%
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-indigo-100 dark:bg-indigo-950">
              <div
                className="h-full rounded-full bg-indigo-600 transition-all duration-300"
                style={{ width: `${improvementStream.progress}%` }}
              />
            </div>
            {improvementStream.previewText && (
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {improvementStream.previewText}
              </p>
            )}
          </div>
        )}

        {improvementPlan && (
          <div className="space-y-4 border-t border-slate-200 dark:border-slate-800 pt-5">
            <div className="rounded-lg border border-indigo-200/70 dark:border-indigo-900/50 bg-indigo-50/40 dark:bg-indigo-950/20 p-4">
              <p className="text-sm font-medium text-slate-900 dark:text-white">
                {improvementPlan.summary}
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                {improvementPlan.progressNarrative}
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {improvementPlan.nextSteps.map((step, idx) => (
                <div
                  key={`${step.title}-${idx}`}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B1120]/60 p-4"
                >
                  <p className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                    {step.category} · {step.expectedGain}
                  </p>
                  <p className="mt-1 text-sm font-medium text-slate-900 dark:text-slate-100">
                    {step.title}
                  </p>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                    {step.rationale}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
