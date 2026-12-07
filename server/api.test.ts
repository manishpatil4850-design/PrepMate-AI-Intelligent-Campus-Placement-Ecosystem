import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import fs from 'node:fs';
import path from 'node:path';

process.env.PREPMATE_SKIP_LISTEN = '1';

const { createApp, SlidingWindowRateLimiter } = await import('../server');
const { createVercelHandler, normalizeVercelApiUrl } = await import('../server/vercelHandler');
const { modelHealthTracker } = await import('./aiService');

async function requestJson(
  server: http.Server,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {}
): Promise<{ status: number; headers: http.IncomingHttpHeaders; rawText: string; json: Record<string, unknown> | null }> {
  const addr = server.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${addr.port}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const rawText = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    json = null;
  }
  const outHeaders: http.IncomingHttpHeaders = {};
  res.headers.forEach((v, k) => {
    outHeaders[k] = v;
  });
  return { status: res.status, headers: outHeaders, rawText, json };
}

describe('PrepMate AI Express API integration', () => {
  beforeEach(() => {
    modelHealthTracker.reset();
  });

  it('serves /api/health and returns JSON 404 for unknown /api/* paths', async () => {
    const app = await createApp({ skipVite: true, rateLimiter: new SlidingWindowRateLimiter(100, 60_000) });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const health = await requestJson(server, 'GET', '/api/health');
      assert.equal(health.status, 200);
      assert.equal(health.json?.status, 'ok');
      assert.equal(health.headers['x-content-type-options'], 'nosniff');

      const missing = await requestJson(server, 'GET', '/api/does-not-exist');
      assert.equal(missing.status, 404);
      assert.equal(missing.json?.code, 'NOT_FOUND');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('caches identical resume analyses and returns X-AI-Cache HIT on repeat request', async () => {
    let calls = 0;
    const mockClient = {
      models: {
        async generateContent() {
          calls++;
          return {
            text: JSON.stringify({
              overallScore: 84,
              atsScore: 81,
              identifiedSkills: ['React', 'TypeScript', 'Node.js'],
              educationAnalysis: 'Strong B.Tech CS foundation.',
              experienceAnalysis: 'Built internship dashboard.',
              projectAnalysis: 'Quantified API latency reduction.',
              strengths: ['Clean TypeScript stack'],
              weaknesses: ['Missing Docker'],
              missingKeywords: ['Docker', 'CI/CD'],
              improvementSuggestions: ['Add unit test coverage metrics'],
              recommendedSkills: ['Docker'],
            }),
          };
        },
        async generateContentStream() {
          throw new Error('not used');
        },
      },
    };

    const app = await createApp({
      aiClient: mockClient,
      skipVite: true,
      rateLimiter: new SlidingWindowRateLimiter(100, 60_000),
    });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const payload = {
        targetRole: 'Full Stack Developer',
        resumeText: 'B.Tech Computer Science student experienced in React, TypeScript, Node.js, and PostgreSQL.',
      };

      const first = await requestJson(server, 'POST', '/api/ai/resume-analyze', payload);
      assert.equal(first.status, 200);
      assert.equal(first.headers['x-ai-cache'], 'MISS');
      assert.equal(first.json?.overallScore, 84);
      assert.equal(calls, 1);

      const second = await requestJson(server, 'POST', '/api/ai/resume-analyze', payload);
      assert.equal(second.status, 200);
      assert.equal(second.headers['x-ai-cache'], 'HIT');
      assert.equal(second.json?.overallScore, 84);
      assert.equal(calls, 1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('evaluates mock interview answer with follow-up and technical/communication weaknesses after 503 failover', async () => {
    let attempt = 0;
    const mockClient = {
      models: {
        async generateContent() {
          attempt++;
          if (attempt === 1) {
            throw new Error('503 UNAVAILABLE');
          }
          return {
            text: JSON.stringify({
              score: 76,
              technicalScore: 78,
              relevanceScore: 80,
              communicationScore: 72,
              feedback: 'Good overview of Redis caching, though eviction policy was omitted.',
              suggestions: ['Explain TTL and LRU eviction trade-offs'],
              idealAnswerSummary: 'Use cache-aside with bounded TTL and stampede protection.',
              technicalWeaknesses: ['Did not mention cache invalidation strategy'],
              communicationWeaknesses: ['Missing concrete latency metrics'],
              followUpQuestion: 'How would you prevent a cache stampede when a hot key expires?',
              followUpFocus: 'System Trade-offs',
            }),
          };
        },
        async generateContentStream() {
          throw new Error('not used');
        },
      },
    };

    const app = await createApp({
      aiClient: mockClient,
      skipVite: true,
      rateLimiter: new SlidingWindowRateLimiter(100, 60_000),
    });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const res = await requestJson(server, 'POST', '/api/ai/interview/evaluate', {
        jobRole: 'Backend Developer',
        interviewType: 'Technical',
        difficulty: 'Medium',
        question: 'How would you design caching for a high-read API?',
        answer: 'I would place Redis in front of PostgreSQL to cache frequent read queries.',
      });
      assert.equal(res.status, 200);
      assert.equal(attempt, 2);
      assert.equal(res.json?.followUpFocus, 'System Trade-offs');
      assert.deepEqual(res.json?.technicalWeaknesses, ['Did not mention cache invalidation strategy']);
      assert.deepEqual(res.json?.communicationWeaknesses, ['Missing concrete latency metrics']);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('rejects duplicate adaptive MCQ options and retries with fallback model', async () => {
    let calls = 0;
    const mockClient = {
      models: {
        async generateContent() {
          calls++;
          if (calls === 1) {
            return {
              text: JSON.stringify({
                question: 'What is the time complexity of binary search?',
                topic: 'Searching',
                difficulty: 'Easy',
                options: ['O(log n)', 'O(log n)', 'O(n)', 'O(1)'],
                correctIndex: 0,
                explanation: 'Halves search space.',
                remediationTip: 'Divide by 2.',
                recommendedPractice: 'Binary search drills.',
              }),
            };
          }
          return {
            text: JSON.stringify({
              question: 'What is the time complexity of binary search on a sorted array?',
              topic: 'Searching',
              difficulty: 'Easy',
              options: ['O(1)', 'O(log n)', 'O(n)', 'O(n log n)'],
              correctIndex: 1,
              explanation: 'Each step halves the remaining search space.',
              remediationTip: 'Remember logarithmic halving.',
              recommendedPractice: 'Solve 3 binary search variations.',
            }),
          };
        },
        async generateContentStream() {
          throw new Error('not used');
        },
      },
    };

    const app = await createApp({
      aiClient: mockClient,
      skipVite: true,
      rateLimiter: new SlidingWindowRateLimiter(100, 60_000),
    });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const res = await requestJson(server, 'POST', '/api/ai/adaptive/next-question', {
        domain: 'DSA & Algorithms',
        targetRole: 'Software Developer',
        difficulty: 'Easy',
        recentTopics: [],
        misunderstoodTopics: [],
        previousQuestions: [],
      });
      assert.equal(res.status, 200);
      assert.equal(calls, 2);
      assert.equal(res.json?.correctIndex, 1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('enforces per-IP rate limiting with structured 429 error', async () => {
    const app = await createApp({
      skipVite: true,
      rateLimiter: new SlidingWindowRateLimiter(1, 60_000),
    });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const first = await requestJson(server, 'POST', '/api/ai/resume-analyze', {
        resumeText: 'short',
        targetRole: 'Software Developer',
      });
      assert.equal(first.status, 400);

      const second = await requestJson(server, 'POST', '/api/ai/resume-analyze', {
        resumeText: 'short',
        targetRole: 'Software Developer',
      });
      assert.equal(second.status, 429);
      assert.equal(second.json?.code, 'QUOTA_EXCEEDED');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('normalizes Vercel rewrite paths and serves AI routes & SSE streams via api/index.ts handler', async () => {
    assert.equal(normalizeVercelApiUrl('/api/index?__prepmate_path=health'), '/api/health');
    assert.equal(
      normalizeVercelApiUrl('/api/index?__prepmate_path=ai/resume-analyze&stream=1'),
      '/api/ai/resume-analyze?stream=1'
    );
    assert.equal(
      normalizeVercelApiUrl('/api/ai/interview/questions?__prepmate_path=ai/interview/questions'),
      '/api/ai/interview/questions'
    );

    const mockClient = {
      models: {
        async generateContent() {
          return {
            text: JSON.stringify({
              questions: [
                {
                  question: 'Explain event loop phases in Node.js.',
                  focusArea: 'Technical',
                  expectedKeyPoints: ['Timers', 'Poll', 'Microtasks'],
                },
              ],
            }),
          };
        },
        async generateContentStream() {
          return (async function* () {
            yield {
              text: JSON.stringify({
                overallScore: 86,
                atsScore: 84,
                identifiedSkills: ['React', 'TypeScript'],
                educationAnalysis: 'Strong CS foundation.',
                experienceAnalysis: 'Solid internship.',
                projectAnalysis: 'Measurable impact.',
                strengths: ['Clear metrics'],
                weaknesses: ['Add Docker'],
                missingKeywords: ['Docker'],
                improvementSuggestions: ['Add CI/CD details'],
                recommendedSkills: ['Docker'],
              }),
            };
          })();
        },
      },
    };

    const handler = createVercelHandler({
      aiClient: mockClient,
      rateLimiter: new SlidingWindowRateLimiter(100, 60_000),
    });
    const server = http.createServer((req, res) => {
      void handler(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const health = await requestJson(server, 'GET', '/api/index?__prepmate_path=health');
      assert.equal(health.status, 200);
      assert.equal(health.json?.status, 'ok');

      const questions = await requestJson(
        server,
        'POST',
        '/api/index?__prepmate_path=ai/interview/questions',
        {
          jobRole: 'Backend Developer',
          difficulty: 'Medium',
          interviewType: 'Technical',
          questionCount: 3,
        }
      );
      assert.equal(questions.status, 200);
      assert.equal(Array.isArray(questions.json?.questions), true);

      const addr = server.address() as AddressInfo;
      const sseRes = await fetch(
        `http://127.0.0.1:${addr.port}/api/index?__prepmate_path=ai/resume-analyze&stream=1`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetRole: 'Full Stack Developer',
            resumeText: 'B.Tech CS candidate skilled in React, TypeScript, Node.js, and Firebase.',
          }),
        }
      );
      const sseBody = await sseRes.text();
      assert.equal(sseRes.status, 200);
      assert.match(sseRes.headers.get('content-type') ?? '', /text\/event-stream/);
      assert.match(sseBody, /event: result/);
      assert.match(sseBody, /"overallScore":86/);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('generated api/index.js bundles local server modules without .ts imports and serves live requests', async () => {
    const bundlePath = path.resolve(process.cwd(), 'api/index.js');
    assert.equal(fs.existsSync(bundlePath), true, 'api/index.js bundle must exist (run npm run build:api)');
    const bundleSource = fs.readFileSync(bundlePath, 'utf8');

    // Verify no local TypeScript import statements remain, local server modules are inlined, and dynamic unpdf is preserved
    assert.doesNotMatch(bundleSource, /from\s+["'][^"']*\.ts["']/);
    assert.doesNotMatch(bundleSource, /import\s*\(["'][^"']*\.ts["']\)/);
    assert.match(bundleSource, /createApiApp/);
    assert.match(bundleSource, /generateStructuredJson/);
    assert.match(bundleSource, /import\(["']unpdf["']\)/);

    const bundledModule = await import('../api/index.js');
    const defaultHandler = bundledModule.default as (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void>;
    assert.equal(typeof defaultHandler, 'function');

    const server = http.createServer((req, res) => {
      void defaultHandler(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const health = await requestJson(server, 'GET', '/api/index?__prepmate_path=health');
      assert.equal(health.status, 200);
      assert.equal(health.json?.status, 'ok');

      const missing = await requestJson(server, 'GET', '/api/index?__prepmate_path=unknown-route');
      assert.equal(missing.status, 404);
      assert.equal(missing.json?.code, 'NOT_FOUND');

      // Without GEMINI_API_KEY, AI route returns structured 503 JSON (not crash 500)
      const prevKey = process.env.GEMINI_API_KEY;
      delete process.env.GEMINI_API_KEY;
      try {
        const aiRes = await requestJson(server, 'POST', '/api/index?__prepmate_path=ai/interview/questions', {
          jobRole: 'Software Developer',
          difficulty: 'Medium',
          interviewType: 'Technical',
          questionCount: 3,
        });
        assert.equal(aiRes.status, 503);
        assert.equal(aiRes.json?.code, 'API_KEY_MISSING');
      } finally {
        if (prevKey !== undefined) {
          process.env.GEMINI_API_KEY = prevKey;
        }
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

