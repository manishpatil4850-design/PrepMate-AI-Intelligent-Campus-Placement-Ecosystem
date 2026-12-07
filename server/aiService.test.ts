import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AiServiceError,
  DEEP_GEMINI_MODEL,
  FAST_GEMINI_MODEL,
  ModelHealthTracker,
  TtlCache,
  buildCacheKey,
  classifyAiError,
  detectDailyQuotaInfo,
  extractAndParseJsonObject,
  extractReadableStreamPreview,
  generateStructuredJson,
  normalizeApiKey,
  streamStructuredJson,
} from './aiService';

describe('TtlCache', () => {
  it('returns cached values before expiry and expires after TTL', () => {
    const cache = new TtlCache<string>(3, 1000);
    cache.set('k1', 'v1', 100);
    assert.equal(cache.get('k1', 500), 'v1');
    assert.equal(cache.get('k1', 1101), undefined);
  });

  it('evicts least-recently-used entry when maxEntries exceeded', () => {
    const cache = new TtlCache<string>(2, 10_000);
    cache.set('a', '1', 100);
    cache.set('b', '2', 100);
    // Touch 'a' so 'b' becomes oldest
    assert.equal(cache.get('a', 200), '1');
    cache.set('c', '3', 300);
    assert.equal(cache.get('b', 400), undefined);
    assert.equal(cache.get('a', 400), '1');
    assert.equal(cache.get('c', 400), '3');
  });

  it('normalizes cache keys consistently', () => {
    const k1 = buildCacheKey('dsa', ['Hint', 'Two   Sum', 'Arrays']);
    const k2 = buildCacheKey('dsa', ['hint', 'two sum', 'arrays']);
    assert.equal(k1, k2);
  });
});

describe('ModelHealthTracker', () => {
  it('routes directly to alternate model when primary is in cooldown', () => {
    const tracker = new ModelHealthTracker(30_000);
    assert.equal(tracker.selectOrder('deep', 1000)[0].model, DEEP_GEMINI_MODEL);
    assert.equal(tracker.selectOrder('fast', 1000)[0].model, FAST_GEMINI_MODEL);

    tracker.markDegraded(DEEP_GEMINI_MODEL, 1000);
    assert.notEqual(tracker.selectOrder('deep', 5000)[0].model, DEEP_GEMINI_MODEL);
    assert.equal(
      tracker.selectOrder('deep', 5000, [DEEP_GEMINI_MODEL, FAST_GEMINI_MODEL])[0].model,
      FAST_GEMINI_MODEL
    );

    // Cooldown expires after 30s
    assert.equal(tracker.selectOrder('deep', 32_000)[0].model, DEEP_GEMINI_MODEL);
  });

  it('skips daily-exhausted model for both fast and deep profiles until lockout expires or reset', () => {
    const tracker = new ModelHealthTracker(30_000, 10 * 60 * 1000);
    tracker.markDailyQuotaExhausted(DEEP_GEMINI_MODEL, 59_431, 1_000);

    const fastOrder = tracker.selectOrder('fast', 2_000, [FAST_GEMINI_MODEL, DEEP_GEMINI_MODEL]);
    assert.deepEqual(
      fastOrder.map((entry) => entry.model),
      [FAST_GEMINI_MODEL, FAST_GEMINI_MODEL]
    );

    const deepOrder = tracker.selectOrder('deep', 2_000, [DEEP_GEMINI_MODEL, FAST_GEMINI_MODEL]);
    assert.deepEqual(
      deepOrder.map((entry) => entry.model),
      [FAST_GEMINI_MODEL, FAST_GEMINI_MODEL]
    );

    tracker.reset();
    assert.equal(tracker.selectOrder('deep', 2_000)[0].model, DEEP_GEMINI_MODEL);
  });

  it('skips unavailable (404) models cleanly across multi-model failover chains', () => {
    const tracker = new ModelHealthTracker(30_000, 10 * 60 * 1000, 60 * 60 * 1000);
    tracker.markUnavailable('gemini-4-hydrogen', 1000);
    const order = tracker.selectOrder('deep', 2000, ['gemini-4-hydrogen', 'gemini-3.7-flash', 'gemini-2.5-flash']);
    assert.deepEqual(
      order.map((e) => e.model),
      ['gemini-3.7-flash', 'gemini-2.5-flash']
    );
  });
});

describe('extractAndParseJsonObject', () => {
  it('parses clean JSON objects', () => {
    const parsed = extractAndParseJsonObject('{"overallScore": 84, "summary": "Strong"}');
    assert.equal(parsed.overallScore, 84);
  });

  it('strips markdown code fences around JSON', () => {
    const parsed = extractAndParseJsonObject('```json\n{"ok": true, "title": "Hint"}\n```');
    assert.equal(parsed.ok, true);
  });

  it('recovers outermost JSON object from prose-wrapped responses', () => {
    const parsed = extractAndParseJsonObject('Here is the JSON:\n{"score": 78}\nDone.');
    assert.equal(parsed.score, 78);
  });

  it('rejects empty, array, or malformed responses with AiServiceError', () => {
    assert.throws(() => extractAndParseJsonObject('   '), AiServiceError);
    assert.throws(() => extractAndParseJsonObject('[1,2,3]'), AiServiceError);
    assert.throws(() => extractAndParseJsonObject('{}'), AiServiceError);
    assert.throws(() => extractAndParseJsonObject('not json at all'), AiServiceError);
  });
});

describe('extractReadableStreamPreview', () => {
  it('extracts human-readable summary fields without exposing raw JSON syntax', () => {
    const chunk = '{"overallScore": 80, "summary": "Strong React foundation with clear backend gaps."';
    assert.equal(
      extractReadableStreamPreview(chunk),
      'Strong React foundation with clear backend gaps.'
    );
  });
});

describe('detectDailyQuotaInfo', () => {
  it('detects daily Free Tier quota exhaustion with multi-hour retryDelay', () => {
    const freeTierErr = new Error(
      '{"error":{"code":429,"message":"You exceeded your current quota","status":"RESOURCE_EXHAUSTED","details":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"},{"retryDelay":"59431s"}]}}'
    );
    const info = detectDailyQuotaInfo(freeTierErr);
    assert.equal(info.isDailyQuota, true);
    assert.equal(info.retryDelaySec, 59431);
  });

  it('does not misclassify short per-minute rate limits as daily exhaustion', () => {
    const rpmErr = new Error('{"error":{"code":429,"message":"Rate limit exceeded, retry in 12s"}}');
    const info = detectDailyQuotaInfo(rpmErr);
    assert.equal(info.isDailyQuota, false);
    assert.equal(info.retryDelaySec, 12);
  });
});

describe('classifyAiError', () => {
  it('maps quota, overload, auth, and timeout errors to accurate status codes', () => {
    const quota = classifyAiError(new Error('{"error":{"code":429,"message":"RESOURCE_EXHAUSTED quota"}}'));
    assert.equal(quota.status, 429);
    assert.equal(quota.code, 'QUOTA_EXCEEDED');
    assert.equal(quota.retryable, true);

    const overload = classifyAiError(new Error('503 UNAVAILABLE high demand'));
    assert.equal(overload.status, 503);
    assert.equal(overload.code, 'SERVICE_OVERLOADED');
    assert.equal(overload.retryable, true);

    const auth = classifyAiError(new Error('403 API_KEY_INVALID'));
    assert.equal(auth.status, 403);
    assert.equal(auth.code, 'AUTH_ERROR');
    assert.equal(auth.retryable, false);

    const timeout = classifyAiError(new Error('Request timed out after 20s'));
    assert.equal(timeout.status, 504);
    assert.equal(timeout.code, 'TIMEOUT');

    const notFound = classifyAiError(new Error('404 models/gemini-x is not found'));
    assert.equal(notFound.status, 503);
    assert.equal(notFound.code, 'MODEL_UNAVAILABLE');
    assert.equal(notFound.retryable, true);

    const invalidArg = classifyAiError({ status: 400, message: 'Thinking level is not supported for this model' });
    assert.equal(invalidArg.status, 503);
    assert.equal(invalidArg.code, 'MODEL_UNAVAILABLE');
    assert.equal(invalidArg.retryable, true);

    const expiredKey = classifyAiError(new Error('400 API_KEY_EXPIRED'));
    assert.equal(expiredKey.status, 403);
    assert.equal(expiredKey.code, 'AUTH_ERROR');
    assert.equal(expiredKey.retryable, false);

    const netErr = classifyAiError(new Error('TypeError: fetch failed ECONNRESET'));
    assert.equal(netErr.status, 503);
    assert.equal(netErr.code, 'SERVICE_OVERLOADED');
    assert.equal(netErr.retryable, true);

    assert.equal(normalizeApiKey('  "AIzaSyTestKey\\n"  '), 'AIzaSyTestKey\\n');
    assert.equal(normalizeApiKey('  "AIzaSyTestKey"\n'), 'AIzaSyTestKey');
  });
});

describe('generateStructuredJson and streamStructuredJson failover', () => {
  it('fails over across 429, 503, and invalid payload responses to a healthy model', async () => {
    const tracker = new ModelHealthTracker(30_000, 60_000, 60_000);
    const calledModels: string[] = [];

    const mockClient = {
      models: {
        async generateContent(args: Record<string, unknown>) {
          const model = String(args.model);
          calledModels.push(model);
          if (calledModels.length === 1) {
            throw new Error('429 RESOURCE_EXHAUSTED quota exceeded');
          }
          if (calledModels.length === 2) {
            throw new Error('503 UNAVAILABLE overloaded');
          }
          if (calledModels.length === 3) {
            return { text: '{"incomplete": true}' };
          }
          return { text: '{"ok": true, "score": 91}' };
        },
        async generateContentStream() {
          throw new Error('not used');
        },
      },
    };

    const result = await generateStructuredJson<{ ok: boolean; score: number }>({
      endpoint: '/test',
      prompt: 'test',
      systemInstruction: 'test',
      responseSchema: {},
      profile: 'fast',
      client: mockClient,
      tracker,
      validate: (obj) => typeof obj.score === 'number',
    });

    assert.equal(result.data.score, 91);
    assert.equal(calledModels.length, 4);
  });

  it('streams chunks and fails over when initial stream hits 503', async () => {
    const tracker = new ModelHealthTracker(30_000, 60_000, 60_000);
    let attempts = 0;

    const mockClient = {
      models: {
        async generateContent() {
          throw new Error('not used');
        },
        async generateContentStream() {
          attempts++;
          if (attempts === 1) {
            throw new Error('503 UNAVAILABLE high demand');
          }
          return (async function* () {
            yield { text: '{"summary": "Great progress ' };
            yield { text: 'across DSA.", "score": 85}' };
          })();
        },
      },
    };

    const previews: string[] = [];
    const res = await streamStructuredJson<{ summary: string; score: number }>({
      endpoint: '/test-stream',
      prompt: 'test',
      systemInstruction: 'test',
      responseSchema: {},
      profile: 'deep',
      client: mockClient,
      tracker,
      onChunk: (info) => previews.push(info.preview),
    });

    assert.equal(attempts, 2);
    assert.equal(res.data.score, 85);
    assert.ok(previews.length >= 1);
  });

  it('enforces stream timeout when async iterator stalls', async () => {
    const tracker = new ModelHealthTracker(30_000, 60_000, 60_000);
    const mockClient = {
      models: {
        async generateContent() {
          throw new Error('not used');
        },
        async generateContentStream() {
          return {
            [Symbol.asyncIterator]() {
              return {
                next() {
                  return new Promise<{ value?: { text?: string }; done?: boolean }>(() => {
                    // Intentionally never resolves to simulate stalled stream
                  });
                },
              };
            },
          } as AsyncIterable<{ text?: string }>;
        },
      },
    };

    await assert.rejects(
      () =>
        streamStructuredJson({
          endpoint: '/test-stall',
          prompt: 'test',
          systemInstruction: 'test',
          responseSchema: {},
          profile: 'fast',
          timeoutMs: 80,
          client: mockClient,
          tracker,
        }),
      (err: unknown) => err instanceof AiServiceError && err.code === 'TIMEOUT'
    );
  });
});
