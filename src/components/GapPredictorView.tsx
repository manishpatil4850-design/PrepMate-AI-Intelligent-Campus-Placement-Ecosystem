import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Crosshair,
  Loader2,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ROLE_REQUIREMENTS, TARGET_ROLES } from '../data/curatedData';
import { analyzeSkillGaps } from '../utils/improvement';
import { predictSkillGapsApi, type StreamProgressUpdate } from '../lib/api';
import type { GapAnalysisRecord, RoleRequirementBlueprint } from '../types';

export function GapPredictorView() {
  const {
    profile,
    resumeAnalyses,
    readiness,
    gapAnalyses,
    saveGapAnalysis,
    saveProfile,
    setActiveNav,
    notify,
  } = useApp();

  const initialRole = profile?.targetRole || TARGET_ROLES[0];
  const [selectedRole, setSelectedRole] = useState<string>(initialRole);
  const roleManuallyChanged = useRef(false);
  const [customBlueprints, setCustomBlueprints] = useState<Record<string, RoleRequirementBlueprint>>({});
  const [newSkillInput, setNewSkillInput] = useState('');
  const [showThresholds, setShowThresholds] = useState(false);

  const [generating, setGenerating] = useState(false);
  const [streamProgress, setStreamProgress] = useState<StreamProgressUpdate | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(
    gapAnalyses[0]?.id ?? null
  );

  useEffect(() => {
    if (!roleManuallyChanged.current && profile?.targetRole) {
      setSelectedRole(profile.targetRole);
    }
  }, [profile?.targetRole]);

  useEffect(() => {
    if (gapAnalyses.length > 0 && !selectedRecordId) {
      setSelectedRecordId(gapAnalyses[0].id);
    }
  }, [gapAnalyses, selectedRecordId]);

  const activeBlueprint: RoleRequirementBlueprint = useMemo(() => {
    if (customBlueprints[selectedRole]) {
      return customBlueprints[selectedRole];
    }
    const found = ROLE_REQUIREMENTS.find((r) => r.role === selectedRole);
    return (
      found ?? {
        role: selectedRole,
        requiredSkills: ['DSA', 'SQL', 'System Design', 'Git', 'REST APIs', 'Unit Testing'],
        targetScores: { dsa: 75, aptitude: 72, technical: 78, interview: 75, resume: 80 },
      }
    );
  }, [customBlueprints, selectedRole]);

  const latestResumeSkills = resumeAnalyses[0]?.identifiedSkills ?? [];

  const gapReport = useMemo(
    () =>
      analyzeSkillGaps({
        studentSkills: profile?.skills ?? [],
        resumeSkills: latestResumeSkills,
        requirement: activeBlueprint,
        readiness,
      }),
    [profile?.skills, latestResumeSkills, activeBlueprint, readiness]
  );

  const activeRecord: GapAnalysisRecord | null =
    gapAnalyses.find((g) => g.id === selectedRecordId) ?? gapAnalyses[0] ?? null;

  const updateBlueprint = (updater: (bp: RoleRequirementBlueprint) => RoleRequirementBlueprint) => {
    setCustomBlueprints((prev) => ({
      ...prev,
      [selectedRole]: updater(activeBlueprint),
    }));
  };

  const handleAddRequiredSkill = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newSkillInput.trim();
    if (!cleaned) return;
    if (activeBlueprint.requiredSkills.some((s) => s.toLowerCase() === cleaned.toLowerCase())) {
      setNewSkillInput('');
      return;
    }
    updateBlueprint((bp) => ({
      ...bp,
      requiredSkills: [...bp.requiredSkills, cleaned].slice(0, 20),
    }));
    setNewSkillInput('');
  };

  const handleRemoveRequiredSkill = (skill: string) => {
    updateBlueprint((bp) => ({
      ...bp,
      requiredSkills: bp.requiredSkills.filter((s) => s !== skill),
    }));
  };

  const handleResetBlueprint = () => {
    setCustomBlueprints((prev) => {
      const next = { ...prev };
      delete next[selectedRole];
      return next;
    });
    notify('info', `Restored default ${selectedRole} benchmark requirements.`);
  };

  const handleAddSkillToProfile = async (skill: string) => {
    if (!profile) return;
    if (profile.skills.some((s) => s.toLowerCase() === skill.toLowerCase())) return;
    await saveProfile({ skills: [...profile.skills, skill] });
  };

  const handleGenerateAiDiagnosis = async () => {
    setGenerating(true);
    setStreamProgress({ stage: `Analyzing skill gaps for ${activeBlueprint.role}...`, progress: 10, previewText: '' });
    setAiError(null);
    try {
      const combinedSkills = Array.from(new Set([...(profile?.skills ?? []), ...latestResumeSkills]));
      const result = await predictSkillGapsApi(
        {
          targetRole: activeBlueprint.role,
          studentSkills: combinedSkills,
          requiredSkills: activeBlueprint.requiredSkills,
          missingSkills: gapReport.missingSkills,
          assessmentScores: readiness.categories.map((c) => ({ label: c.label, score: c.score })),
          prioritizedWeaknesses: gapReport.prioritizedWeaknesses.map((w) => ({
            area: w.area,
            priority: w.priority,
            reason: w.reason,
          })),
        },
        (update) => setStreamProgress(update)
      );

      const saved = await saveGapAnalysis({
        targetRole: activeBlueprint.role,
        skillMatchPercent: gapReport.skillMatchPercent,
        missingSkills: gapReport.missingSkills,
        summary: result.summary,
        recommendations: result.recommendations,
      });
      setSelectedRecordId(saved.id);
      notify('success', 'AI Placement Gap Diagnosis generated and saved.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to generate AI gap diagnosis.';
      setAiError(msg);
      notify('error', msg);
    } finally {
      setGenerating(false);
      setStreamProgress(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
            Diagnostic Intelligence
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            AI Placement Gap Predictor
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Compare your verified assessment scores and skills against configurable job-role requirements to prioritize high-impact preparation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Target job role for gap analysis"
            value={selectedRole}
            onChange={(e) => {
              roleManuallyChanged.current = true;
              setSelectedRole(e.target.value);
            }}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-800 dark:bg-[#0e1529] dark:text-slate-100"
          >
            {TARGET_ROLES.map((role) => (
              <option key={role} value={role}>
                {role}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleGenerateAiDiagnosis}
            disabled={generating}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-700 disabled:opacity-60"
          >
            {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {generating ? 'Diagnosing Gaps...' : 'Generate AI Gap Diagnosis'}
          </button>
        </div>
      </div>

      {/* Top Deterministic Summary Metrics */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0e1529]">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Role Skill Alignment</span>
            <Crosshair className="h-4 w-4 text-indigo-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-3xl font-semibold tabular-nums text-slate-900 dark:text-white">
              {gapReport.skillMatchPercent}%
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {gapReport.matchedSkills.length} of {gapReport.requiredSkills.length} skills matched
            </span>
          </div>
          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              className="h-full rounded-full bg-indigo-600 transition-all"
              style={{ width: `${gapReport.skillMatchPercent}%` }}
            />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0e1529]">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Missing Role Skills</span>
            <AlertTriangle className="h-4 w-4 text-amber-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-3xl font-semibold tabular-nums text-slate-900 dark:text-white">
              {gapReport.missingSkills.length}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              not detected in profile or resume
            </span>
          </div>
          <p className="mt-3 truncate text-xs text-slate-600 dark:text-slate-400">
            {gapReport.missingSkills.length > 0
              ? gapReport.missingSkills.slice(0, 4).join(', ')
              : 'All configured role skills covered'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0e1529]">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Assessment Weaknesses</span>
            <SlidersHorizontal className="h-4 w-4 text-violet-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-3xl font-semibold tabular-nums text-slate-900 dark:text-white">
              {gapReport.prioritizedWeaknesses.length}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              below {selectedRole} benchmark
            </span>
          </div>
          <p className="mt-3 text-xs text-slate-600 dark:text-slate-400">
            {gapReport.prioritizedWeaknesses.filter((w) => w.priority === 'Critical').length} critical ·{' '}
            {gapReport.prioritizedWeaknesses.filter((w) => w.priority === 'High').length} high priority
          </p>
        </div>
      </div>

      {/* Main Two-Column Grid: Configurable Role Requirements & Prioritized Weaknesses */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Configurable Role Requirements */}
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0e1529] lg:col-span-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Configurable Role Requirements
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Customize skills and benchmark scores required for {selectedRole}.
              </p>
            </div>
            <button
              type="button"
              onClick={handleResetBlueprint}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          </div>

          <form onSubmit={handleAddRequiredSkill} className="flex gap-2">
            <input
              type="text"
              value={newSkillInput}
              onChange={(e) => setNewSkillInput(e.target.value)}
              placeholder="Add required skill (e.g., GraphQL, Redis)"
              className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-100"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              <Plus className="h-4 w-4" />
              Add
            </button>
          </form>

          {/* Matched vs Missing Lists */}
          <div className="space-y-3">
            <div>
              <p className="mb-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                Matched Skills ({gapReport.matchedSkills.length})
              </p>
              {gapReport.matchedSkills.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No required skills matched yet. Update your Profile or analyze a resume.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {gapReport.matchedSkills.map((skill) => (
                    <span
                      key={skill}
                      className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      {skill}
                      <button
                        type="button"
                        onClick={() => handleRemoveRequiredSkill(skill)}
                        aria-label={`Remove ${skill} from requirements`}
                        className="ml-0.5 text-emerald-600 hover:text-emerald-900 dark:text-emerald-400"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div>
              <p className="mb-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
                Missing Skills ({gapReport.missingSkills.length})
              </p>
              {gapReport.missingSkills.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  All configured skills for {selectedRole} are present on your profile or resume.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {gapReport.missingSkills.map((skill) => (
                    <div
                      key={skill}
                      className="flex items-center justify-between rounded-lg border border-amber-200/80 bg-amber-50/50 px-3 py-1.5 text-xs dark:border-amber-900/40 dark:bg-amber-950/20"
                    >
                      <span className="font-medium text-amber-900 dark:text-amber-200">{skill}</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleAddSkillToProfile(skill)}
                          className="text-indigo-600 hover:underline dark:text-indigo-400"
                        >
                          I have this
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveRequiredSkill(skill)}
                          aria-label={`Remove ${skill}`}
                          className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Benchmark Target Scores Toggle */}
          <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowThresholds((v) => !v)}
              className="flex w-full items-center justify-between text-xs font-medium text-slate-700 hover:text-indigo-600 dark:text-slate-300 dark:hover:text-indigo-400"
            >
              <span>Role Benchmark Score Thresholds</span>
              <span>{showThresholds ? 'Hide' : 'Configure'}</span>
            </button>
            {showThresholds && (
              <div className="mt-3 space-y-2.5">
                {(['dsa', 'aptitude', 'technical', 'interview', 'resume'] as const).map((key) => (
                  <div key={key} className="flex items-center justify-between gap-3 text-xs">
                    <span className="w-24 capitalize text-slate-600 dark:text-slate-400">{key}</span>
                    <input
                      type="range"
                      min={50}
                      max={95}
                      step={1}
                      value={activeBlueprint.targetScores[key]}
                      onChange={(e) =>
                        updateBlueprint((bp) => ({
                          ...bp,
                          targetScores: {
                            ...bp.targetScores,
                            [key]: Number(e.target.value),
                          },
                        }))
                      }
                      className="flex-1 accent-indigo-600"
                    />
                    <span className="w-10 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {activeBlueprint.targetScores[key]}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Right: Prioritized Weaknesses from Actual Assessments */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0e1529] lg:col-span-7">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Prioritized Assessment Weaknesses
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Computed directly from your actual DSA, Aptitude, Technical, Interview, and Resume results.
              </p>
            </div>
          </div>

          {gapReport.prioritizedWeaknesses.length === 0 ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-6 text-center dark:border-emerald-900/50 dark:bg-emerald-950/20">
              <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-600 dark:text-emerald-400" />
              <p className="mt-2 text-sm font-medium text-emerald-900 dark:text-emerald-200">
                All 5 assessment pillars meet or exceed {selectedRole} benchmarks!
              </p>
              <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-400">
                Raise benchmark thresholds or run an AI Gap Diagnosis to push into top-tier product readiness.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {gapReport.prioritizedWeaknesses.map((w) => {
                const badgeClass =
                  w.priority === 'Critical'
                    ? 'text-rose-700 bg-rose-50 border-rose-200 dark:text-rose-300 dark:bg-rose-950/40 dark:border-rose-900/60'
                    : w.priority === 'High'
                      ? 'text-amber-700 bg-amber-50 border-amber-200 dark:text-amber-300 dark:bg-amber-950/40 dark:border-amber-900/60'
                      : 'text-indigo-700 bg-indigo-50 border-indigo-200 dark:text-indigo-300 dark:bg-indigo-950/40 dark:border-indigo-900/60';
                return (
                  <div key={w.id} className="py-4 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className={`rounded border px-2 py-0.5 text-[11px] font-semibold uppercase ${badgeClass}`}>
                          {w.priority}
                        </span>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                          {w.area}
                        </h3>
                      </div>
                      <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
                        <span className="text-slate-600 dark:text-slate-400">
                          Current:{' '}
                          <strong className="text-slate-900 dark:text-white">
                            {w.currentScore === null ? 'Incomplete' : `${w.currentScore}/100`}
                          </strong>
                        </span>
                        <span className="text-slate-400">→</span>
                        <span className="text-indigo-600 dark:text-indigo-400">
                          Target: {w.targetScore}/100
                        </span>
                      </div>
                    </div>
                    <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">{w.reason}</p>
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-900/60">
                      <span className="text-xs text-slate-700 dark:text-slate-300">
                        {w.recommendedAction}
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveNav(w.targetNav)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700 dark:text-indigo-400"
                      >
                        Practice now
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* AI Gap Diagnosis Output + Saved History */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#0e1529]">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Gemini AI Gap Explanation & Activity Plan
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Explains why each missing skill matters in placement interviews and recommends concrete training activities.
            </p>
          </div>

          {gapAnalyses.length > 1 && (
            <select
              aria-label="Previous gap analysis history"
              value={activeRecord?.id ?? ''}
              onChange={(e) => setSelectedRecordId(e.target.value)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            >
              {gapAnalyses.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.targetRole} ({item.skillMatchPercent}% match · {new Date(item.createdAtIso).toLocaleDateString()})
                </option>
              ))}
            </select>
          )}
        </div>

        {aiError && (
          <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
            {aiError}
          </div>
        )}

        {generating && streamProgress && (
          <div className="mt-4 rounded-lg border border-indigo-200/70 dark:border-indigo-900/60 bg-indigo-50/50 dark:bg-indigo-950/20 p-4 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-2 font-medium text-indigo-700 dark:text-indigo-300">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {streamProgress.stage}
              </span>
              <span className="font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
                {streamProgress.progress}%
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-indigo-100 dark:bg-indigo-950">
              <div
                className="h-full rounded-full bg-indigo-600 transition-all duration-300"
                style={{ width: `${streamProgress.progress}%` }}
              />
            </div>
            {streamProgress.previewText && (
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {streamProgress.previewText}
              </p>
            )}
          </div>
        )}

        {!activeRecord ? (
          <div className="mt-5 rounded-lg border border-dashed border-slate-300 p-8 text-center dark:border-slate-700">
            <Sparkles className="mx-auto h-7 w-7 text-indigo-500" />
            <p className="mt-2 text-sm font-medium text-slate-900 dark:text-white">
              No AI Gap Diagnosis saved yet
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Click "Generate AI Gap Diagnosis" above to analyze your skills and assessment results with Gemini.
            </p>
          </div>
        ) : (
          <div className="mt-5 space-y-5">
            <div className="rounded-lg border border-indigo-200/70 bg-indigo-50/50 p-4 dark:border-indigo-900/50 dark:bg-indigo-950/20">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-indigo-700 dark:text-indigo-300">
                <span className="font-semibold">
                  Diagnosis for {activeRecord.targetRole}
                </span>
                <span className="font-mono tabular-nums">
                  {new Date(activeRecord.createdAtIso).toLocaleDateString()} · Skill Match {activeRecord.skillMatchPercent}%
                </span>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-slate-800 dark:text-slate-200">
                {activeRecord.summary}
              </p>
            </div>

            {activeRecord.recommendations.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No specific missing-skill activities were returned for this snapshot. Run a fresh diagnosis if your target role has changed.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {activeRecord.recommendations.map((rec, idx) => (
                  <div
                    key={`${rec.skill}-${idx}`}
                    className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-900/40"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                          {rec.skill}
                        </h3>
                        <span className="inline-flex items-center gap-1 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                          <Clock className="h-3.5 w-3.5" />
                          ~{rec.estimatedHours}h · {rec.priority}
                        </span>
                      </div>
                      <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                        <strong className="text-slate-800 dark:text-slate-200">Why it matters: </strong>
                        {rec.whyItMatters}
                      </p>
                    </div>
                    <div className="mt-3 border-t border-slate-200 pt-2.5 text-xs text-slate-700 dark:border-slate-800 dark:text-slate-300">
                      <strong className="text-indigo-600 dark:text-indigo-400">Recommended Activity: </strong>
                      {rec.activity}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
