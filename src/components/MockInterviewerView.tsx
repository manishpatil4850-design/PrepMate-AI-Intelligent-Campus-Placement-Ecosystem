import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Award,
  CheckCircle2,
  History,
  Loader2,
  Play,
  Send,
  Sparkles,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  evaluateInterviewAnswerApi,
  generateInterviewQuestionsApi,
  generateInterviewReportApi,
} from '../lib/api';
import { TARGET_ROLES } from '../data/curatedData';
import type {
  InterviewAnswerFeedback,
  InterviewQuestionItem,
  MockInterviewRecord,
} from '../types';

type InterviewMode = 'Technical' | 'HR' | 'DSA' | 'Role-Based';
type Difficulty = 'Easy' | 'Medium' | 'Hard';

export function MockInterviewerView() {
  const {
    profile,
    dataLoading,
    interviews,
    createMockInterviewSession,
    recordInterviewAnswer,
    completeMockInterview,
    loadFeedbackForInterview,
    notify,
  } = useApp();

  // Setup state
  const [jobRole, setJobRole] = useState(profile?.targetRole || 'Full Stack Developer');
  const roleManuallyChanged = useRef(false);
  const [interviewType, setInterviewType] = useState<InterviewMode>('Technical');
  const [difficulty, setDifficulty] = useState<Difficulty>('Medium');
  const [questionCount, setQuestionCount] = useState(4);

  useEffect(() => {
    if (!roleManuallyChanged.current && profile?.targetRole) {
      setJobRole(profile.targetRole);
    }
  }, [profile?.targetRole]);

  // Active interview runner state
  const [stage, setStage] = useState<'setup' | 'active' | 'report'>('setup');
  const [activeSession, setActiveSession] = useState<MockInterviewRecord | null>(null);
  const [questions, setQuestions] = useState<InterviewQuestionItem[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answerText, setAnswerText] = useState('');
  const [currentFeedback, setCurrentFeedback] = useState<InterviewAnswerFeedback | null>(null);
  const [followUpAnswer, setFollowUpAnswer] = useState('');
  const [followUpFeedback, setFollowUpFeedback] = useState<InterviewAnswerFeedback | null>(null);
  const [evaluatingFollowUp, setEvaluatingFollowUp] = useState(false);
  const [followUpSeq, setFollowUpSeq] = useState(0);
  const [sessionTranscript, setSessionTranscript] = useState<InterviewAnswerFeedback[]>([]);

  // Loading & error
  const [starting, setStarting] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [loadingHistoryId, setLoadingHistoryId] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Viewing historical report
  const [reportRecord, setReportRecord] = useState<MockInterviewRecord | null>(null);
  const [reportFeedbacks, setReportFeedbacks] = useState<InterviewAnswerFeedback[]>([]);

  async function handleStartInterview(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setStarting(true);
    try {
      const response = await generateInterviewQuestionsApi({
        jobRole,
        difficulty,
        interviewType,
        questionCount,
        skills: profile?.skills?.slice(0, 12),
      });
      const generated = Array.isArray(response?.questions) ? response.questions : [];
      if (generated.length === 0) {
        throw new Error('No valid interview questions were generated. Please try again.');
      }
      const session = await createMockInterviewSession({
        jobRole,
        difficulty,
        interviewType,
        totalQuestions: generated.length,
      });
      setActiveSession(session);
      setQuestions(generated);
      setCurrentIdx(0);
      setAnswerText('');
      setCurrentFeedback(null);
      setFollowUpAnswer('');
      setFollowUpFeedback(null);
      setFollowUpSeq(0);
      setSessionTranscript([]);
      setStage('active');
      notify('success', `Generated ${generated.length} ${interviewType} questions.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start mock interview.';
      setError(msg);
      notify('error', msg);
    } finally {
      setStarting(false);
    }
  }

  async function handleSubmitAnswer(e: React.FormEvent) {
    e.preventDefault();
    if (!activeSession || !questions[currentIdx]) return;
    if (answerText.trim().length < 15) {
      setError('Please write a clear answer (at least 15 characters) before submitting.');
      return;
    }

    setError(null);
    setEvaluating(true);
    try {
      const q = questions[currentIdx];
      const evaluation = await evaluateInterviewAnswerApi({
        jobRole: activeSession.jobRole,
        interviewType: activeSession.interviewType,
        difficulty: activeSession.difficulty,
        question: q.question,
        answer: answerText.trim(),
      });

      const entry: InterviewAnswerFeedback = {
        interviewId: activeSession.id,
        questionIndex: currentIdx,
        question: q.question,
        answer: answerText.trim(),
        score: evaluation.score,
        technicalScore: evaluation.technicalScore,
        relevanceScore: evaluation.relevanceScore,
        communicationScore: evaluation.communicationScore,
        feedback: evaluation.feedback,
        suggestions: evaluation.suggestions,
        idealAnswerSummary: evaluation.idealAnswerSummary,
        technicalWeaknesses: evaluation.technicalWeaknesses,
        communicationWeaknesses: evaluation.communicationWeaknesses,
        followUpQuestion: evaluation.followUpQuestion,
        followUpFocus: evaluation.followUpFocus,
      };

      await recordInterviewAnswer(entry);
      setCurrentFeedback(entry);
      setFollowUpAnswer('');
      setFollowUpFeedback(null);
      setSessionTranscript((prev) => [...prev, entry]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not evaluate answer.';
      setError(msg);
      notify('error', msg);
    } finally {
      setEvaluating(false);
    }
  }

  async function handleSubmitFollowUp(e: React.FormEvent) {
    e.preventDefault();
    if (!activeSession || !currentFeedback?.followUpQuestion) return;
    if (followUpAnswer.trim().length < 10) {
      setError('Please write at least 10 characters for your follow-up response.');
      return;
    }

    setError(null);
    setEvaluatingFollowUp(true);
    try {
      const evaluation = await evaluateInterviewAnswerApi({
        jobRole: activeSession.jobRole,
        interviewType: activeSession.interviewType,
        difficulty: activeSession.difficulty,
        question: currentFeedback.followUpQuestion,
        answer: followUpAnswer.trim(),
        previousQuestion: currentFeedback.question,
        previousAnswer: currentFeedback.answer,
        isFollowUp: true,
      });

      const nextSeq = followUpSeq + 1;
      const followUpIndex = Math.min(20, activeSession.totalQuestions + nextSeq - 1);
      const entry: InterviewAnswerFeedback = {
        interviewId: activeSession.id,
        questionIndex: followUpIndex,
        question: `[Follow-up] ${currentFeedback.followUpQuestion}`,
        answer: followUpAnswer.trim(),
        score: evaluation.score,
        technicalScore: evaluation.technicalScore,
        relevanceScore: evaluation.relevanceScore,
        communicationScore: evaluation.communicationScore,
        feedback: evaluation.feedback,
        suggestions: evaluation.suggestions,
        idealAnswerSummary: evaluation.idealAnswerSummary,
        technicalWeaknesses: evaluation.technicalWeaknesses,
        communicationWeaknesses: evaluation.communicationWeaknesses,
        isFollowUp: true,
      };

      await recordInterviewAnswer(entry);
      setFollowUpSeq(nextSeq);
      setFollowUpFeedback(entry);
      setSessionTranscript((prev) => [...prev, entry]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not evaluate follow-up answer.';
      setError(msg);
      notify('error', msg);
    } finally {
      setEvaluatingFollowUp(false);
    }
  }

  async function handleNextOrFinish() {
    if (!activeSession) return;
    if (currentIdx + 1 < questions.length) {
      setCurrentIdx((prev) => prev + 1);
      setAnswerText('');
      setCurrentFeedback(null);
      setFollowUpAnswer('');
      setFollowUpFeedback(null);
      setError(null);
      return;
    }

    setFinalizing(true);
    setError(null);
    try {
      const report = await generateInterviewReportApi({
        jobRole: activeSession.jobRole,
        interviewType: activeSession.interviewType,
        difficulty: activeSession.difficulty,
        qaList: sessionTranscript.slice(0, 10).map((t) => ({
          question: t.question.slice(0, 220),
          answer: t.answer.slice(0, 280),
          score: t.score,
          technicalScore: t.technicalScore,
          relevanceScore: t.relevanceScore,
          communicationScore: t.communicationScore,
          feedback: t.feedback.slice(0, 200),
        })),
      });

      const mainAnsweredCount = sessionTranscript.filter((t) => !t.isFollowUp).length;
      await completeMockInterview(activeSession.id, {
        answeredCount: Math.min(activeSession.totalQuestions, mainAnsweredCount),
        ...report,
      });

      const completedRecord: MockInterviewRecord = {
        ...activeSession,
        status: 'completed',
        answeredCount: Math.min(activeSession.totalQuestions, mainAnsweredCount),
        ...report,
      };
      setReportRecord(completedRecord);
      setReportFeedbacks(sessionTranscript);
      setStage('report');
      notify('success', `Interview complete — Overall Score: ${report.overallScore}/100.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to generate final report.';
      setError(msg);
      notify('error', msg);
    } finally {
      setFinalizing(false);
    }
  }

  async function handleViewHistoryReport(record: MockInterviewRecord) {
    setHistoryError(null);
    setLoadingHistoryId(record.id);
    try {
      const items = await loadFeedbackForInterview(record.id);
      setReportRecord(record);
      setReportFeedbacks(Array.isArray(items) ? items : []);
      setStage('report');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not load interview transcript.';
      setHistoryError(msg);
      // Still allow opening the summary report even if per-question feedback could not be fetched
      setReportRecord(record);
      setReportFeedbacks([]);
      setStage('report');
      notify('error', msg);
    } finally {
      setLoadingHistoryId(null);
    }
  }

  return (
    <div className="space-y-8">
      <header className="pb-6 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            AI Mock Interviewer
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Rehearse Technical, HR, DSA, and Role-Based rounds one question at a time with instant Gemini scoring.
          </p>
        </div>
        {stage !== 'setup' && (
          <button
            type="button"
            onClick={() => {
              setStage('setup');
              setError(null);
            }}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap self-start sm:self-auto"
          >
            New Mock Interview
          </button>
        )}
      </header>

      {/* Stage 1: Configuration & History */}
      {stage === 'setup' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleStartInterview}
            className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-5"
          >
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Configure Interview Session
            </h2>

            <div>
              <label
                htmlFor="interview-role"
                className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Target Job Role
              </label>
              <select
                id="interview-role"
                value={jobRole}
                onChange={(e) => {
                  roleManuallyChanged.current = true;
                  setJobRole(e.target.value);
                }}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              >
                {TARGET_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <span className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">
                Interview Mode
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(['Technical', 'HR', 'DSA', 'Role-Based'] as InterviewMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setInterviewType(mode)}
                    className={`rounded-lg px-3 py-2 text-xs font-medium border transition-colors whitespace-nowrap ${
                      interviewType === mode
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-700 dark:text-slate-300 hover:border-indigo-400'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <span className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">
                  Difficulty
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {(['Easy', 'Medium', 'Hard'] as Difficulty[]).map((diff) => (
                    <button
                      key={diff}
                      type="button"
                      onClick={() => setDifficulty(diff)}
                      className={`rounded-lg px-3 py-2 text-xs font-medium border transition-colors ${
                        difficulty === diff
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-700 dark:text-slate-300 hover:border-indigo-400'
                      }`}
                    >
                      {diff}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="interview-count"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2"
                >
                  Number of Questions
                </label>
                <select
                  id="interview-count"
                  value={questionCount}
                  onChange={(e) => setQuestionCount(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100"
                >
                  <option value={3}>3 Questions (Quick Drill)</option>
                  <option value={4}>4 Questions (Standard)</option>
                  <option value={5}>5 Questions (Full Round)</option>
                </select>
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

            <button
              type="submit"
              disabled={starting}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 transition-colors disabled:opacity-60"
            >
              {starting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              {starting ? 'Generating Interview Questions...' : 'Start AI Mock Interview'}
            </button>
          </form>

          {/* Past Interview History */}
          <aside className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6">
            <div className="flex items-center gap-2 mb-4">
              <History className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Interview History ({interviews.length})
              </h2>
            </div>

            {historyError && (
              <div
                role="alert"
                className="mb-3 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 p-2.5 text-xs text-rose-700 dark:text-rose-300"
              >
                {historyError}
              </div>
            )}

            {dataLoading && interviews.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500 dark:text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin text-indigo-500" />
                <span>Loading saved interviews...</span>
              </div>
            ) : interviews.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-8 text-center">
                No mock interviews completed yet. Start your first session on the left.
              </p>
            ) : (
              <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                {interviews.map((item) => (
                  <li key={item.id} className="py-3.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {item.interviewType} · {item.jobRole}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {item.difficulty} · {item.status === 'completed' ? 'Completed' : 'In Progress'} ·{' '}
                        {new Date(item.createdAtIso).toLocaleDateString()}
                      </p>
                    </div>
                    {item.status === 'completed' ? (
                      <button
                        type="button"
                        disabled={loadingHistoryId === item.id}
                        onClick={() => void handleViewHistoryReport(item)}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold font-mono tabular-nums text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap shrink-0 disabled:opacity-60"
                      >
                        {loadingHistoryId === item.id && <Loader2 className="h-3 w-3 animate-spin" />}
                        {item.overallScore ?? 0}/100 · View
                      </button>
                    ) : (
                      <span className="text-xs text-slate-400 whitespace-nowrap">Incomplete</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </aside>
        </div>
      )}

      {/* Stage 2: Active One-Question-At-A-Time Interview */}
      {stage === 'active' && (!activeSession || !questions[currentIdx]) && (
        <section className="max-w-xl mx-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-8 text-center space-y-4">
          <AlertCircle className="h-8 w-8 text-amber-500 mx-auto" />
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Interview session unavailable
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              The active interview question could not be loaded. Start a fresh mock interview session to continue.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setStage('setup');
              setError(null);
            }}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 transition-colors"
          >
            Return to Setup
          </button>
        </section>
      )}

      {stage === 'active' && activeSession && questions[currentIdx] && (
        <section className="max-w-3xl mx-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="text-xs text-slate-600 dark:text-slate-400">
              <span className="font-semibold text-slate-900 dark:text-white">
                Question {currentIdx + 1} of {questions.length}
              </span>
              <span aria-hidden="true"> · </span>
              <span>{activeSession.interviewType}</span>
              <span aria-hidden="true"> · </span>
              <span>{activeSession.difficulty}</span>
              <span aria-hidden="true"> · </span>
              <span>{questions[currentIdx].focusArea}</span>
            </div>
            <div className="w-32 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-indigo-600 transition-all duration-200"
                style={{ width: `${((currentIdx + 1) / questions.length) * 100}%` }}
              />
            </div>
          </div>

          <div>
            <h2 className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-white leading-snug">
              {questions[currentIdx].question}
            </h2>
          </div>

          {!currentFeedback ? (
            <form onSubmit={handleSubmitAnswer} className="space-y-4">
              <div>
                <label
                  htmlFor="interview-answer"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Your Response
                </label>
                <textarea
                  id="interview-answer"
                  rows={7}
                  value={answerText}
                  onChange={(e) => setAnswerText(e.target.value)}
                  placeholder="Structure your explanation clearly. Mention trade-offs, edge cases, or concrete examples..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-4 py-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-700 dark:text-rose-300"
                >
                  {error}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={evaluating}
                  className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 transition-colors disabled:opacity-60"
                >
                  {evaluating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  {evaluating ? 'Evaluating Answer...' : 'Submit Answer'}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-5 pt-2">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-4 border-y border-slate-200 dark:border-slate-800">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Overall</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
                    {currentFeedback.score}/100
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Technical</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {currentFeedback.technicalScore}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Relevance</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {currentFeedback.relevanceScore}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Communication</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {currentFeedback.communicationScore}
                  </p>
                </div>
              </div>

              <div>
                <h3 className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
                  AI Evaluation Feedback
                </h3>
                <p className="mt-1.5 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  {currentFeedback.feedback}
                </p>
              </div>

              {currentFeedback.suggestions.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                    Suggestions to Improve
                  </h3>
                  <ul className="mt-1.5 space-y-1.5 list-disc list-inside text-xs text-slate-600 dark:text-slate-400">
                    {currentFeedback.suggestions.map((s, idx) => (
                      <li key={idx}>{s}</li>
                    ))}
                  </ul>
                </div>
              )}

              {currentFeedback.idealAnswerSummary && (
                <div className="rounded-lg bg-slate-50 dark:bg-[#0B1120] border border-slate-200 dark:border-slate-800 p-4">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                    Strong Answer Outline
                  </h3>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {currentFeedback.idealAnswerSummary}
                  </p>
                </div>
              )}

              {((currentFeedback.technicalWeaknesses?.length ?? 0) > 0 ||
                (currentFeedback.communicationWeaknesses?.length ?? 0) > 0) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {(currentFeedback.technicalWeaknesses?.length ?? 0) > 0 && (
                    <div className="rounded-lg border border-rose-200/80 dark:border-rose-900/50 bg-rose-50/50 dark:bg-rose-950/20 p-3">
                      <h3 className="text-xs font-semibold text-rose-800 dark:text-rose-300">
                        Technical Gaps Detected
                      </h3>
                      <ul className="mt-1.5 space-y-1 list-disc list-inside text-xs text-rose-700 dark:text-rose-200/90">
                        {currentFeedback.technicalWeaknesses?.map((w, i) => (
                          <li key={i}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {(currentFeedback.communicationWeaknesses?.length ?? 0) > 0 && (
                    <div className="rounded-lg border border-amber-200/80 dark:border-amber-900/50 bg-amber-50/50 dark:bg-amber-950/20 p-3">
                      <h3 className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                        Communication Gaps Detected
                      </h3>
                      <ul className="mt-1.5 space-y-1 list-disc list-inside text-xs text-amber-800 dark:text-amber-200/90">
                        {currentFeedback.communicationWeaknesses?.map((w, i) => (
                          <li key={i}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* Interactive Probing Follow-Up Question */}
              {currentFeedback.followUpQuestion && (
                <div className="rounded-xl border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/50 dark:bg-indigo-950/20 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5" />
                      AI Probing Follow-Up {currentFeedback.followUpFocus ? `· ${currentFeedback.followUpFocus}` : ''}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Optional deep-dive
                    </span>
                  </div>
                  <p className="text-sm font-medium text-slate-900 dark:text-white leading-snug">
                    {currentFeedback.followUpQuestion}
                  </p>

                  {!followUpFeedback ? (
                    <form onSubmit={handleSubmitFollowUp} className="space-y-3">
                      <textarea
                        rows={3}
                        value={followUpAnswer}
                        onChange={(e) => setFollowUpAnswer(e.target.value)}
                        placeholder="Respond to the interviewer's follow-up probe..."
                        className="w-full rounded-lg border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-[#0B1120] px-3.5 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
                      />
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={evaluatingFollowUp}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                        >
                          {evaluatingFollowUp ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                          {evaluatingFollowUp ? 'Evaluating Follow-Up...' : 'Submit Follow-Up Answer'}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-3.5 space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-900 dark:text-white">
                          Follow-Up Evaluation
                        </span>
                        <span className="font-mono font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
                          {followUpFeedback.score}/100
                        </span>
                      </div>
                      <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                        {followUpFeedback.feedback}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {error && (
                <div role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                  {error}
                </div>
              )}

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={() => void handleNextOrFinish()}
                  disabled={finalizing}
                  className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 transition-colors disabled:opacity-60"
                >
                  {finalizing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ArrowRight className="h-4 w-4" />
                  )}
                  {currentIdx + 1 < questions.length
                    ? 'Next Question'
                    : finalizing
                      ? 'Generating Final Report...'
                      : 'Finish & Generate Report'}
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Stage 3: Final Interview Report */}
      {stage === 'report' && reportRecord && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 sm:p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-200 dark:border-slate-800">
            <div>
              <div className="flex items-center gap-2 text-xs text-indigo-600 dark:text-indigo-400 font-medium">
                <Award className="h-4 w-4" />
                <span>Final Mock Interview Report</span>
              </div>
              <h2 className="mt-1 text-xl font-bold text-slate-900 dark:text-white">
                {reportRecord.interviewType} Interview — {reportRecord.jobRole}
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Difficulty: {reportRecord.difficulty} · {reportRecord.answeredCount} questions evaluated ·{' '}
                {new Date(reportRecord.createdAtIso).toLocaleDateString()}
              </p>
            </div>

            <div className="text-left sm:text-right">
              <p className="text-xs text-slate-500 dark:text-slate-400">Overall Score</p>
              <p className="text-4xl font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
                {reportRecord.overallScore ?? 0}
                <span className="text-base font-normal text-slate-400">/100</span>
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pb-6 border-b border-slate-200 dark:border-slate-800">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Technical Knowledge</p>
              <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {reportRecord.technicalScore ?? 0}/100
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Answer Relevance</p>
              <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {reportRecord.relevanceScore ?? 0}/100
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Communication Quality</p>
              <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {reportRecord.communicationScore ?? 0}/100
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div>
              <h3 className="text-sm font-semibold text-emerald-700 dark:text-emerald-400 mb-2">
                Strengths
              </h3>
              {(reportRecord.strengths ?? []).length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No specific strengths recorded for this session.
                </p>
              ) : (
                <ul className="space-y-2 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {(reportRecord.strengths ?? []).map((s, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0 mt-0.5" />
                      <span>{s}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <h3 className="text-sm font-semibold text-rose-700 dark:text-rose-400 mb-2">
                Weaknesses
              </h3>
              {(reportRecord.weaknesses ?? []).length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No major weaknesses flagged in this session.
                </p>
              ) : (
                <ul className="space-y-2 list-disc list-inside text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {(reportRecord.weaknesses ?? []).map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <h3 className="text-sm font-semibold text-indigo-700 dark:text-indigo-400 mb-2">
                Suggested Improvements
              </h3>
              {(reportRecord.improvements ?? []).length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No additional improvement suggestions recorded.
                </p>
              ) : (
                <ul className="space-y-2 list-disc list-inside text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {(reportRecord.improvements ?? []).map((imp, idx) => (
                    <li key={idx}>{imp}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="pt-6 border-t border-slate-200 dark:border-slate-800 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Question-by-Question Transcript
            </h3>
            {reportFeedbacks.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Per-question answer transcripts are not available for this saved session.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {reportFeedbacks.map((fb, idx) => (
                  <div key={fb.id || idx} className="py-4 first:pt-0 last:pb-0 space-y-1.5">
                    <div className="flex items-baseline justify-between gap-4">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        Q{idx + 1}. {fb.question}
                      </p>
                      <span className="font-mono text-xs font-semibold tabular-nums text-indigo-600 dark:text-indigo-400 shrink-0">
                        {fb.score}/100
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      <span className="font-medium text-slate-700 dark:text-slate-300">Your answer: </span>
                      {fb.answer}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      <span className="font-medium text-indigo-600 dark:text-indigo-400">Feedback: </span>
                      {fb.feedback}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
