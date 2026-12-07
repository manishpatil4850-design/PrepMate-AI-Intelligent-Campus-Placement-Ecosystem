import { useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Circle,
  Clock,
  Info,
  Lightbulb,
  Loader2,
  MessageSquare,
  Save,
  Search,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { DSA_PROBLEMS, DSA_TOPICS } from '../data/curatedData';
import { requestDsaAssistApi, type DsaAssistApiResult } from '../lib/api';
import type { DsaProblem, DsaTopic } from '../types';

export function DsaPracticeView() {
  const { codingProgress, saveCodingProgress, notify } = useApp();

  const [selectedTopic, setSelectedTopic] = useState<'All' | DsaTopic>('All');
  const [selectedDifficulty, setSelectedDifficulty] = useState<'All' | 'Easy' | 'Medium' | 'Hard'>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeProblemId, setActiveProblemId] = useState<string>(DSA_PROBLEMS[0].id);

  // Local editor state keyed per active problem
  const progressMap = useMemo(() => {
    const map = new Map(codingProgress.map((p) => [p.problemId, p]));
    return map;
  }, [codingProgress]);

  const filteredProblems = useMemo(() => {
    return DSA_PROBLEMS.filter((p) => {
      if (selectedTopic !== 'All' && p.topic !== selectedTopic) return false;
      if (selectedDifficulty !== 'All' && p.difficulty !== selectedDifficulty) return false;
      if (
        searchQuery.trim() &&
        !`${p.title} ${p.topic} ${p.companies.join(' ')}`
          .toLowerCase()
          .includes(searchQuery.trim().toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [selectedTopic, selectedDifficulty, searchQuery]);

  const activeProblem: DsaProblem =
    DSA_PROBLEMS.find((p) => p.id === activeProblemId) ?? filteredProblems[0] ?? DSA_PROBLEMS[0];

  const savedProgress = progressMap.get(activeProblem.id);

  const [codeDraft, setCodeDraft] = useState<string>(
    savedProgress?.codeDraft || activeProblem.starterCode
  );
  const [notes, setNotes] = useState<string>(savedProgress?.notes || '');
  const [status, setStatus] = useState<'unsolved' | 'attempted' | 'solved'>(
    savedProgress?.status || 'unsolved'
  );
  const [saving, setSaving] = useState(false);

  const [assistMode, setAssistMode] = useState<'hint' | 'explain' | 'discussion' | null>(null);
  const [assistResult, setAssistResult] = useState<DsaAssistApiResult | null>(null);
  const [assistLoading, setAssistLoading] = useState(false);

  function selectProblem(problem: DsaProblem) {
    setActiveProblemId(problem.id);
    const prog = progressMap.get(problem.id);
    setCodeDraft(prog?.codeDraft || problem.starterCode);
    setNotes(prog?.notes || '');
    setStatus(prog?.status || 'unsolved');
    setAssistResult(null);
    setAssistMode(null);
  }

  async function handleSaveProgress(nextStatus?: 'unsolved' | 'attempted' | 'solved') {
    const finalStatus = nextStatus ?? status;
    const prevStatus = status;
    setStatus(finalStatus);
    setSaving(true);
    try {
      await saveCodingProgress({
        problemId: activeProblem.id,
        topic: activeProblem.topic,
        difficulty: activeProblem.difficulty,
        status: finalStatus,
        notes,
        codeDraft,
      });
      notify('success', `Saved progress for "${activeProblem.title}" (${finalStatus}).`);
    } catch (err) {
      setStatus(prevStatus);
      notify('error', err instanceof Error ? err.message : 'Failed to save DSA progress.');
    } finally {
      setSaving(false);
    }
  }

  async function handleRequestAssist(mode: 'hint' | 'explain' | 'discussion') {
    setAssistMode(mode);
    setAssistLoading(true);
    setAssistResult(null);
    try {
      const trimmedDraft = codeDraft.trim();
      const trimmedStarter = activeProblem.starterCode.trim();
      const customCode =
        mode === 'discussion' || (trimmedDraft.length > 0 && trimmedDraft !== trimmedStarter)
          ? codeDraft
          : '';
      const res = await requestDsaAssistApi({
        mode,
        problemTitle: activeProblem.title,
        problemDescription: activeProblem.description,
        topic: activeProblem.topic,
        userCode: customCode,
      });
      setAssistResult(res);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'AI assistance failed.');
    } finally {
      setAssistLoading(false);
    }
  }

  const solvedTotal = codingProgress.filter((p) => p.status === 'solved').length;

  return (
    <div className="space-y-6">
      <header className="pb-6 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Coding & DSA Practice
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Curated placement problems across 10 core DSA categories with AI hints, intuition guides, and complexity walkthroughs.
          </p>
        </div>
        <div className="text-left sm:text-right shrink-0">
          <p className="text-xs text-slate-500 dark:text-slate-400">Solved Progress</p>
          <p className="text-xl font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
            {solvedTotal} / {DSA_PROBLEMS.length}
          </p>
        </div>
      </header>

      {/* Filter Bar */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search problem title, topic, or company..."
            aria-label="Search DSA problems"
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F172A] pl-9 pr-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
          />
        </div>

        <select
          aria-label="Filter by DSA topic"
          value={selectedTopic}
          onChange={(e) => setSelectedTopic(e.target.value as 'All' | DsaTopic)}
          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F172A] px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
        >
          <option value="All">All 10 Topics</option>
          {DSA_TOPICS.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 shrink-0">
          {(['All', 'Easy', 'Medium', 'Hard'] as const).map((diff) => (
            <button
              key={diff}
              type="button"
              onClick={() => setSelectedDifficulty(diff)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                selectedDifficulty === diff
                  ? 'bg-white dark:bg-[#0F172A] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {diff}
            </button>
          ))}
        </div>
      </div>

      {/* Master-Detail Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Problem List */}
        <aside className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-400">
            Problems ({filteredProblems.length})
          </div>
          <ul className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[680px] overflow-y-auto">
            {filteredProblems.map((prob) => {
              const prog = progressMap.get(prob.id);
              const isSelected = prob.id === activeProblem.id;
              const StatusIcon =
                prog?.status === 'solved'
                  ? CheckCircle2
                  : prog?.status === 'attempted'
                    ? Clock
                    : Circle;
              const statusColor =
                prog?.status === 'solved'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : prog?.status === 'attempted'
                    ? 'text-amber-500'
                    : 'text-slate-300 dark:text-slate-700';

              return (
                <li key={prob.id}>
                  <button
                    type="button"
                    onClick={() => selectProblem(prob)}
                    className={`w-full text-left px-4 py-3.5 transition-colors flex items-start gap-3 ${
                      isSelected
                        ? 'bg-indigo-600/10 dark:bg-indigo-500/15'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <StatusIcon className={`h-4 w-4 mt-0.5 shrink-0 ${statusColor}`} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {prob.title}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {prob.topic} · {prob.difficulty}
                      </p>
                    </div>
                  </button>
                </li>
              );
            })}
            {filteredProblems.length === 0 && (
              <li className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                No problems match your filters.
              </li>
            )}
          </ul>
        </aside>

        {/* Active Problem Workspace */}
        <section className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
            <div>
              <p className="text-xs text-indigo-600 dark:text-indigo-400 font-medium">
                {activeProblem.topic} · {activeProblem.difficulty} · Asked at {activeProblem.companies.join(', ')}
              </p>
              <h2 className="mt-1 text-xl font-bold text-slate-900 dark:text-white">
                {activeProblem.title}
              </h2>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <label htmlFor="dsa-status-select" className="sr-only">
                Problem completion status
              </label>
              <select
                id="dsa-status-select"
                value={status}
                onChange={(e) =>
                  void handleSaveProgress(e.target.value as 'unsolved' | 'attempted' | 'solved')
                }
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200"
              >
                <option value="unsolved">Unsolved</option>
                <option value="attempted">Attempted</option>
                <option value="solved">Solved</option>
              </select>
            </div>
          </div>

          <div className="space-y-4">
            <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
              {activeProblem.description}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-lg bg-slate-50 dark:bg-[#0B1120] border border-slate-200 dark:border-slate-800 p-4 text-xs font-mono">
              <div>
                <p className="text-slate-500 dark:text-slate-400 font-sans font-medium mb-1">
                  Sample Input
                </p>
                <p className="text-slate-900 dark:text-slate-100 break-words">
                  {activeProblem.sampleInput}
                </p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400 font-sans font-medium mb-1">
                  Sample Output
                </p>
                <p className="text-slate-900 dark:text-slate-100 break-words">
                  {activeProblem.sampleOutput}
                </p>
              </div>
            </div>

            <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1">
              <p>
                <span className="font-semibold text-slate-800 dark:text-slate-200">Walkthrough: </span>
                {activeProblem.explanation}
              </p>
              <p>
                <span className="font-semibold text-slate-800 dark:text-slate-200">Constraints: </span>
                {activeProblem.constraints.join(' · ')}
              </p>
            </div>
          </div>

          {/* Code Draft & Honest Disclosure */}
          <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-start gap-2 rounded-lg bg-slate-50 dark:bg-[#0B1120] border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 text-xs text-slate-600 dark:text-slate-400">
              <Info className="h-4 w-4 text-indigo-500 shrink-0 mt-0.5" />
              <span>
                Solution scratchpad for drafting and AI code review. PrepMate AI does not execute untrusted code or claim automated test-case pass results without a remote sandbox judge.
              </span>
            </div>

            <div>
              <label
                htmlFor="dsa-code-draft"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Your Approach & Code Draft
              </label>
              <textarea
                id="dsa-code-draft"
                rows={7}
                value={codeDraft}
                onChange={(e) => setCodeDraft(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] px-3.5 py-2.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>

            <div>
              <label
                htmlFor="dsa-notes"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Personal Complexity & Revision Notes
              </label>
              <input
                id="dsa-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g., O(n) time, O(n) space — remember empty array edge case"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3.5 py-2 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleRequestAssist('hint')}
                  disabled={assistLoading}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  <Lightbulb className="h-3.5 w-3.5 text-amber-500" />
                  AI Hint
                </button>
                <button
                  type="button"
                  onClick={() => void handleRequestAssist('explain')}
                  disabled={assistLoading}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  <BookOpen className="h-3.5 w-3.5 text-indigo-500" />
                  AI Explanation
                </button>
                <button
                  type="button"
                  onClick={() => void handleRequestAssist('discussion')}
                  disabled={assistLoading}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  <MessageSquare className="h-3.5 w-3.5 text-violet-500" />
                  Solution Discussion
                </button>
              </div>

              <button
                type="button"
                onClick={() => void handleSaveProgress()}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 transition-colors disabled:opacity-60"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                Save Progress
              </button>
            </div>
          </div>

          {/* AI Assist Output */}
          {(assistLoading || assistResult) && (
            <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
              {assistLoading ? (
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
                  <span>Generating Gemini {assistMode}...</span>
                </div>
              ) : (
                assistResult && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        {assistResult.title}
                      </h3>
                      <span className="text-xs font-mono text-indigo-600 dark:text-indigo-400">
                        Time: {assistResult.timeComplexity} · Space: {assistResult.spaceComplexity}
                      </span>
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                      {assistResult.content}
                    </p>
                    {assistResult.keyTakeaways.length > 0 && (
                      <ul className="list-disc list-inside space-y-1 text-xs text-slate-600 dark:text-slate-400">
                        {assistResult.keyTakeaways.map((k, idx) => (
                          <li key={idx}>{k}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
