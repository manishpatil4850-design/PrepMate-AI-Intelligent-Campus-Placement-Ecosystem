import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Loader2,
  Play,
  Sparkles,
  XCircle,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useApp } from '../context/AppContext';
import { APTITUDE_QUESTIONS } from '../data/curatedData';
import { gradeAptitudeAttempt } from '../utils/scoring';
import {
  requestAptitudeExplainApi,
  type AptitudeExplainApiResult,
} from '../lib/api';
import type { AptitudeCategory, AptitudeQuestion } from '../types';

const CATEGORIES: AptitudeCategory[] = [
  'Quantitative Aptitude',
  'Logical Reasoning',
  'Verbal Ability',
];

const TEST_DURATION_SECONDS = 480; // 8 minutes for 8 questions

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function AptitudeView() {
  const { aptitudeResults, saveAptitudeResult, notify, theme } = useApp();

  const [selectedCategory, setSelectedCategory] = useState<AptitudeCategory>('Quantitative Aptitude');
  const [stage, setStage] = useState<'overview' | 'running' | 'review'>('overview');
  const [activeQuestions, setActiveQuestions] = useState<AptitudeQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [remainingSeconds, setRemainingSeconds] = useState(TEST_DURATION_SECONDS);
  const [lastResult, setLastResult] = useState<{
    category: AptitudeCategory;
    correctCount: number;
    totalQuestions: number;
    scorePercent: number;
    timeSpentSeconds: number;
  } | null>(null);

  const [aiExplanations, setAiExplanations] = useState<Record<string, AptitudeExplainApiResult>>({});
  const [explainingId, setExplainingId] = useState<string | null>(null);

  // Countdown timer when running (interval created once per test run)
  useEffect(() => {
    if (stage !== 'running') return;
    const timer = window.setInterval(() => {
      setRemainingSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [stage]);

  useEffect(() => {
    if (stage === 'running' && remainingSeconds === 0) {
      void handleSubmitTest();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, remainingSeconds]);

  function startTest(category: AptitudeCategory) {
    const qs = APTITUDE_QUESTIONS.filter((q) => q.category === category);
    setSelectedCategory(category);
    setActiveQuestions(qs);
    setAnswers({});
    setRemainingSeconds(TEST_DURATION_SECONDS);
    setAiExplanations({});
    setStage('running');
  }

  async function handleSubmitTest() {
    try {
      const graded = gradeAptitudeAttempt(activeQuestions, answers);
      const timeSpentSeconds = Math.max(1, TEST_DURATION_SECONDS - remainingSeconds);
      await saveAptitudeResult({
        category: selectedCategory,
        scorePercent: graded.scorePercent,
        correctCount: graded.correctCount,
        totalQuestions: graded.totalQuestions,
        timeSpentSeconds,
      });
      setLastResult({
        category: selectedCategory,
        ...graded,
        timeSpentSeconds,
      });
      setStage('review');
      notify('success', `${selectedCategory} test submitted — Score: ${graded.scorePercent}%.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save aptitude result.');
    }
  }

  async function handleAskAiExplanation(q: AptitudeQuestion) {
    setExplainingId(q.id);
    try {
      const selectedIdx = answers[q.id];
      const res = await requestAptitudeExplainApi({
        category: q.category,
        question: q.question,
        options: q.options,
        correctAnswer: q.options[q.correctIndex],
        selectedAnswer: typeof selectedIdx === 'number' ? q.options[selectedIdx] : 'Unanswered',
      });
      setAiExplanations((prev) => ({ ...prev, [q.id]: res }));
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load AI explanation.');
    } finally {
      setExplainingId(null);
    }
  }

  const categoryAverages = useMemo(() => {
    return CATEGORIES.map((cat) => {
      const matching = aptitudeResults.filter((r) => r.category === cat);
      const avg =
        matching.length > 0
          ? Math.round(matching.reduce((s, r) => s + r.scorePercent, 0) / matching.length)
          : 0;
      return {
        category: cat.replace(' Aptitude', '').replace(' Reasoning', '').replace(' Ability', ''),
        fullName: cat,
        average: avg,
        attempts: matching.length,
      };
    });
  }, [aptitudeResults]);

  const gridStroke = theme === 'dark' ? '#1E293B' : '#E2E8F0';
  const tickColor = theme === 'dark' ? '#94A3B8' : '#475569';

  return (
    <div className="space-y-8">
      <header className="pb-6 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Aptitude Preparation
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Timed campus placement aptitude drills across Quantitative, Logical Reasoning, and Verbal Ability with Gemini shortcuts.
          </p>
        </div>
        {stage !== 'overview' && (
          <button
            type="button"
            onClick={() => setStage('overview')}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap self-start sm:self-auto"
          >
            Back to Aptitude Hub
          </button>
        )}
      </header>

      {/* Overview Stage */}
      {stage === 'overview' && (
        <div className="space-y-8">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {CATEGORIES.map((cat) => {
              const qCount = APTITUDE_QUESTIONS.filter((q) => q.category === cat).length;
              const past = aptitudeResults.filter((r) => r.category === cat);
              const best = past.length > 0 ? Math.max(...past.map((r) => r.scorePercent)) : null;

              return (
                <article
                  key={cat}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 flex flex-col justify-between gap-5"
                >
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                      {qCount} MCQs · 8 min timed
                    </p>
                    <h2 className="mt-1.5 text-lg font-semibold text-slate-900 dark:text-white">
                      {cat}
                    </h2>
                    <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {cat === 'Quantitative Aptitude'
                        ? 'Speed & distance, percentages, pipes, probability, ratios, and permutations.'
                        : cat === 'Logical Reasoning'
                          ? 'Number series, syllogisms, coding-decoding, seating arrangements, and directions.'
                          : 'Synonyms, grammar agreement, active phrasing, analogies, and error spotting.'}
                    </p>
                  </div>

                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {best !== null ? `Best: ${best}% (${past.length} run${past.length === 1 ? '' : 's'})` : 'Not attempted'}
                    </span>
                    <button
                      type="button"
                      onClick={() => startTest(cat)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 transition-colors whitespace-nowrap"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Start Test
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Performance Chart & History */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <section className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Category Averages
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-4">
                Average accuracy percentage by aptitude section
              </p>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={categoryAverages} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                    <XAxis dataKey="category" tick={{ fill: tickColor, fontSize: 12 }} axisLine={false} tickLine={false} />
                    <YAxis domain={[0, 100]} tick={{ fill: tickColor, fontSize: 12 }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: theme === 'dark' ? '#0F172A' : '#FFFFFF',
                        borderColor: gridStroke,
                        borderRadius: '0.5rem',
                        fontSize: '12px',
                      }}
                      formatter={(val: unknown) => [`${val}%`, 'Average']}
                    />
                    <Bar dataKey="average" fill="#7C3AED" radius={[6, 6, 0, 0]} maxBarSize={42} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white mb-4">
                Completed Test History ({aptitudeResults.length})
              </h2>
              {aptitudeResults.length === 0 ? (
                <p className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                  No aptitude tests recorded yet. Start any category above to track your accuracy and timing.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                        <th className="pb-2.5 font-medium">Category</th>
                        <th className="pb-2.5 font-medium text-right">Correct</th>
                        <th className="pb-2.5 font-medium text-right">Score</th>
                        <th className="pb-2.5 font-medium text-right">Time</th>
                        <th className="pb-2.5 font-medium text-right">Date</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {aptitudeResults.map((res) => (
                        <tr key={res.id}>
                          <td className="py-3 font-medium text-slate-900 dark:text-slate-100">
                            {res.category}
                          </td>
                          <td className="py-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                            {res.correctCount}/{res.totalQuestions}
                          </td>
                          <td className="py-3 text-right font-mono tabular-nums font-semibold text-indigo-600 dark:text-indigo-400">
                            {res.scorePercent}%
                          </td>
                          <td className="py-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                            {formatTimer(res.timeSpentSeconds)}
                          </td>
                          <td className="py-3 text-right text-slate-500 dark:text-slate-400">
                            {new Date(res.createdAtIso).toLocaleDateString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* Running Timed Test Stage */}
      {stage === 'running' && (
        <section className="max-w-3xl mx-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                {selectedCategory}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Answered {Object.keys(answers).length} of {activeQuestions.length} questions
              </p>
            </div>
            <div className="flex items-center gap-2 font-mono text-sm font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
              <Clock className="h-4 w-4" />
              <span>{formatTimer(remainingSeconds)}</span>
            </div>
          </div>

          <div className="space-y-6">
            {activeQuestions.map((q, qIdx) => (
              <fieldset
                key={q.id}
                className="pb-6 border-b border-slate-200 dark:border-slate-800 last:border-b-0 last:pb-0"
              >
                <legend className="text-sm font-medium text-slate-900 dark:text-slate-100 leading-relaxed mb-3">
                  {qIdx + 1}. {q.question}
                </legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {q.options.map((opt, optIdx) => {
                    const checked = answers[q.id] === optIdx;
                    return (
                      <label
                        key={optIdx}
                        className={`flex items-center gap-3 rounded-lg border px-3.5 py-2.5 text-xs cursor-pointer transition-colors ${
                          checked
                            ? 'border-indigo-600 bg-indigo-600/10 text-indigo-900 dark:text-indigo-200'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-[#0B1120] text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <input
                          type="radio"
                          name={q.id}
                          checked={checked}
                          onChange={() => setAnswers((prev) => ({ ...prev, [q.id]: optIdx }))}
                          className="accent-indigo-600"
                        />
                        <span>{opt}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ))}
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => void handleSubmitTest()}
              className="rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 transition-colors"
            >
              Submit & Grade Test
            </button>
          </div>
        </section>
      )}

      {/* Review & Detailed Explanations Stage */}
      {stage === 'review' && lastResult && (
        <section className="max-w-3xl mx-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 sm:p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-200 dark:border-slate-800">
            <div>
              <p className="text-xs text-indigo-600 dark:text-indigo-400 font-medium">
                Test Result Saved
              </p>
              <h2 className="mt-1 text-xl font-bold text-slate-900 dark:text-white">
                {lastResult.category}
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono">
                {lastResult.correctCount} / {lastResult.totalQuestions} correct · Time spent:{' '}
                {formatTimer(lastResult.timeSpentSeconds)}
              </p>
            </div>
            <div className="text-left sm:text-right">
              <p className="text-xs text-slate-500 dark:text-slate-400">Final Score</p>
              <p
                data-testid="aptitude-final-score"
                className="text-4xl font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400"
              >
                {lastResult.scorePercent}%
              </p>
            </div>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {activeQuestions.map((q, idx) => {
              const chosen = answers[q.id];
              const isCorrect = chosen === q.correctIndex;
              const aiExp = aiExplanations[q.id];

              return (
                <div key={q.id} className="py-5 first:pt-0 last:pb-0 space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {idx + 1}. {q.question}
                    </p>
                    {isCorrect ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
                        <CheckCircle2 className="h-4 w-4" />
                        Correct
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400 shrink-0">
                        <XCircle className="h-4 w-4" />
                        Incorrect
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Your answer:{' '}
                    <span className="font-medium text-slate-900 dark:text-slate-200">
                      {typeof chosen === 'number' ? q.options[chosen] : 'Unanswered'}
                    </span>
                    {' · '}
                    Correct answer:{' '}
                    <span className="font-medium text-emerald-700 dark:text-emerald-400">
                      {q.options[q.correctIndex]}
                    </span>
                  </p>

                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">Explanation: </span>
                    {q.explanation}
                  </p>

                  {!aiExp ? (
                    <button
                      type="button"
                      onClick={() => void handleAskAiExplanation(q)}
                      disabled={explainingId === q.id}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-60"
                    >
                      {explainingId === q.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      {explainingId === q.id ? 'Generating Gemini shortcut...' : 'Ask Gemini for Shortcut & Trap'}
                    </button>
                  ) : (
                    <div className="rounded-lg bg-slate-50 dark:bg-[#0B1120] border border-slate-200 dark:border-slate-800 p-3.5 text-xs space-y-1.5">
                      <p className="text-slate-700 dark:text-slate-300">
                        <span className="font-semibold text-slate-900 dark:text-white">Step-by-step: </span>
                        {aiExp.stepByStep}
                      </p>
                      <p className="text-indigo-700 dark:text-indigo-300">
                        <span className="font-semibold">Shortcut: </span>
                        {aiExp.shortcutTip}
                      </p>
                      <p className="text-amber-700 dark:text-amber-300">
                        <span className="font-semibold">Common trap: </span>
                        {aiExp.commonTrap}
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
