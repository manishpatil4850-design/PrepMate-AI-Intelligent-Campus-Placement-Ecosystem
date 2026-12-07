import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { Type } from '@google/genai';
import { extractText } from 'unpdf';
import {
  AiServiceError,
  TtlCache,
  buildCacheKey,
  classifyAiError,
  generateStructuredJson,
  logAiTiming,
  streamStructuredJson,
  type ModelProfile,
} from './server/aiService';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Bounded server-side caches strictly for reusable, non-personalized educational content
const dsaStaticCache = new TtlCache<Record<string, unknown>>(200, 30 * 60 * 1000);
const aptitudeExplainCache = new TtlCache<Record<string, unknown>>(250, 30 * 60 * 1000);

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function sanitizeString(input: unknown, maxLen: number): string {
  if (typeof input !== 'string') return '';
  return input.trim().slice(0, maxLen);
}

function compressWhitespace(input: string, maxLen: number): string {
  return input
    .replace(/\u0000/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxLen);
}

function clampScore(val: unknown): number {
  const n = typeof val === 'number' && Number.isFinite(val) ? val : 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function sanitizeStringList(input: unknown, maxItems: number, maxItemLen = 280): string[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .slice(0, maxItems)
    .map((item) => item.trim().slice(0, maxItemLen));
}

function wantsSseStream(req: Request): boolean {
  const q = req.query?.stream;
  if (q === '1' || q === 'true') return true;
  const accept = req.headers.accept ?? '';
  return accept.includes('text/event-stream');
}

function writeSseEvent(res: Response, event: string, data: unknown): void {
  if (res.writableEnded) return;
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function sendJsonError(res: Response, err: unknown): void {
  const classified = classifyAiError(err);
  const isUnexpectedServerError =
    classified.status >= 500 && classified.status !== 503 && classified.status !== 504;
  const logLine = `[PrepMate API] ${classified.code} (${classified.status}): ${classified.message}`;
  if (isUnexpectedServerError) {
    console.error(logLine);
  } else {
    console.warn(logLine);
  }
  if (res.headersSent) {
    if (!res.writableEnded) {
      writeSseEvent(res, 'error', classified.toBody());
      res.end();
    }
    return;
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.status(classified.status).json(classified.toBody());
}

function sendTimedJson(
  res: Response,
  payload: Record<string, unknown>,
  timing: { endpoint: string; model: string; cacheHit: boolean; startedAt: number; geminiMs: number }
): void {
  const totalMs = Date.now() - timing.startedAt;
  const processingMs = Math.max(0, totalMs - timing.geminiMs);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Response-Time-Ms', String(totalMs));
  res.setHeader('X-Gemini-Time-Ms', String(timing.geminiMs));
  res.setHeader('X-AI-Cache', timing.cacheHit ? 'HIT' : 'MISS');
  logAiTiming({
    endpoint: timing.endpoint,
    model: timing.model,
    cacheHit: timing.cacheHit,
    streamed: false,
    geminiMs: timing.geminiMs,
    processingMs,
    totalMs,
  });
  res.json(payload);
}

async function runStructuredOrStreamed<TFinal extends Record<string, unknown>>(params: {
  req: Request;
  res: Response;
  endpoint: string;
  prompt: string;
  systemInstruction: string;
  responseSchema: Record<string, unknown>;
  profile: ModelProfile;
  timeoutMs?: number;
  expectedChars?: number;
  stageLabel: string;
  transform: (raw: Record<string, unknown>) => TFinal;
}): Promise<void> {
  const startedAt = Date.now();
  const isStream = wantsSseStream(params.req);

  if (!isStream) {
    const { data, model, geminiMs } = await generateStructuredJson<Record<string, unknown>>({
      endpoint: params.endpoint,
      prompt: params.prompt,
      systemInstruction: params.systemInstruction,
      responseSchema: params.responseSchema,
      profile: params.profile,
      timeoutMs: params.timeoutMs,
    });
    const finalPayload = params.transform(data);
    sendTimedJson(params.res, finalPayload, {
      endpoint: params.endpoint,
      model,
      cacheHit: false,
      startedAt,
      geminiMs,
    });
    return;
  }

  // SSE streaming mode
  params.res.status(200);
  params.res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  params.res.setHeader('Cache-Control', 'no-cache, no-transform');
  params.res.setHeader('Connection', 'keep-alive');
  params.res.setHeader('X-Accel-Buffering', 'no');
  params.res.flushHeaders?.();

  writeSseEvent(params.res, 'stage', { stage: params.stageLabel, progress: 12 });

  const keepAlive = setInterval(() => {
    if (!params.res.writableEnded) {
      params.res.write(': keepalive\n\n');
    }
  }, 8000);

  const expectedChars = params.expectedChars ?? 1600;
  try {
    const { data, model, geminiMs } = await streamStructuredJson<Record<string, unknown>>({
      endpoint: params.endpoint,
      prompt: params.prompt,
      systemInstruction: params.systemInstruction,
      responseSchema: params.responseSchema,
      profile: params.profile,
      timeoutMs: params.timeoutMs,
      onChunk: ({ chars, preview }) => {
        const pct = Math.min(92, Math.max(18, Math.round(15 + (chars / expectedChars) * 75)));
        writeSseEvent(params.res, 'preview', {
          text: preview,
          chars,
          progress: pct,
        });
      },
    });

    const finalPayload = params.transform(data);
    const totalMs = Date.now() - startedAt;
    const processingMs = Math.max(0, totalMs - geminiMs);
    logAiTiming({
      endpoint: params.endpoint,
      model,
      cacheHit: false,
      streamed: true,
      geminiMs,
      processingMs,
      totalMs,
    });

    writeSseEvent(params.res, 'stage', { stage: 'Finalizing validated insights...', progress: 100 });
    writeSseEvent(params.res, 'result', finalPayload);
    params.res.end();
  } catch (err) {
    const classified = classifyAiError(err);
    const isUnexpectedServerError =
      classified.status >= 500 && classified.status !== 503 && classified.status !== 504;
    const logLine = `[PrepMate SSE] ${params.endpoint} | ${classified.code} (${classified.status}): ${classified.message}`;
    if (isUnexpectedServerError) {
      console.error(logLine);
    } else {
      console.warn(logLine);
    }
    writeSseEvent(params.res, 'error', classified.toBody());
    params.res.end();
  } finally {
    clearInterval(keepAlive);
  }
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB max
    files: 1,
  },
});

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.json({
      status: 'ok',
      service: 'PrepMate AI API',
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
      cacheEntries: {
        dsa: dsaStaticCache.size(),
        aptitude: aptitudeExplainCache.size(),
      },
    });
  });

  // 1. PDF / TXT Resume Text Extraction
  app.post('/api/resume/extract', upload.single('resume'), async (req: Request, res: Response) => {
    try {
      const file = req.file;
      if (!file) {
        res.status(400).json({
          error: 'Please attach a PDF or TXT resume file.',
          code: 'BAD_REQUEST',
          retryable: false,
        });
        return;
      }

      const fileName = sanitizeString(file.originalname || 'resume.pdf', 200);
      const isPdf =
        file.mimetype === 'application/pdf' ||
        fileName.toLowerCase().endsWith('.pdf') ||
        (file.buffer.length >= 5 && file.buffer.subarray(0, 5).toString('utf8') === '%PDF-');
      const isTxt = file.mimetype === 'text/plain' || fileName.toLowerCase().endsWith('.txt');

      if (!isPdf && !isTxt) {
        res.status(400).json({
          error: 'Unsupported file format. Please upload a PDF (.pdf) or plain text (.txt) resume.',
          code: 'BAD_REQUEST',
          retryable: false,
        });
        return;
      }

      let extractedText = '';
      if (isPdf) {
        const result = await extractText(new Uint8Array(file.buffer), { mergePages: true });
        extractedText = String(result.text ?? '');
      } else {
        extractedText = file.buffer.toString('utf8');
      }

      extractedText = compressWhitespace(extractedText, 24000);
      if (extractedText.length < 30) {
        res.status(422).json({
          error: 'Could not extract readable text from this file. If it is a scanned image PDF, please paste your resume text below.',
          code: 'BAD_REQUEST',
          retryable: false,
        });
        return;
      }

      res.json({
        fileName,
        fileSizeBytes: file.size,
        extractedText,
      });
    } catch (err) {
      sendJsonError(res, err);
    }
  });

  // 2. AI Resume Analyzer (supports SSE streaming via ?stream=1)
  app.post('/api/ai/resume-analyze', async (req: Request, res: Response) => {
    try {
      const resumeText = compressWhitespace(String(req.body?.resumeText ?? ''), 12000);
      const targetRole = sanitizeString(req.body?.targetRole, 120);

      if (resumeText.length < 40) {
        res.status(400).json({
          error: 'Resume text must be at least 40 characters to analyze.',
          code: 'BAD_REQUEST',
          retryable: false,
        });
        return;
      }
      if (!targetRole) {
        res.status(400).json({
          error: 'Please select or enter a target job role.',
          code: 'BAD_REQUEST',
          retryable: false,
        });
        return;
      }

      const schema = {
        type: Type.OBJECT,
        properties: {
          overallScore: { type: Type.NUMBER },
          atsScore: { type: Type.NUMBER },
          identifiedSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
          educationAnalysis: { type: Type.STRING },
          experienceAnalysis: { type: Type.STRING },
          projectAnalysis: { type: Type.STRING },
          strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
          weaknesses: { type: Type.ARRAY, items: { type: Type.STRING } },
          missingKeywords: { type: Type.ARRAY, items: { type: Type.STRING } },
          improvementSuggestions: { type: Type.ARRAY, items: { type: Type.STRING } },
          recommendedSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: [
          'overallScore',
          'atsScore',
          'identifiedSkills',
          'educationAnalysis',
          'experienceAnalysis',
          'projectAnalysis',
          'strengths',
          'weaknesses',
          'missingKeywords',
          'improvementSuggestions',
          'recommendedSkills',
        ],
      };

      const prompt = `Target Role: ${targetRole}\nResume:\n"""\n${resumeText}\n"""\nAudit for campus placement readiness in ${targetRole}. Give realistic 0-100 scores, extract explicit skills, write crisp 1-2 sentence audits for education/experience/projects, list 3-5 concise strengths, 3-5 weaknesses, 5-8 missing ATS keywords, 4-5 actionable improvements, and 4-6 recommended skills.`;

      await runStructuredOrStreamed({
        req,
        res,
        endpoint: '/api/ai/resume-analyze',
        prompt,
        systemInstruction:
          'You are a concise technical recruiter and campus placement coach. Return accurate, evidence-based JSON grounded strictly in the resume. Keep each audit field to 1-2 crisp sentences and each list item under 18 words.',
        responseSchema: schema,
        profile: 'deep',
        timeoutMs: 30_000,
        expectedChars: 1700,
        stageLabel: 'Auditing resume sections and ATS keywords...',
        transform: (raw) => ({
          overallScore: clampScore(raw.overallScore),
          atsScore: clampScore(raw.atsScore),
          identifiedSkills: sanitizeStringList(raw.identifiedSkills, 40, 80),
          educationAnalysis: sanitizeString(raw.educationAnalysis, 1800),
          experienceAnalysis: sanitizeString(raw.experienceAnalysis, 1800),
          projectAnalysis: sanitizeString(raw.projectAnalysis, 1800),
          strengths: sanitizeStringList(raw.strengths, 10, 300),
          weaknesses: sanitizeStringList(raw.weaknesses, 10, 300),
          missingKeywords: sanitizeStringList(raw.missingKeywords, 20, 80),
          improvementSuggestions: sanitizeStringList(raw.improvementSuggestions, 10, 350),
          recommendedSkills: sanitizeStringList(raw.recommendedSkills, 15, 80),
        }),
      });
    } catch (err) {
      sendJsonError(res, err);
    }
  });

  // 3. AI Mock Interview: Generate Questions (fast model)
  app.post('/api/ai/interview/questions', async (req: Request, res: Response) => {
    const startedAt = Date.now();
    try {
      const jobRole = sanitizeString(req.body?.jobRole, 120);
      const difficulty = sanitizeString(req.body?.difficulty, 20);
      const interviewType = sanitizeString(req.body?.interviewType, 30);
      const rawCount = Number(req.body?.questionCount);
      const questionCount = Number.isInteger(rawCount) ? Math.max(3, Math.min(8, rawCount)) : 5;

      if (!jobRole) {
        res.status(400).json({ error: 'Job role is required.', code: 'BAD_REQUEST', retryable: false });
        return;
      }
      if (!['Easy', 'Medium', 'Hard'].includes(difficulty)) {
        res.status(400).json({
          error: 'Difficulty must be Easy, Medium, or Hard.',
          code: 'BAD_REQUEST',
          retryable: false,
        });
        return;
      }
      if (!['Technical', 'HR', 'DSA', 'Role-Based'].includes(interviewType)) {
        res.status(400).json({ error: 'Invalid interview type.', code: 'BAD_REQUEST', retryable: false });
        return;
      }

      const schema = {
        type: Type.OBJECT,
        properties: {
          questions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                question: { type: Type.STRING },
                focusArea: { type: Type.STRING },
                expectedKeyPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: ['question', 'focusArea', 'expectedKeyPoints'],
            },
          },
        },
        required: ['questions'],
      };

      const prompt = `Generate ${questionCount} distinct ${difficulty} ${interviewType} placement interview questions for ${jobRole}, progressing from warm-up to deeper evaluation. Include 2-3 brief expectedKeyPoints per question.`;

      const { data: raw, model, geminiMs } = await generateStructuredJson<{
        questions: Array<Record<string, unknown>>;
      }>({
        endpoint: '/api/ai/interview/questions',
        prompt,
        systemInstruction:
          'You are a campus placement interviewer. Output concise, realistic interview questions in valid JSON. Keep each question to 1-2 sentences and each key point under 12 words.',
        responseSchema: schema,
        profile: 'fast',
        timeoutMs: 18_000,
      });

      const questions = (Array.isArray(raw.questions) ? raw.questions : [])
        .filter(isRecord)
        .slice(0, questionCount)
        .map((q) => ({
          question: sanitizeString(q.question, 1200),
          focusArea: sanitizeString(q.focusArea, 100) || interviewType,
          expectedKeyPoints: sanitizeStringList(q.expectedKeyPoints, 6, 180),
        }))
        .filter((q) => q.question.length >= 10);

      if (questions.length === 0) {
        throw new AiServiceError(
          'Failed to generate valid interview questions. Please retry.',
          502,
          'INVALID_AI_RESPONSE',
          true
        );
      }

      sendTimedJson(res, { questions }, {
        endpoint: '/api/ai/interview/questions',
        model,
        cacheHit: false,
        startedAt,
        geminiMs,
      });
    } catch (err) {
      sendJsonError(res, err);
    }
  });

  // 4. AI Mock Interview: Evaluate Single Answer (fast model)
  app.post('/api/ai/interview/evaluate', async (req: Request, res: Response) => {
    const startedAt = Date.now();
    try {
      const jobRole = sanitizeString(req.body?.jobRole, 120);
      const interviewType = sanitizeString(req.body?.interviewType, 30);
      const difficulty = sanitizeString(req.body?.difficulty, 20);
      const question = sanitizeString(req.body?.question, 1000);
      const answer = compressWhitespace(String(req.body?.answer ?? ''), 3500);

      if (!question || !answer) {
        res.status(400).json({
          error: 'Both question and answer are required.',
          code: 'BAD_REQUEST',
          retryable: false,
        });
        return;
      }

      const schema = {
        type: Type.OBJECT,
        properties: {
          score: { type: Type.NUMBER },
          technicalScore: { type: Type.NUMBER },
          relevanceScore: { type: Type.NUMBER },
          communicationScore: { type: Type.NUMBER },
          feedback: { type: Type.STRING },
          suggestions: { type: Type.ARRAY, items: { type: Type.STRING } },
          idealAnswerSummary: { type: Type.STRING },
        },
        required: [
          'score',
          'technicalScore',
          'relevanceScore',
          'communicationScore',
          'feedback',
          'suggestions',
          'idealAnswerSummary',
        ],
      };

      const prompt = `Role: ${jobRole} | Type: ${interviewType} | Difficulty: ${difficulty}\nQ: ${question}\nCandidate Answer: ${answer}\nGrade 0-100 strictly (score low if vague/off-topic). Return 2-3 sentence feedback, 2-3 concise suggestions, and a brief 2-sentence idealAnswerSummary.`;

      const { data: raw, model, geminiMs } = await generateStructuredJson<Record<string, unknown>>({
        endpoint: '/api/ai/interview/evaluate',
        prompt,
        systemInstruction:
          'You are a strict, concise campus placement evaluator. Return calibrated JSON feedback without filler.',
        responseSchema: schema,
        profile: 'fast',
        timeoutMs: 18_000,
      });

      sendTimedJson(
        res,
        {
          score: clampScore(raw.score),
          technicalScore: clampScore(raw.technicalScore),
          relevanceScore: clampScore(raw.relevanceScore),
          communicationScore: clampScore(raw.communicationScore),
          feedback: sanitizeString(raw.feedback, 2200),
          suggestions: sanitizeStringList(raw.suggestions, 6, 300),
          idealAnswerSummary: sanitizeString(raw.idealAnswerSummary, 1000),
        },
        {
          endpoint: '/api/ai/interview/evaluate',
          model,
          cacheHit: false,
          startedAt,
          geminiMs,
        }
      );
    } catch (err) {
      sendJsonError(res, err);
    }
  });

  // 5. AI Mock Interview: Generate Final Report (compact transcript + deterministic score averaging)
  app.post('/api/ai/interview/report', async (req: Request, res: Response) => {
    const startedAt = Date.now();
    try {
      const jobRole = sanitizeString(req.body?.jobRole, 120);
      const interviewType = sanitizeString(req.body?.interviewType, 30);
      const difficulty = sanitizeString(req.body?.difficulty, 20);
      const rawQaList: unknown[] = Array.isArray(req.body?.qaList) ? req.body.qaList : [];
      const qaList = rawQaList.filter(isRecord).slice(0, 10);

      if (qaList.length === 0) {
        res.status(400).json({
          error: 'Interview transcript is required for the final report.',
          code: 'BAD_REQUEST',
          retryable: false,
        });
        return;
      }

      // Compute deterministic averages from already-evaluated per-question scores if provided
      const avgOf = (key: string): number | null => {
        const vals = qaList
          .map((item) => item[key])
          .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
        if (vals.length === 0) return null;
        return clampScore(vals.reduce((sum, v) => sum + v, 0) / vals.length);
      };

      const avgOverall = avgOf('score');
      const avgTech = avgOf('technicalScore');
      const avgRel = avgOf('relevanceScore');
      const avgComm = avgOf('communicationScore');

      // Send compact per-question summaries instead of verbose 1200-char raw answers
      const compactTranscript = qaList
        .map((item, idx) => {
          const q = sanitizeString(item.question, 220);
          const ans = compressWhitespace(String(item.answer ?? ''), 280);
          const fb = sanitizeString(item.feedback, 200);
          const sc = clampScore(item.score);
          return `Q${idx + 1} (${sc}/100): ${q}\nAns: ${ans}${fb ? `\nNote: ${fb}` : ''}`;
        })
        .join('\n\n');

      const schema = {
        type: Type.OBJECT,
        properties: {
          overallScore: { type: Type.NUMBER },
          technicalScore: { type: Type.NUMBER },
          relevanceScore: { type: Type.NUMBER },
          communicationScore: { type: Type.NUMBER },
          strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
          weaknesses: { type: Type.ARRAY, items: { type: Type.STRING } },
          improvements: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: [
          'overallScore',
          'technicalScore',
          'relevanceScore',
          'communicationScore',
          'strengths',
          'weaknesses',
          'improvements',
        ],
      };

      const prompt = `Summarize this ${difficulty} ${interviewType} mock interview for ${jobRole}. Provide 3 concise strengths, 3 weaknesses, and 3 concrete improvements.\n\n${compactTranscript}`;

      const { data: raw, model, geminiMs } = await generateStructuredJson<Record<string, unknown>>({
        endpoint: '/api/ai/interview/report',
        prompt,
        systemInstruction:
          'You are a lead hiring manager producing a concise final mock interview summary in valid JSON. Keep each bullet under 18 words.',
        responseSchema: schema,
        profile: 'fast',
        timeoutMs: 18_000,
      });

      sendTimedJson(
        res,
        {
          overallScore: avgOverall ?? clampScore(raw.overallScore),
          technicalScore: avgTech ?? clampScore(raw.technicalScore),
          relevanceScore: avgRel ?? clampScore(raw.relevanceScore),
          communicationScore: avgComm ?? clampScore(raw.communicationScore),
          strengths: sanitizeStringList(raw.strengths, 8, 280),
          weaknesses: sanitizeStringList(raw.weaknesses, 8, 280),
          improvements: sanitizeStringList(raw.improvements, 8, 300),
        },
        {
          endpoint: '/api/ai/interview/report',
          model,
          cacheHit: false,
          startedAt,
          geminiMs,
        }
      );
    } catch (err) {
      sendJsonError(res, err);
    }
  });

  // 6. Personalized Career Roadmap Generator (fast model + SSE streaming via ?stream=1)
  app.post('/api/ai/roadmap', async (req: Request, res: Response) => {
    try {
      const targetCareer = sanitizeString(req.body?.targetCareer, 120);
      const experienceLevel = sanitizeString(req.body?.experienceLevel, 30);
      const hoursPerDay = Math.max(0.5, Math.min(16, Number(req.body?.hoursPerDay) || 2));
      const currentSkills = sanitizeStringList(req.body?.currentSkills, 25, 60);
      const interests = sanitizeString(req.body?.interests, 350);

      if (!targetCareer) {
        res.status(400).json({ error: 'Target career path is required.', code: 'BAD_REQUEST', retryable: false });
        return;
      }
      if (!['Beginner', 'Intermediate', 'Advanced'].includes(experienceLevel)) {
        res.status(400).json({
          error: 'Experience level must be Beginner, Intermediate, or Advanced.',
          code: 'BAD_REQUEST',
          retryable: false,
        });
        return;
      }

      const schema = {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING },
          phases: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                title: { type: Type.STRING },
                durationWeeks: { type: Type.STRING },
                weeklyTarget: { type: Type.STRING },
                topics: { type: Type.ARRAY, items: { type: Type.STRING } },
                recommendedProject: { type: Type.STRING },
                tasks: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      id: { type: Type.STRING },
                      title: { type: Type.STRING },
                      type: { type: Type.STRING },
                    },
                    required: ['id', 'title', 'type'],
                  },
                },
              },
              required: ['id', 'title', 'durationWeeks', 'weeklyTarget', 'topics', 'recommendedProject', 'tasks'],
            },
          },
        },
        required: ['summary', 'phases'],
      };

      const prompt = `Build a 6-phase campus placement roadmap for ${targetCareer} (${experienceLevel}, ${hoursPerDay} hrs/day).
Skills: ${currentSkills.length > 0 ? currentSkills.join(', ') : 'None yet'}
Interests: ${interests || 'General readiness'}

Phases in order: 1) Foundations, 2) Core Stack & Depth, 3) Architecture & Scale, 4) Portfolio Projects, 5) Technical & DSA Interview Prep, 6) Placement Execution.
Each phase: durationWeeks calibrated to ${hoursPerDay} hrs/day, 1-sentence weeklyTarget, 4 short topics, 1 concise recommendedProject, and 3 actionable tasks (IDs p1_t1..p6_t3, type: Learn|Build|Practice).`;

      await runStructuredOrStreamed({
        req,
        res,
        endpoint: '/api/ai/roadmap',
        prompt,
        systemInstruction:
          'You are a senior engineering career mentor. Produce crisp, practical 6-phase JSON roadmaps. Keep summary to 2 sentences, weeklyTarget and recommendedProject to 1 sentence each, and task titles under 14 words.',
        responseSchema: schema,
        profile: 'fast',
        timeoutMs: 28_000,
        expectedChars: 2400,
        stageLabel: `Designing 6-phase ${targetCareer} roadmap...`,
        transform: (raw) => {
          const phases = (Array.isArray(raw.phases) ? raw.phases : [])
            .filter(isRecord)
            .slice(0, 6)
            .map((phase, pIdx) => {
              const tasks = (Array.isArray(phase.tasks) ? phase.tasks : [])
                .filter(isRecord)
                .slice(0, 6)
                .map((t, tIdx) => ({
                  id: `p${pIdx + 1}_t${tIdx + 1}`,
                  title: sanitizeString(t.title, 220),
                  type: sanitizeString(t.type, 40) || 'Practice',
                }))
                .filter((t) => t.title.length > 0);

              return {
                id: `phase_${pIdx + 1}`,
                title: sanitizeString(phase.title, 120) || `Phase ${pIdx + 1}`,
                durationWeeks: sanitizeString(phase.durationWeeks, 40) || `Weeks ${pIdx * 2 + 1}-${pIdx * 2 + 2}`,
                weeklyTarget: sanitizeString(phase.weeklyTarget, 260),
                topics: sanitizeStringList(phase.topics, 8, 120),
                recommendedProject: sanitizeString(phase.recommendedProject, 300),
                tasks,
              };
            });

          const totalTasks = phases.reduce((sum, p) => sum + p.tasks.length, 0);
          return {
            summary: sanitizeString(raw.summary, 1800),
            phases,
            totalTasks,
          };
        },
      });
    } catch (err) {
      sendJsonError(res, err);
    }
  });

  // 7. Coding & DSA AI Assistant (fast model + TTL cache for reusable hints/explanations)
  app.post('/api/ai/dsa/assist', async (req: Request, res: Response) => {
    const startedAt = Date.now();
    try {
      const mode = sanitizeString(req.body?.mode, 20);
      const problemTitle = sanitizeString(req.body?.problemTitle, 160);
      const problemDescription = compressWhitespace(String(req.body?.problemDescription ?? ''), 1800);
      const topic = sanitizeString(req.body?.topic, 60);
      const userCode = sanitizeString(req.body?.userCode, 6000);

      if (!['hint', 'explain', 'discussion'].includes(mode)) {
        res.status(400).json({ error: 'Mode must be hint, explain, or discussion.', code: 'BAD_REQUEST', retryable: false });
        return;
      }
      if (!problemTitle || !problemDescription) {
        res.status(400).json({ error: 'Problem title and description are required.', code: 'BAD_REQUEST', retryable: false });
        return;
      }

      // Cache reusable non-personalized hint/explain requests (when no custom student code is submitted)
      const isReusable = (mode === 'hint' || mode === 'explain') && userCode.length < 40;
      const cacheKey = isReusable ? buildCacheKey('dsa', [mode, problemTitle, topic]) : '';
      if (isReusable) {
        const cached = dsaStaticCache.get(cacheKey);
        if (cached) {
          sendTimedJson(res, cached, {
            endpoint: '/api/ai/dsa/assist',
            model: 'cache',
            cacheHit: true,
            startedAt,
            geminiMs: 0,
          });
          return;
        }
      }

      const schema = {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          content: { type: Type.STRING },
          timeComplexity: { type: Type.STRING },
          spaceComplexity: { type: Type.STRING },
          keyTakeaways: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['title', 'content', 'timeComplexity', 'spaceComplexity', 'keyTakeaways'],
      };

      const modeInstructions =
        mode === 'hint'
          ? 'Give a crisp progressive hint nudging toward the optimal pattern without revealing full code.'
          : mode === 'explain'
            ? 'Explain the intuition, optimal algorithm steps, and key edge cases concisely.'
            : 'Compare brute-force vs optimal approach and review the student code draft statically (note: static review only, not live execution).';

      const prompt = `DSA: ${problemTitle} (${topic})\nProblem: ${problemDescription}\n${userCode && mode === 'discussion' ? `Student Code:\n${userCode}\n` : ''}Task: ${modeInstructions}`;

      const { data: raw, model, geminiMs } = await generateStructuredJson<Record<string, unknown>>({
        endpoint: '/api/ai/dsa/assist',
        prompt,
        systemInstruction:
          'You are a concise DSA interview coach. Keep content under 140 words and provide 3 short keyTakeaways. Never claim code passed automated tests.',
        responseSchema: schema,
        profile: 'fast',
        timeoutMs: 18_000,
      });

      const payload = {
        title: sanitizeString(raw.title, 160) || `${problemTitle} — ${mode}`,
        content: sanitizeString(raw.content, 4000),
        timeComplexity: sanitizeString(raw.timeComplexity, 120) || 'O(n)',
        spaceComplexity: sanitizeString(raw.spaceComplexity, 120) || 'O(1)',
        keyTakeaways: sanitizeStringList(raw.keyTakeaways, 6, 220),
      };

      if (isReusable) {
        dsaStaticCache.set(cacheKey, payload);
      }

      sendTimedJson(res, payload, {
        endpoint: '/api/ai/dsa/assist',
        model,
        cacheHit: false,
        startedAt,
        geminiMs,
      });
    } catch (err) {
      sendJsonError(res, err);
    }
  });

  // 8. Aptitude Deep AI Explanation (fast model + TTL cache)
  app.post('/api/ai/aptitude/explain', async (req: Request, res: Response) => {
    const startedAt = Date.now();
    try {
      const category = sanitizeString(req.body?.category, 60);
      const question = sanitizeString(req.body?.question, 800);
      const options = sanitizeStringList(req.body?.options, 6, 180);
      const correctAnswer = sanitizeString(req.body?.correctAnswer, 180);
      const selectedAnswer = sanitizeString(req.body?.selectedAnswer, 180);

      if (!question || !correctAnswer) {
        res.status(400).json({ error: 'Question and correct answer are required.', code: 'BAD_REQUEST', retryable: false });
        return;
      }

      const cacheKey = buildCacheKey('aptitude', [category, question, correctAnswer]);
      const cached = aptitudeExplainCache.get(cacheKey);
      if (cached) {
        sendTimedJson(res, cached, {
          endpoint: '/api/ai/aptitude/explain',
          model: 'cache',
          cacheHit: true,
          startedAt,
          geminiMs: 0,
        });
        return;
      }

      const schema = {
        type: Type.OBJECT,
        properties: {
          stepByStep: { type: Type.STRING },
          shortcutTip: { type: Type.STRING },
          commonTrap: { type: Type.STRING },
        },
        required: ['stepByStep', 'shortcutTip', 'commonTrap'],
      };

      const prompt = `Category: ${category}\nQuestion: ${question}\nOptions: ${options.join(' | ')}\nCorrect: ${correctAnswer}\nSelected: ${selectedAnswer || 'None'}\nGive a concise step-by-step solution (3-4 lines), a fast exam shortcut, and 1 common trap.`;

      const { data: raw, model, geminiMs } = await generateStructuredJson<Record<string, unknown>>({
        endpoint: '/api/ai/aptitude/explain',
        prompt,
        systemInstruction:
          'You are a concise campus aptitude coach. Return crisp, accurate JSON explanations under 120 words total.',
        responseSchema: schema,
        profile: 'fast',
        timeoutMs: 16_000,
      });

      const payload = {
        stepByStep: sanitizeString(raw.stepByStep, 2000),
        shortcutTip: sanitizeString(raw.shortcutTip, 500),
        commonTrap: sanitizeString(raw.commonTrap, 500),
      };

      aptitudeExplainCache.set(cacheKey, payload);

      sendTimedJson(res, payload, {
        endpoint: '/api/ai/aptitude/explain',
        model,
        cacheHit: false,
        startedAt,
        geminiMs,
      });
    } catch (err) {
      sendJsonError(res, err);
    }
  });

  // 9. Placement Readiness Personalized Recommendations (fast model)
  app.post('/api/ai/readiness/recommendations', async (req: Request, res: Response) => {
    const startedAt = Date.now();
    try {
      const targetRole = sanitizeString(req.body?.targetRole, 120) || 'Software Engineer';
      const overallScore = req.body?.overallScore === null ? null : clampScore(req.body?.overallScore);
      const rawCategories: unknown[] = Array.isArray(req.body?.categories)
        ? req.body.categories.slice(0, 5)
        : [];
      const categories = rawCategories.filter(isRecord);

      const schema = {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING },
          actionPlan: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                priority: { type: Type.STRING },
                area: { type: Type.STRING },
                action: { type: Type.STRING },
                impact: { type: Type.STRING },
              },
              required: ['priority', 'area', 'action', 'impact'],
            },
          },
        },
        required: ['summary', 'actionPlan'],
      };

      const breakdown = categories
        .map((c) => `${sanitizeString(c.label, 50)}: ${c.score === null ? 'Incomplete' : `${clampScore(c.score)}/100`}`)
        .join(' | ');

      const prompt = `Role: ${targetRole} | Overall: ${overallScore === null ? 'Incomplete' : `${overallScore}/100`} | Pillars: ${breakdown || 'None'}\nReturn a 2-sentence readiness summary and 4 prioritized next actions focused on incomplete or weakest pillars.`;

      const { data: raw, model, geminiMs } = await generateStructuredJson<{
        summary: string;
        actionPlan: Array<Record<string, unknown>>;
      }>({
        endpoint: '/api/ai/readiness/recommendations',
        prompt,
        systemInstruction:
          'You are a concise placement director. Return data-driven JSON coaching; keep each action and impact under 18 words.',
        responseSchema: schema,
        profile: 'fast',
        timeoutMs: 18_000,
      });

      sendTimedJson(
        res,
        {
          summary: sanitizeString(raw.summary, 1000),
          actionPlan: (Array.isArray(raw.actionPlan) ? raw.actionPlan : [])
            .filter(isRecord)
            .slice(0, 5)
            .map((item) => ({
              priority: sanitizeString(item.priority, 20) || 'High',
              area: sanitizeString(item.area, 60),
              action: sanitizeString(item.action, 300),
              impact: sanitizeString(item.impact, 200),
            })),
        },
        {
          endpoint: '/api/ai/readiness/recommendations',
          model,
          cacheHit: false,
          startedAt,
          geminiMs,
        }
      );
    } catch (err) {
      sendJsonError(res, err);
    }
  });

  // 10. AI Placement Gap Predictor Diagnosis (fast model + SSE streaming via ?stream=1)
  app.post('/api/ai/gap-predict', async (req: Request, res: Response) => {
    try {
      const targetRole = sanitizeString(req.body?.targetRole, 120) || 'Software Developer';
      const studentSkills = sanitizeStringList(req.body?.studentSkills, 30, 50);
      const requiredSkills = sanitizeStringList(req.body?.requiredSkills, 25, 50);
      const missingSkills = sanitizeStringList(req.body?.missingSkills, 20, 50);
      const rawAssessmentScores: unknown[] = Array.isArray(req.body?.assessmentScores)
        ? req.body.assessmentScores.slice(0, 5)
        : [];
      const assessmentScores = rawAssessmentScores.filter(isRecord);
      const rawPrioritizedWeaknesses: unknown[] = Array.isArray(req.body?.prioritizedWeaknesses)
        ? req.body.prioritizedWeaknesses.slice(0, 5)
        : [];
      const prioritizedWeaknesses = rawPrioritizedWeaknesses.filter(isRecord);

      const schema = {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING },
          recommendations: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                skill: { type: Type.STRING },
                priority: { type: Type.STRING },
                whyItMatters: { type: Type.STRING },
                activity: { type: Type.STRING },
                estimatedHours: { type: Type.NUMBER },
              },
              required: ['skill', 'priority', 'whyItMatters', 'activity', 'estimatedHours'],
            },
          },
        },
        required: ['summary', 'recommendations'],
      };

      const scoreSummary = assessmentScores
        .map((s) => `${sanitizeString(s.label, 40)}: ${s.score === null ? 'Unassessed' : `${clampScore(s.score)}/100`}`)
        .join(' | ');

      const weaknessSummary = prioritizedWeaknesses
        .map((w) => `[${sanitizeString(w.priority, 16)}] ${sanitizeString(w.area, 50)}: ${sanitizeString(w.reason, 160)}`)
        .join('; ');

      const prompt = `Role: ${targetRole}
Has: ${studentSkills.join(', ') || 'None'}
Required: ${requiredSkills.join(', ') || 'Core stack'}
Missing: ${missingSkills.join(', ') || 'None'}
Scores: ${scoreSummary || 'None'}
Weaknesses: ${weaknessSummary || 'None'}
Return a 2-sentence diagnosis summary and 4-5 prioritized recommendations (Critical|High|Moderate) explaining why each matters in ${targetRole} interviews, a concrete practice activity, and estimatedHours (2-24).`;

      await runStructuredOrStreamed({
        req,
        res,
        endpoint: '/api/ai/gap-predict',
        prompt,
        systemInstruction:
          'You are a concise campus placement gap analyst. Ground every recommendation strictly in the provided assessment scores and missing skills. Keep whyItMatters and activity to 1-2 crisp sentences each.',
        responseSchema: schema,
        profile: 'fast',
        timeoutMs: 22_000,
        expectedChars: 1400,
        stageLabel: `Analyzing skill gaps for ${targetRole}...`,
        transform: (raw) => {
          const recommendations = (Array.isArray(raw.recommendations) ? raw.recommendations : [])
            .filter(isRecord)
            .slice(0, 8)
            .map((item) => {
              const rawPriority = sanitizeString(item.priority, 20);
              const priority =
                rawPriority === 'Critical' || rawPriority === 'High' || rawPriority === 'Moderate'
                  ? rawPriority
                  : 'High';
              const rawHours = Number(item.estimatedHours);
              const estimatedHours = Number.isFinite(rawHours)
                ? Math.max(1, Math.min(80, Math.round(rawHours)))
                : 6;
              return {
                skill: sanitizeString(item.skill, 100) || targetRole,
                priority,
                whyItMatters: sanitizeString(item.whyItMatters, 450),
                activity: sanitizeString(item.activity, 400),
                estimatedHours,
              };
            })
            .filter((r) => r.whyItMatters.length > 0 && r.activity.length > 0);

          return {
            summary: sanitizeString(raw.summary, 1800),
            recommendations,
          };
        },
      });
    } catch (err) {
      sendJsonError(res, err);
    }
  });

  // 11. AI Adaptive Learning: Generate Next Difficulty-Calibrated Question (fast model)
  app.post('/api/ai/adaptive/next-question', async (req: Request, res: Response) => {
    const startedAt = Date.now();
    try {
      const domain = sanitizeString(req.body?.domain, 100) || 'DSA & Algorithms';
      const targetRole = sanitizeString(req.body?.targetRole, 120) || 'Software Developer';
      const difficulty = sanitizeString(req.body?.difficulty, 20);
      const safeDifficulty =
        difficulty === 'Easy' || difficulty === 'Medium' || difficulty === 'Hard'
          ? difficulty
          : 'Medium';
      const recentTopics = sanitizeStringList(req.body?.recentTopics, 8, 60);
      const misunderstoodTopics = sanitizeStringList(req.body?.misunderstoodTopics, 6, 60);
      const previousQuestions = sanitizeStringList(req.body?.previousQuestions, 8, 110);

      const schema = {
        type: Type.OBJECT,
        properties: {
          question: { type: Type.STRING },
          topic: { type: Type.STRING },
          difficulty: { type: Type.STRING },
          options: { type: Type.ARRAY, items: { type: Type.STRING } },
          correctIndex: { type: Type.NUMBER },
          explanation: { type: Type.STRING },
          remediationTip: { type: Type.STRING },
          recommendedPractice: { type: Type.STRING },
        },
        required: [
          'question',
          'topic',
          'difficulty',
          'options',
          'correctIndex',
          'explanation',
          'remediationTip',
          'recommendedPractice',
        ],
      };

      const prompt = `Generate 1 ${safeDifficulty} placement MCQ for ${domain} (${targetRole}).
Reinforce if relevant: ${misunderstoodTopics.join(', ') || 'Any core topic'}
Recent topics: ${recentTopics.join(', ') || 'None'}
Do not repeat: ${previousQuestions.join(' | ') || 'None'}
Provide 4 distinct options, 0-based correctIndex (0-3), 2-sentence explanation, 1-sentence remediationTip, and 1-sentence recommendedPractice.`;

      const { data: raw, model, geminiMs } = await generateStructuredJson<Record<string, unknown>>({
        endpoint: '/api/ai/adaptive/next-question',
        prompt,
        systemInstruction:
          'You are a fast adaptive placement assessment engine. Return one unambiguous, factually verified 4-option MCQ in compact JSON.',
        responseSchema: schema,
        profile: 'fast',
        timeoutMs: 16_000,
      });

      const questionText = sanitizeString(raw.question, 1000);
      const options = sanitizeStringList(raw.options, 4, 240);
      if (questionText.length < 8 || options.length < 4) {
        throw new AiServiceError(
          'Adaptive engine generated an incomplete question or options list. Please retry.',
          502,
          'INVALID_AI_RESPONSE',
          true
        );
      }

      const rawIdx = Number(raw.correctIndex);
      const correctIndex =
        Number.isInteger(rawIdx) && rawIdx >= 0 && rawIdx < options.length ? rawIdx : 0;

      sendTimedJson(
        res,
        {
          question: questionText,
          topic: sanitizeString(raw.topic, 80) || domain,
          difficulty: safeDifficulty,
          options,
          correctIndex,
          explanation: sanitizeString(raw.explanation, 1500),
          remediationTip: sanitizeString(raw.remediationTip, 600),
          recommendedPractice: sanitizeString(raw.recommendedPractice, 400),
        },
        {
          endpoint: '/api/ai/adaptive/next-question',
          model,
          cacheHit: false,
          startedAt,
          geminiMs,
        }
      );
    } catch (err) {
      sendJsonError(res, err);
    }
  });

  // 12. Placement Improvement Engine: Personalized Next Steps (fast model + SSE streaming via ?stream=1)
  app.post('/api/ai/improvement-plan', async (req: Request, res: Response) => {
    try {
      const targetRole = sanitizeString(req.body?.targetRole, 120) || 'Software Developer';
      const previousScore =
        req.body?.previousScore === null || req.body?.previousScore === undefined
          ? null
          : clampScore(req.body?.previousScore);
      const currentScore =
        req.body?.currentScore === null || req.body?.currentScore === undefined
          ? null
          : clampScore(req.body?.currentScore);
      const improvedAreas = sanitizeStringList(req.body?.improvedAreas, 8, 100);
      const remainingWeaknesses = sanitizeStringList(req.body?.remainingWeaknesses, 8, 120);
      const adaptiveMisunderstoodTopics = sanitizeStringList(req.body?.adaptiveMisunderstoodTopics, 8, 80);

      const schema = {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING },
          progressNarrative: { type: Type.STRING },
          nextSteps: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                category: { type: Type.STRING },
                rationale: { type: Type.STRING },
                expectedGain: { type: Type.STRING },
              },
              required: ['title', 'category', 'rationale', 'expectedGain'],
            },
          },
        },
        required: ['summary', 'progressNarrative', 'nextSteps'],
      };

      const prompt = `Placement trajectory for ${targetRole}:
Prev: ${previousScore === null ? 'None' : `${previousScore}/100`} | Now: ${currentScore === null ? 'Incomplete' : `${currentScore}/100`}
Improved: ${improvedAreas.join(', ') || 'None yet'}
Weaknesses: ${remainingWeaknesses.join(', ') || 'All >= 70'}
Missed adaptive topics: ${adaptiveMisunderstoodTopics.join(', ') || 'None'}
Return a 2-sentence summary, 2-sentence progressNarrative, and 4 high-leverage nextSteps with expectedGain.`;

      await runStructuredOrStreamed({
        req,
        res,
        endpoint: '/api/ai/improvement-plan',
        prompt,
        systemInstruction:
          'You are a concise data-driven campus placement advisor. Base guidance strictly on the provided metrics. Keep each rationale under 22 words.',
        responseSchema: schema,
        profile: 'fast',
        timeoutMs: 20_000,
        expectedChars: 1100,
        stageLabel: 'Synthesizing personalized improvement trajectory...',
        transform: (raw) => ({
          summary: sanitizeString(raw.summary, 1000),
          progressNarrative: sanitizeString(raw.progressNarrative, 1200),
          nextSteps: (Array.isArray(raw.nextSteps) ? raw.nextSteps : [])
            .filter(isRecord)
            .slice(0, 5)
            .map((step) => ({
              title: sanitizeString(step.title, 140),
              category: sanitizeString(step.category, 60) || 'General',
              rationale: sanitizeString(step.rationale, 350),
              expectedGain: sanitizeString(step.expectedGain, 160),
            })),
        }),
      });
    } catch (err) {
      sendJsonError(res, err);
    }
  });

  // Explicit JSON 404 guard for unknown /api/* routes so SPA fallback never returns HTML
  app.use('/api', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.status(404).json({
      error: 'Requested API endpoint does not exist.',
      code: 'NOT_FOUND',
      retryable: false,
    });
  });

  // Dedicated 4-argument JSON error middleware for /api/* (catches express.json SyntaxError, 413, MulterError, etc.)
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) {
      if (!res.writableEnded) res.end();
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');

    if (err instanceof multer.MulterError) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      const msg =
        err.code === 'LIMIT_FILE_SIZE'
          ? 'File exceeds the 5 MB upload limit. Please upload a smaller PDF or TXT resume.'
          : `File upload error: ${err.message}`;
      res.status(status).json({ error: msg, code: 'UPLOAD_ERROR', retryable: false });
      return;
    }

    if (isRecord(err) && err.type === 'entity.too.large') {
      res.status(413).json({
        error: 'Request payload is too large (max 1 MB). Please shorten the submitted content.',
        code: 'PAYLOAD_TOO_LARGE',
        retryable: false,
      });
      return;
    }

    if (err instanceof SyntaxError && isRecord(err) && 'body' in err) {
      res.status(400).json({
        error: 'Invalid JSON request body sent to API.',
        code: 'INVALID_JSON',
        retryable: false,
      });
      return;
    }

    sendJsonError(res, err);
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PrepMate AI server running on http://0.0.0.0:${PORT}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start PrepMate AI server:', err);
  process.exit(1);
});
