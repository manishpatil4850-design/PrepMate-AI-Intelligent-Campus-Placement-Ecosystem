import React, { useEffect, useState } from 'react';
import {
  CheckSquare,
  Compass,
  Loader2,
  RefreshCw,
  Sparkles,
  Square,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { generateCareerRoadmapApi, type StreamProgressUpdate } from '../lib/api';
import { calculateRoadmapProgress } from '../utils/scoring';
import { ConfirmDialog } from './Toast';

const CAREER_PATHS = [
  'Full Stack Developer',
  'AI/ML Engineer',
  'Data Scientist',
  'Software Developer',
  'Frontend Developer',
  'Backend Developer',
  'Cloud Engineer',
];

export function CareerRoadmapView() {
  const { profile, dataLoading, roadmap, saveCareerRoadmap, toggleRoadmapTask, notify } = useApp();

  const [showBuilder, setShowBuilder] = useState(!roadmap);
  const [targetCareer, setTargetCareer] = useState(
    roadmap?.targetCareer || profile?.targetRole || 'Full Stack Developer'
  );
  const [experienceLevel, setExperienceLevel] = useState<'Beginner' | 'Intermediate' | 'Advanced'>(
    roadmap?.experienceLevel || profile?.experienceLevel || 'Intermediate'
  );
  const [hoursPerDay, setHoursPerDay] = useState(
    roadmap?.hoursPerDay || profile?.dailyStudyHours || 2.5
  );
  const [skillsInput, setSkillsInput] = useState(
    (roadmap?.currentSkills || profile?.skills || []).join(', ')
  );
  const [interests, setInterests] = useState(roadmap?.interests || '');
  const [generating, setGenerating] = useState(false);
  const [streamProgress, setStreamProgress] = useState<StreamProgressUpdate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRegenOpen, setConfirmRegenOpen] = useState(false);

  useEffect(() => {
    if (roadmap) {
      setShowBuilder(false);
    }
  }, [roadmap?.id]);

  useEffect(() => {
    if (roadmap || !profile) return;
    setTargetCareer(profile.targetRole || 'Full Stack Developer');
    setExperienceLevel(profile.experienceLevel || 'Intermediate');
    setHoursPerDay(profile.dailyStudyHours || 2.5);
    if (profile.skills.length > 0) {
      setSkillsInput(profile.skills.join(', '));
    }
  }, [profile, roadmap]);

  async function executeGenerate() {
    setError(null);
    setGenerating(true);
    setStreamProgress({ stage: `Designing 6-phase ${targetCareer} roadmap...`, progress: 10, previewText: '' });
    try {
      const currentSkills = skillsInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const generated = await generateCareerRoadmapApi(
        {
          targetCareer,
          currentSkills,
          experienceLevel,
          hoursPerDay,
          interests,
        },
        (update) => setStreamProgress(update)
      );

      await saveCareerRoadmap({
        targetCareer,
        experienceLevel,
        hoursPerDay,
        currentSkills,
        interests,
        summary: generated.summary,
        phases: generated.phases,
        completedTaskIds: [],
        totalTasks: generated.totalTasks,
      });

      setShowBuilder(false);
      notify('success', `Generated personalized ${targetCareer} roadmap.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to generate career roadmap.';
      setError(msg);
      notify('error', msg);
    } finally {
      setGenerating(false);
      setStreamProgress(null);
    }
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (roadmap) {
      setConfirmRegenOpen(true);
    } else {
      void executeGenerate();
    }
  }

  const progressPct = roadmap
    ? calculateRoadmapProgress(roadmap.completedTaskIds, roadmap.totalTasks)
    : 0;

  return (
    <div className="space-y-8">
      <header className="pb-6 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Personalized Career Roadmap
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Six-phase AI learning roadmap calibrated to your target role, skills, and daily study schedule.
          </p>
        </div>

        {roadmap && (
          <button
            type="button"
            onClick={() => setShowBuilder((prev) => !prev)}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap self-start sm:self-auto"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {showBuilder ? 'Hide Generator' : 'Regenerate Roadmap'}
          </button>
        )}
      </header>

      {/* Loading state while Firestore hydrates */}
      {dataLoading && !roadmap && (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] py-12 text-xs text-slate-500 dark:text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin text-indigo-500" />
          <span>Loading your saved career roadmap...</span>
        </div>
      )}

      {/* Builder / Regeneration Form */}
      {showBuilder && !(dataLoading && !roadmap) && (
        <form
          onSubmit={handleFormSubmit}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-5"
        >
          <div className="flex items-center gap-2">
            <Compass className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              {roadmap ? 'Regenerate Your Career Roadmap' : 'Build Your Personalized Roadmap'}
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label
                htmlFor="roadmap-career"
                className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Target Career Path
              </label>
              <select
                id="roadmap-career"
                value={targetCareer}
                onChange={(e) => setTargetCareer(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100"
              >
                {CAREER_PATHS.map((path) => (
                  <option key={path} value={path}>
                    {path}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="roadmap-level"
                className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Current Experience Level
              </label>
              <select
                id="roadmap-level"
                value={experienceLevel}
                onChange={(e) =>
                  setExperienceLevel(e.target.value as 'Beginner' | 'Intermediate' | 'Advanced')
                }
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100"
              >
                <option value="Beginner">Beginner</option>
                <option value="Intermediate">Intermediate</option>
                <option value="Advanced">Advanced</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="roadmap-hours"
                className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Available Study Hours / Day
              </label>
              <input
                id="roadmap-hours"
                type="number"
                min={0.5}
                max={12}
                step={0.5}
                value={hoursPerDay}
                onChange={(e) => setHoursPerDay(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3.5 py-2.5 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="roadmap-skills"
                className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Current Skills (comma-separated)
              </label>
              <input
                id="roadmap-skills"
                type="text"
                value={skillsInput}
                onChange={(e) => setSkillsInput(e.target.value)}
                placeholder="e.g., HTML, CSS, JavaScript, Python, SQL"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
              />
            </div>

            <div>
              <label
                htmlFor="roadmap-interests"
                className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Career Interests & Goals
              </label>
              <input
                id="roadmap-interests"
                type="text"
                value={interests}
                onChange={(e) => setInterests(e.target.value)}
                placeholder="e.g., Product startups, distributed systems, SaaS tooling"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
              />
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-700 dark:text-rose-300"
            >
              {error}
            </div>
          )}

          {generating && streamProgress && (
            <div className="rounded-lg border border-indigo-200/70 dark:border-indigo-900/60 bg-indigo-50/50 dark:bg-indigo-950/20 p-4 space-y-2">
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

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={generating}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 transition-colors disabled:opacity-60"
            >
              {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {generating ? 'Generating Roadmap with Gemini...' : 'Generate AI Career Roadmap'}
            </button>
          </div>
        </form>
      )}

      {/* Active Roadmap Display */}
      {roadmap && (
        <div className="space-y-6">
          {/* Summary & Progress Header */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <p className="text-xs text-indigo-600 dark:text-indigo-400 font-medium">
                  {roadmap.experienceLevel} · {roadmap.hoursPerDay} hrs/day study cadence
                </p>
                <h2 className="mt-1 text-xl font-bold text-slate-900 dark:text-white">
                  {roadmap.targetCareer} Placement Roadmap
                </h2>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 max-w-3xl leading-relaxed">
                  {roadmap.summary}
                </p>
              </div>
              <div className="shrink-0 md:text-right">
                <p className="text-xs text-slate-500 dark:text-slate-400">Overall Completion</p>
                <p
                  data-testid="roadmap-progress-pct"
                  className="text-3xl font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400"
                >
                  {progressPct}%
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {roadmap.completedTaskIds.length} / {roadmap.totalTasks} tasks done
                </p>
              </div>
            </div>

            <div className="mt-4 h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-indigo-600 transition-all duration-200"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </section>

          {/* 6 Phases Grid */}
          {roadmap.phases.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F172A] p-8 text-center">
              <p className="text-sm font-medium text-slate-900 dark:text-white">
                No roadmap phases found
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Use &ldquo;Regenerate Roadmap&rdquo; above to build a complete phased study plan.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {roadmap.phases.map((phase, idx) => {
                const phaseDone = phase.tasks.filter((t) =>
                  roadmap.completedTaskIds.includes(t.id)
                ).length;
              return (
                <article
                  key={phase.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-200 dark:border-slate-800">
                    <div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        0{idx + 1}. {phase.durationWeeks}
                      </p>
                      <h3 className="text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                        {phase.title}
                      </h3>
                    </div>
                    <span className="text-xs font-mono tabular-nums text-indigo-600 dark:text-indigo-400 font-medium whitespace-nowrap">
                      {phaseDone}/{phase.tasks.length} tasks completed
                    </span>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    <div className="lg:col-span-5 space-y-3">
                      <div>
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">
                          Weekly Target
                        </p>
                        <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                          {phase.weeklyTarget}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">
                          Core Topics
                        </p>
                        <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                          {phase.topics.join(' · ')}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">
                          Recommended Project
                        </p>
                        <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                          {phase.recommendedProject}
                        </p>
                      </div>
                    </div>

                    <div className="lg:col-span-7">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white mb-2.5">
                        Practice Checklist
                      </p>
                      <ul className="space-y-2">
                        {phase.tasks.map((task) => {
                          const checked = roadmap.completedTaskIds.includes(task.id);
                          return (
                            <li key={task.id}>
                              <button
                                type="button"
                                onClick={() => void toggleRoadmapTask(task.id)}
                                className="w-full text-left flex items-start gap-3 rounded-lg px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
                              >
                                {checked ? (
                                  <CheckSquare className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
                                ) : (
                                  <Square className="h-4 w-4 text-slate-400 shrink-0 mt-0.5" />
                                )}
                                <span
                                  className={`flex-1 leading-relaxed ${
                                    checked
                                      ? 'line-through text-slate-400 dark:text-slate-500'
                                      : 'text-slate-800 dark:text-slate-200'
                                  }`}
                                >
                                  {task.title}
                                </span>
                                <span className="text-[11px] text-slate-400 shrink-0">
                                  {task.type}
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  </div>
                </article>
              );
            })}
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirmRegenOpen}
        title="Regenerate Career Roadmap?"
        description="Generating a fresh roadmap will replace your existing phases and reset task completion checkboxes. Continue?"
        confirmLabel="Yes, Regenerate"
        onCancel={() => setConfirmRegenOpen(false)}
        onConfirm={() => {
          setConfirmRegenOpen(false);
          void executeGenerate();
        }}
      />
    </div>
  );
}
