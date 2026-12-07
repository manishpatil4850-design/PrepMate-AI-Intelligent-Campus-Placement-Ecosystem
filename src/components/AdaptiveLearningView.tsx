import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Brain,
  CheckCircle2,
  Flame,
  Loader2,
  Play,
  RefreshCw,
  Save,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useApp } from '../context/AppContext';
import { ADAPTIVE_DOMAINS, TARGET_ROLES } from '../data/curatedData';
import { fetchNextAdaptiveQuestionApi } from '../lib/api';
import {
  computeNextAdaptiveDifficulty,
  extractRepeatedlyMisunderstoodTopics,
} from '../utils/improvement';
import type {
  AdaptiveAttemptEntry,
  AdaptiveDifficulty,
  AdaptiveQuestionItem,
} from '../types';

export function AdaptiveLearningView() {
  const { profile, dataLoading, adaptiveSessions, saveAdaptiveSession, notify, theme } = useApp();

  const [domain, setDomain] = useState<string>(ADAPTIVE_DOMAINS[0]);
  const [targetRole, setTargetRole] = useState<string>(profile?.targetRole || TARGET_ROLES[0]);
  const roleManuallyChanged = useRef(false);
  const [startingDifficulty, setStartingDifficulty] = useState<AdaptiveDifficulty>('Medium');
  const [focusWeakTopics, setFocusWeakTopics] = useState<boolean>(true);
  const [activeOverrideTopic, setActiveOverrideTopic] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!roleManuallyChanged.current && profile?.targetRole) {
      setTargetRole(profile.targetRole);
    }
  }, [profile?.targetRole]);

  const [sessionActive, setSessionActive] = useState(false);
  const [currentDifficulty, setCurrentDifficulty] = useState<AdaptiveDifficulty>('Medium');
  const [difficultyReason, setDifficultyReason] = useState('Starting baseline difficulty.');
  const [currentQuestion, setCurrentQuestion] = useState<AdaptiveQuestionItem | null>(null);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [attempts, setAttempts] = useState<AdaptiveAttemptEntry[]>([]);

  const [loadingQuestion, setLoadingQuestion] = useState(false);
  const [savingSession, setSavingSession] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);

  const misunderstoodTopics = useMemo(
    () => extractRepeatedlyMisunderstoodTopics(adaptiveSessions, attempts),
    [adaptiveSessions, attempts]
  );

  const chartData = useMemo(() => {
    const chronological = [...adaptiveSessions].sort((a, b) =>
      a.createdAtIso.localeCompare(b.createdAtIso)
    );
    return chronological.map((s, idx) => ({
      name: `S${idx + 1}`,
      date: new Date(s.createdAtIso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
      accuracy: s.accuracyPercent,
      domain: s.domain,
      tier: s.endingDifficulty,
    }));
  }, [adaptiveSessions]);

  const totalAccuracy = useMemo(() => {
    if (adaptiveSessions.length === 0) return null;
    const sum = adaptiveSessions.reduce((acc, s) => acc + s.accuracyPercent, 0);
    return Math.round(sum / adaptiveSessions.length);
  }, [adaptiveSessions]);

  const loadQuestion = async (
    nextDiff: AdaptiveDifficulty,
    priorAttempts: AdaptiveAttemptEntry[],
    overrideTopic?: string
  ) => {
    setLoadingQuestion(true);
    setApiError(null);
    setSelectedIndex(null);
    setSubmitted(false);
    setCurrentQuestion(null);
    try {
      const weakTopicList = overrideTopic
        ? [overrideTopic]
        : focusWeakTopics
          ? misunderstoodTopics.slice(0, 5).map((t) => t.topic)
          : [];
      const q = await fetchNextAdaptiveQuestionApi({
        domain,
        targetRole,
        difficulty: nextDiff,
        recentTopics: Array.from(new Set(priorAttempts.map((a) => a.topic))).slice(-8),
        misunderstoodTopics: weakTopicList,
        previousQuestions: priorAttempts.slice(-8).map((a) => a.question.slice(0, 110)),
      });
      if (!q || !Array.isArray(q.options) || q.options.length < 2) {
        throw new Error('Adaptive engine returned an incomplete question. Please retry.');
      }
      setCurrentQuestion(q);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load adaptive question.';
      setApiError(msg);
      notify('error', msg);
    } finally {
      setLoadingQuestion(false);
    }
  };

  const handleStartSession = async (overrideTopic?: string) => {
    setActiveOverrideTopic(overrideTopic);
    setSessionActive(true);
    setAttempts([]);
    setCurrentDifficulty(startingDifficulty);
    setDifficultyReason(
      overrideTopic
        ? `Targeted remediation drill focused on "${overrideTopic}".`
        : `Starting adaptive drill at ${startingDifficulty} difficulty.`
    );
    await loadQuestion(startingDifficulty, [], overrideTopic);
  };

  const handleSubmitAnswer = () => {
    if (!currentQuestion || selectedIndex === null || submitted) return;
    const isCorrect = selectedIndex === currentQuestion.correctIndex;
    const entry: AdaptiveAttemptEntry = {
      question: currentQuestion.question,
      topic: currentQuestion.topic,
      difficulty: currentQuestion.difficulty,
      selectedIndex,
      correctIndex: currentQuestion.correctIndex,
      isCorrect,
      explanation: currentQuestion.explanation,
      remediationTip: currentQuestion.remediationTip,
      recommendedPractice: currentQuestion.recommendedPractice,
    };
    const nextAttempts = [...attempts, entry];
    setAttempts(nextAttempts);
    setSubmitted(true);

    const transition = computeNextAdaptiveDifficulty(currentDifficulty, nextAttempts);
    setCurrentDifficulty(transition.nextDifficulty);
    setDifficultyReason(transition.reason);
  };

  const handleNextQuestion = async () => {
    await loadQuestion(currentDifficulty, attempts, activeOverrideTopic);
  };

  const handleFinishAndSave = async () => {
    if (attempts.length === 0) {
      setSessionActive(false);
      setCurrentQuestion(null);
      return;
    }
    setSavingSession(true);
    try {
      const correctCount = attempts.filter((a) => a.isCorrect).length;
      const accuracyPercent = Math.round((correctCount / attempts.length) * 100);
      const misunderstood = Array.from(
        new Set(attempts.filter((a) => !a.isCorrect).map((a) => a.topic))
      );
      const mastered = Array.from(
        new Set(
          attempts
            .filter((a) => a.isCorrect && !misunderstood.includes(a.topic))
            .map((a) => a.topic)
        )
      );

      await saveAdaptiveSession({
        domain,
        targetRole,
        questionsAnswered: attempts.length,
        correctCount,
        accuracyPercent,
        startingDifficulty,
        endingDifficulty: currentDifficulty,
        misunderstoodTopics: misunderstood,
        masteredTopics: mastered,
      });

      notify(
        'success',
        `Saved adaptive session (${correctCount}/${attempts.length} correct · ${accuracyPercent}%).`
      );
      setSessionActive(false);
      setCurrentQuestion(null);
      setAttempts([]);
      setSubmitted(false);
      setSelectedIndex(null);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save session.');
    } finally {
      setSavingSession(false);
    }
  };

  const latestAttempt = submitted && attempts.length > 0 ? attempts[attempts.length - 1] : null;
  const sessionCorrectCount = attempts.filter((a) => a.isCorrect).length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
            Dynamic Mastery Engine
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            AI Adaptive Learning
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Gemini calibrates question difficulty in real time based on your answers, explains mistakes, and reinforces repeatedly missed topics.
          </p>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0e1529]">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Adaptive Accuracy Trend</span>
            <TrendingUp className="h-4 w-4 text-indigo-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-3xl font-semibold tabular-nums text-slate-900 dark:text-white">
              {totalAccuracy === null ? '—' : `${totalAccuracy}%`}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              across {adaptiveSessions.length} saved session{adaptiveSessions.length === 1 ? '' : 's'}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0e1529]">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Active Difficulty Tier</span>
            <Flame className="h-4 w-4 text-violet-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-slate-900 dark:text-white">
              {sessionActive ? currentDifficulty : startingDifficulty}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {sessionActive ? `${sessionCorrectCount}/${attempts.length} correct in drill` : 'ready to calibrate'}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0e1529]">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Misunderstood Topics Flagged</span>
            <AlertCircle className="h-4 w-4 text-amber-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-3xl font-semibold tabular-nums text-slate-900 dark:text-white">
              {misunderstoodTopics.length}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              tracked for spaced reinforcement
            </span>
          </div>
        </div>
      </div>

      {/* Main Split: Interactive Adaptive Runner + Repeatedly Misunderstood Topics */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Adaptive Practice Engine */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#0e1529] lg:col-span-8">
          {!sessionActive ? (
            <div className="space-y-5">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  Configure Adaptive Practice Session
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Two consecutive correct answers step difficulty up; consecutive misses step down with targeted explanations.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Practice Domain
                  </label>
                  <select
                    value={domain}
                    onChange={(e) => setDomain(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    {ADAPTIVE_DOMAINS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Target Role Context
                  </label>
                  <select
                    value={targetRole}
                    onChange={(e) => {
                      roleManuallyChanged.current = true;
                      setTargetRole(e.target.value);
                    }}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    {TARGET_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Starting Difficulty
                  </label>
                  <select
                    value={startingDifficulty}
                    onChange={(e) => setStartingDifficulty(e.target.value as AdaptiveDifficulty)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    <option value="Easy">Easy (Foundations)</option>
                    <option value="Medium">Medium (Campus Standard)</option>
                    <option value="Hard">Hard (Product Tier)</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={focusWeakTopics}
                  onChange={(e) => setFocusWeakTopics(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 accent-indigo-600"
                />
                <span>Prioritize repeatedly misunderstood topics from past adaptive sessions</span>
              </label>

              {apiError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
                  {apiError}
                </div>
              )}

              <button
                type="button"
                onClick={() => handleStartSession()}
                disabled={loadingQuestion}
                className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-700 disabled:opacity-60"
              >
                {loadingQuestion ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                Start Adaptive Drill
              </button>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Active Session Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-4 dark:border-slate-800">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-300">
                      {currentQuestion?.difficulty ?? currentDifficulty}
                    </span>
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                      {domain} · Q{attempts.length + (submitted ? 0 : 1)}
                    </span>
                    {activeOverrideTopic && (
                      <span className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
                        Remediation: {activeOverrideTopic}
                      </span>
                    )}
                    {currentQuestion?.topic && (
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        · Topic: <strong className="text-slate-800 dark:text-slate-200">{currentQuestion.topic}</strong>
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{difficultyReason}</p>
                  {attempts.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      <span>Path:</span>
                      {attempts.map((a, idx) => (
                        <span
                          key={idx}
                          className={`rounded px-1.5 py-0.5 ${
                            a.isCorrect
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                              : 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
                          }`}
                        >
                          {a.difficulty[0]} {a.isCorrect ? '✓' : '✗'}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleFinishAndSave}
                  disabled={savingSession}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  {savingSession ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  {attempts.length > 0 ? `Finish & Save (${attempts.length})` : 'Exit Drill'}
                </button>
              </div>

              {apiError && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300"
                >
                  {apiError}
                  <button
                    type="button"
                    onClick={() => loadQuestion(currentDifficulty, attempts, activeOverrideTopic)}
                    className="ml-3 font-medium underline"
                  >
                    Retry
                  </button>
                </div>
              )}

              {loadingQuestion ? (
                <div className="flex flex-col items-center justify-center py-14 text-slate-500 dark:text-slate-400">
                  <Loader2 className="h-7 w-7 animate-spin text-indigo-500" />
                  <p className="mt-3 text-sm">
                    Generating calibrated {currentDifficulty} question with Gemini...
                  </p>
                </div>
              ) : currentQuestion ? (
                <div className="space-y-4">
                  <p className="text-base font-medium leading-relaxed text-slate-900 dark:text-white">
                    {currentQuestion.question}
                  </p>

                  <div className="space-y-2.5">
                    {currentQuestion.options.map((opt, idx) => {
                      const isSelected = selectedIndex === idx;
                      const isCorrectOpt = idx === currentQuestion.correctIndex;
                      let optionStyle =
                        'border-slate-200 bg-white hover:border-indigo-400 dark:border-slate-800 dark:bg-slate-900/50 dark:hover:border-indigo-500';
                      if (submitted) {
                        if (isCorrectOpt) {
                          optionStyle =
                            'border-emerald-500 bg-emerald-50/70 dark:border-emerald-600 dark:bg-emerald-950/30';
                        } else if (isSelected && !isCorrectOpt) {
                          optionStyle =
                            'border-rose-500 bg-rose-50/70 dark:border-rose-600 dark:bg-rose-950/30';
                        }
                      } else if (isSelected) {
                        optionStyle =
                          'border-indigo-600 bg-indigo-50/60 dark:border-indigo-500 dark:bg-indigo-950/40';
                      }

                      return (
                        <button
                          key={idx}
                          type="button"
                          disabled={submitted}
                          onClick={() => setSelectedIndex(idx)}
                          className={`flex w-full items-start gap-3 rounded-lg border px-4 py-3 text-left text-sm transition ${optionStyle}`}
                        >
                          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border border-slate-300 font-mono text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300">
                            {String.fromCharCode(65 + idx)}
                          </span>
                          <span className="flex-1 text-slate-800 dark:text-slate-100">{opt}</span>
                          {submitted && isCorrectOpt && (
                            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                          )}
                          {submitted && isSelected && !isCorrectOpt && (
                            <XCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {!submitted ? (
                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={handleSubmitAnswer}
                        disabled={selectedIndex === null}
                        className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                      >
                        Submit Answer
                      </button>
                    </div>
                  ) : latestAttempt ? (
                    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900/60">
                      <div className="flex items-center gap-2">
                        {latestAttempt.isCorrect ? (
                          <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <XCircle className="h-5 w-5 text-rose-600 dark:text-rose-400" />
                        )}
                        <span className="text-sm font-semibold text-slate-900 dark:text-white">
                          {latestAttempt.isCorrect ? 'Correct! Great reasoning.' : 'Incorrect — Review Explanation'}
                        </span>
                      </div>

                      <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                        {latestAttempt.explanation}
                      </p>

                      {!latestAttempt.isCorrect ? (
                        <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
                          <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-xs dark:border-amber-900/50 dark:bg-amber-950/20">
                            <p className="font-semibold text-amber-900 dark:text-amber-300">
                              Remediation Tip
                            </p>
                            <p className="mt-1 text-amber-800 dark:text-amber-200/90">
                              {latestAttempt.remediationTip}
                            </p>
                          </div>
                          <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-3 text-xs dark:border-indigo-900/50 dark:bg-indigo-950/20">
                            <p className="font-semibold text-indigo-900 dark:text-indigo-300">
                              Recommended Additional Practice
                            </p>
                            <p className="mt-1 text-indigo-800 dark:text-indigo-200/90">
                              {latestAttempt.recommendedPractice}
                            </p>
                          </div>
                        </div>
                      ) : (
                        latestAttempt.recommendedPractice && (
                          <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 text-xs dark:border-emerald-900/50 dark:bg-emerald-950/20">
                            <p className="font-semibold text-emerald-900 dark:text-emerald-300">
                              Next Stretch Practice
                            </p>
                            <p className="mt-1 text-emerald-800 dark:text-emerald-200/90">
                              {latestAttempt.recommendedPractice}
                            </p>
                          </div>
                        )
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          Next difficulty: <strong className="text-slate-900 dark:text-white">{currentDifficulty}</strong>
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={handleNextQuestion}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-700"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            Next Adaptive Question
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 py-10 px-4 text-center dark:border-slate-700">
                  <AlertCircle className="h-6 w-6 text-amber-500" />
                  <p className="mt-2 text-sm font-medium text-slate-900 dark:text-white">
                    Question could not be loaded
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Retry fetching a calibrated question or return to session setup.
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => loadQuestion(currentDifficulty, attempts, activeOverrideTopic)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-700"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Retry Question
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSessionActive(false);
                        setApiError(null);
                      }}
                      className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      Back to Setup
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Right: Repeatedly Misunderstood Topics */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0e1529] lg:col-span-4">
          <div className="flex items-center gap-2">
            <Brain className="h-4 w-4 text-indigo-500" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Repeatedly Misunderstood Topics
            </h2>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Topics missed across adaptive practice sessions are automatically prioritized for remediation.
          </p>

          {dataLoading && adaptiveSessions.length === 0 ? (
            <div className="mt-5 flex items-center justify-center gap-2 py-8 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-indigo-500" />
              <span>Loading practice insights...</span>
            </div>
          ) : misunderstoodTopics.length === 0 ? (
            <div className="mt-5 rounded-lg border border-dashed border-slate-300 p-5 text-center dark:border-slate-700">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No misunderstood topics flagged yet. Complete an adaptive drill to track recurring weak concepts.
              </p>
            </div>
          ) : (
            <div className="mt-4 space-y-2.5">
              {misunderstoodTopics.slice(0, 6).map((item) => (
                <div
                  key={item.topic}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2.5 dark:border-slate-800 dark:bg-slate-900/50"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {item.topic}
                    </p>
                    <p className="font-mono text-[11px] tabular-nums text-amber-700 dark:text-amber-400">
                      Missed {item.missCount}x
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleStartSession(item.topic)}
                    disabled={loadingQuestion}
                    className="shrink-0 rounded-md border border-indigo-200 bg-white px-2.5 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-50 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-300 dark:hover:bg-indigo-950"
                  >
                    Drill
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Improvement Over Time Chart + History */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0e1529] lg:col-span-7">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Adaptive Accuracy Improvement Over Time
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Tracks mastery trajectory across saved adaptive practice sessions.
          </p>

          {chartData.length === 0 ? (
            <div className="flex h-52 items-center justify-center text-xs text-slate-500 dark:text-slate-400">
              Save your first adaptive drill session to visualize improvement over time.
            </div>
          ) : (
            <div className="mt-4 h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 10, right: 16, left: -16, bottom: 0 }}>
                  <defs>
                    <linearGradient id="adaptiveAccGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#6366f1" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#6366f1" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke={theme === 'dark' ? '#1e293b' : '#e2e8f0'}
                  />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 11, fill: theme === 'dark' ? '#94a3b8' : '#64748b' }}
                  />
                  <YAxis
                    domain={[0, 100]}
                    tick={{ fontSize: 11, fill: theme === 'dark' ? '#94a3b8' : '#64748b' }}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: theme === 'dark' ? '#0f172a' : '#ffffff',
                      borderColor: theme === 'dark' ? '#1e293b' : '#e2e8f0',
                      borderRadius: '0.5rem',
                      fontSize: '12px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="accuracy"
                    name="Accuracy %"
                    stroke="#6366f1"
                    strokeWidth={2}
                    fill="url(#adaptiveAccGrad)"
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0e1529] lg:col-span-5">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Saved Session History
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Difficulty progression and topic outcomes stored in Firestore.
          </p>

          {dataLoading && adaptiveSessions.length === 0 ? (
            <div className="mt-6 flex items-center justify-center gap-2 py-6 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-indigo-500" />
              <span>Loading saved sessions...</span>
            </div>
          ) : adaptiveSessions.length === 0 ? (
            <p className="mt-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No completed adaptive sessions yet.
            </p>
          ) : (
            <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-800">
              {adaptiveSessions.slice(0, 5).map((s) => (
                <div key={s.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {s.domain}
                    </span>
                    <span className="font-mono text-sm font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
                      {s.accuracyPercent}%
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span>
                      {s.correctCount}/{s.questionsAnswered} correct · {s.startingDifficulty} → {s.endingDifficulty}
                    </span>
                    <span className="font-mono tabular-nums">
                      {new Date(s.createdAtIso).toLocaleDateString()}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
