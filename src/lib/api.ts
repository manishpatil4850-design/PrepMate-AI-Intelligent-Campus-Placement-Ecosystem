import type {
  AdaptiveDifficulty,
  AdaptiveQuestionItem,
  GapAnalysisAiItem,
  InterviewQuestionItem,
  RoadmapPhase,
} from '../types';
import {
  isPlainObject,
  validateAdaptiveQuestionResponse,
  validateAptitudeExplainResponse,
  validateCareerRoadmapResponse,
  validateDsaAssistResponse,
  validateEvaluateAnswerResponse,
  validateGapPredictResponse,
  validateImprovementPlanResponse,
  validateInterviewQuestionsResponse,
  validateInterviewReportResponse,
  validateReadinessRecommendationsResponse,
  validateResumeAnalysisResponse,
  validateResumeExtractResponse,
} from '../utils/normalizers';
import { consumeSseBuffer, parseBackendJsonBody } from '../utils/streamParser';

export interface StreamProgressUpdate {
  stage: string;
  progress: number;
  previewText: string;
}

const DEFAULT_FAST_TIMEOUT_MS = 28_000;
const DEFAULT_STREAM_TIMEOUT_MS = 48_000;

// In-flight deduplication maps to prevent accidental duplicate Gemini calls from double-clicks
const inFlightRequests = new Map<string, Promise<Record<string, unknown>>>();
const inFlightStreams = new Map<string, Promise<Record<string, unknown>>>();

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('The AI request timed out. Please retry.');
    }
    throw new Error('Could not connect to the PrepMate AI server. Check your connection and retry.');
  } finally {
    window.clearTimeout(timer);
  }
}

async function parseJsonResponse(
  response: Response,
  fallbackError: string
): Promise<Record<string, unknown>> {
  let rawText = '';
  try {
    rawText = await response.text();
  } catch {
    throw new Error(fallbackError);
  }
  return parseBackendJsonBody({
    ok: response.ok,
    status: response.status,
    contentType: response.headers.get('content-type') ?? '',
    rawText,
  });
}

async function postJson(
  url: string,
  body: Record<string, unknown>,
  timeoutMs = DEFAULT_FAST_TIMEOUT_MS
): Promise<Record<string, unknown>> {
  const serialized = JSON.stringify(body);
  const dedupeKey = `${url}::${serialized}`;
  const existing = inFlightRequests.get(dedupeKey);
  if (existing) {
    return existing;
  }

  const reqPromise = (async () => {
    const response = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: serialized,
      },
      timeoutMs
    );
    return parseJsonResponse(response, 'Could not connect to the PrepMate AI server.');
  })();

  inFlightRequests.set(dedupeKey, reqPromise);
  try {
    return await reqPromise;
  } finally {
    inFlightRequests.delete(dedupeKey);
  }
}

async function postAiStream(
  url: string,
  body: Record<string, unknown>,
  onProgress?: (update: StreamProgressUpdate) => void,
  timeoutMs = DEFAULT_STREAM_TIMEOUT_MS
): Promise<Record<string, unknown>> {
  const serialized = JSON.stringify(body);
  const dedupeKey = `${url}::stream::${serialized}`;
  const existing = inFlightStreams.get(dedupeKey);
  if (existing) {
    return existing;
  }

  const streamPromise = (async () => {
    const streamUrl = url.includes('?') ? `${url}&stream=1` : `${url}?stream=1`;
    const response = await fetchWithTimeout(
      streamUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream, application/json',
        },
        body: serialized,
      },
      timeoutMs
    );

    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();

    // If the server returned standard JSON (e.g. 400 validation error or non-SSE response), handle cleanly
    if (!response.ok || !contentType.includes('text/event-stream') || !response.body) {
      return parseJsonResponse(response, 'Could not connect to the PrepMate AI server.');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let currentStage = 'Generating AI insights...';
    let currentProgress = 10;
    let currentPreview = '';
    let finalResult: Record<string, unknown> | null = null;

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const { events, remainder } = consumeSseBuffer(buffer);
        buffer = remainder;

        for (const evt of events) {
          let payload: unknown = null;
          try {
            payload = JSON.parse(evt.data);
          } catch {
            continue;
          }

          if (evt.event === 'stage' && isPlainObject(payload)) {
            if (typeof payload.stage === 'string' && payload.stage.trim()) {
              currentStage = payload.stage.trim();
            }
            if (typeof payload.progress === 'number' && Number.isFinite(payload.progress)) {
              currentProgress = Math.max(currentProgress, Math.min(100, Math.round(payload.progress)));
            }
            onProgress?.({ stage: currentStage, progress: currentProgress, previewText: currentPreview });
          } else if (evt.event === 'preview' && isPlainObject(payload)) {
            if (typeof payload.text === 'string' && payload.text.trim()) {
              currentPreview = payload.text.trim();
            }
            if (typeof payload.progress === 'number' && Number.isFinite(payload.progress)) {
              currentProgress = Math.max(currentProgress, Math.min(96, Math.round(payload.progress)));
            }
            onProgress?.({ stage: currentStage, progress: currentProgress, previewText: currentPreview });
          } else if (evt.event === 'result' && isPlainObject(payload)) {
            finalResult = payload;
          } else if (evt.event === 'error' && isPlainObject(payload)) {
            const errMsg =
              typeof payload.error === 'string' && payload.error.trim()
                ? payload.error.trim()
                : 'AI generation failed. Please retry.';
            throw new Error(errMsg);
          }
        }
      }

      // Flush any final buffered frame
      if (buffer.trim()) {
        const { events } = consumeSseBuffer(`${buffer}\n\n`);
        for (const evt of events) {
          try {
            const payload: unknown = JSON.parse(evt.data);
            if (evt.event === 'result' && isPlainObject(payload)) {
              finalResult = payload;
            } else if (evt.event === 'error' && isPlainObject(payload) && typeof payload.error === 'string') {
              throw new Error(payload.error);
            }
          } catch (err) {
            if (err instanceof Error && evt.event === 'error') throw err;
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    if (!finalResult) {
      throw new Error('The AI stream ended before returning a complete response. Please retry.');
    }

    return finalResult;
  })();

  inFlightStreams.set(dedupeKey, streamPromise);
  try {
    return await streamPromise;
  } finally {
    inFlightStreams.delete(dedupeKey);
  }
}

export async function extractResumeFile(file: File): Promise<{
  fileName: string;
  fileSizeBytes: number;
  extractedText: string;
}> {
  const formData = new FormData();
  formData.append('resume', file);
  const response = await fetchWithTimeout(
    '/api/resume/extract',
    {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: formData,
    },
    30_000
  );
  const parsed = await parseJsonResponse(response, 'Could not extract text from resume file.');
  return validateResumeExtractResponse(parsed);
}

export interface ResumeAnalysisApiResult {
  overallScore: number;
  atsScore: number;
  identifiedSkills: string[];
  educationAnalysis: string;
  experienceAnalysis: string;
  projectAnalysis: string;
  strengths: string[];
  weaknesses: string[];
  missingKeywords: string[];
  improvementSuggestions: string[];
  recommendedSkills: string[];
}

export async function analyzeResumeApi(
  resumeText: string,
  targetRole: string,
  onProgress?: (update: StreamProgressUpdate) => void,
  jobDescription?: string
): Promise<ResumeAnalysisApiResult> {
  const payload = {
    resumeText,
    targetRole,
    ...(jobDescription?.trim() ? { jobDescription: jobDescription.trim() } : {}),
  };
  const raw = onProgress
    ? await postAiStream('/api/ai/resume-analyze', payload, onProgress)
    : await postJson('/api/ai/resume-analyze', payload, DEFAULT_STREAM_TIMEOUT_MS);
  return validateResumeAnalysisResponse(raw);
}

export async function generateInterviewQuestionsApi(params: {
  jobRole: string;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  interviewType: 'Technical' | 'HR' | 'DSA' | 'Role-Based';
  questionCount: number;
  skills?: string[];
}): Promise<{ questions: InterviewQuestionItem[] }> {
  const raw = await postJson('/api/ai/interview/questions', params);
  return validateInterviewQuestionsResponse(raw, params.interviewType);
}

export interface EvaluateAnswerApiResult {
  score: number;
  technicalScore: number;
  relevanceScore: number;
  communicationScore: number;
  feedback: string;
  suggestions: string[];
  idealAnswerSummary: string;
  technicalWeaknesses: string[];
  communicationWeaknesses: string[];
  followUpQuestion: string;
  followUpFocus: string;
}

export async function evaluateInterviewAnswerApi(params: {
  jobRole: string;
  interviewType: string;
  difficulty: string;
  question: string;
  answer: string;
  previousQuestion?: string;
  previousAnswer?: string;
  isFollowUp?: boolean;
}): Promise<EvaluateAnswerApiResult> {
  const raw = await postJson('/api/ai/interview/evaluate', params);
  return validateEvaluateAnswerResponse(raw);
}

export interface FinalInterviewReportApiResult {
  overallScore: number;
  technicalScore: number;
  relevanceScore: number;
  communicationScore: number;
  strengths: string[];
  weaknesses: string[];
  improvements: string[];
}

export async function generateInterviewReportApi(params: {
  jobRole: string;
  interviewType: string;
  difficulty: string;
  qaList: Array<{
    question: string;
    answer: string;
    score: number;
    technicalScore?: number;
    relevanceScore?: number;
    communicationScore?: number;
    feedback?: string;
  }>;
}): Promise<FinalInterviewReportApiResult> {
  const raw = await postJson('/api/ai/interview/report', params);
  return validateInterviewReportResponse(raw);
}

export interface CareerRoadmapApiResult {
  summary: string;
  phases: RoadmapPhase[];
  totalTasks: number;
}

export async function generateCareerRoadmapApi(
  params: {
    targetCareer: string;
    currentSkills: string[];
    experienceLevel: 'Beginner' | 'Intermediate' | 'Advanced';
    hoursPerDay: number;
    interests: string;
  },
  onProgress?: (update: StreamProgressUpdate) => void
): Promise<CareerRoadmapApiResult> {
  const raw = onProgress
    ? await postAiStream('/api/ai/roadmap', params, onProgress)
    : await postJson('/api/ai/roadmap', params, DEFAULT_STREAM_TIMEOUT_MS);
  return validateCareerRoadmapResponse(raw);
}

export interface DsaAssistApiResult {
  title: string;
  content: string;
  timeComplexity: string;
  spaceComplexity: string;
  keyTakeaways: string[];
}

export async function requestDsaAssistApi(params: {
  mode: 'hint' | 'explain' | 'discussion';
  problemTitle: string;
  problemDescription: string;
  topic: string;
  userCode?: string;
}): Promise<DsaAssistApiResult> {
  const raw = await postJson('/api/ai/dsa/assist', params);
  return validateDsaAssistResponse(raw);
}

export interface AptitudeExplainApiResult {
  stepByStep: string;
  shortcutTip: string;
  commonTrap: string;
}

export async function requestAptitudeExplainApi(params: {
  category: string;
  question: string;
  options: string[];
  correctAnswer: string;
  selectedAnswer: string;
}): Promise<AptitudeExplainApiResult> {
  const raw = await postJson('/api/ai/aptitude/explain', params);
  return validateAptitudeExplainResponse(raw);
}

export interface ReadinessRecommendationApiResult {
  summary: string;
  actionPlan: Array<{
    priority: string;
    area: string;
    action: string;
    impact: string;
  }>;
}

export async function requestReadinessRecommendationsApi(params: {
  targetRole: string;
  overallScore: number | null;
  categories: Array<{ label: string; score: number | null }>;
}): Promise<ReadinessRecommendationApiResult> {
  const raw = await postJson('/api/ai/readiness/recommendations', params);
  return validateReadinessRecommendationsResponse(raw);
}

export interface GapPredictApiResult {
  summary: string;
  recommendations: GapAnalysisAiItem[];
}

export async function predictSkillGapsApi(
  params: {
    targetRole: string;
    studentSkills: string[];
    requiredSkills: string[];
    missingSkills: string[];
    assessmentScores: Array<{ label: string; score: number | null }>;
    prioritizedWeaknesses: Array<{ area: string; priority: string; reason: string }>;
  },
  onProgress?: (update: StreamProgressUpdate) => void
): Promise<GapPredictApiResult> {
  const raw = onProgress
    ? await postAiStream('/api/ai/gap-predict', params, onProgress)
    : await postJson('/api/ai/gap-predict', params, DEFAULT_STREAM_TIMEOUT_MS);
  return validateGapPredictResponse(raw, params.targetRole);
}

export async function fetchNextAdaptiveQuestionApi(params: {
  domain: string;
  targetRole: string;
  difficulty: AdaptiveDifficulty;
  recentTopics: string[];
  misunderstoodTopics: string[];
  previousQuestions: string[];
}): Promise<AdaptiveQuestionItem> {
  const raw = await postJson('/api/ai/adaptive/next-question', params);
  return validateAdaptiveQuestionResponse(raw, params.domain, params.difficulty);
}

export interface ImprovementPlanApiResult {
  summary: string;
  progressNarrative: string;
  nextSteps: Array<{
    title: string;
    category: string;
    rationale: string;
    expectedGain: string;
  }>;
}

export async function generateImprovementPlanApi(
  params: {
    targetRole: string;
    previousScore: number | null;
    currentScore: number | null;
    improvedAreas: string[];
    remainingWeaknesses: string[];
    adaptiveMisunderstoodTopics: string[];
  },
  onProgress?: (update: StreamProgressUpdate) => void
): Promise<ImprovementPlanApiResult> {
  const raw = onProgress
    ? await postAiStream('/api/ai/improvement-plan', params, onProgress)
    : await postJson('/api/ai/improvement-plan', params, DEFAULT_STREAM_TIMEOUT_MS);
  return validateImprovementPlanResponse(raw);
}
