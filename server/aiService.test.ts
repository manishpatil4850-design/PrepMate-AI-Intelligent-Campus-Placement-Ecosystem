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
    assert.equal(tracker.selectOrder('deep', 5000)[0].model, FAST_GEMINI_MODEL);

    // Cooldown expires after 30s
    assert.equal(tracker.selectOrder('deep', 32_000)[0].model, DEEP_GEMINI_MODEL);
  });

  it('skips daily-exhausted model for both fast and deep profiles until lockout expires or reset', () => {
    const tracker = new ModelHealthTracker(30_000, 10 * 60 * 1000);
    tracker.markDailyQuotaExhausted(DEEP_GEMINI_MODEL, 59_431, 1_000);

    const fastOrder = tracker.selectOrder('fast', 2_000);
    assert.deepEqual(
      fastOrder.map((entry) => entry.model),
      [FAST_GEMINI_MODEL, FAST_GEMINI_MODEL]
    );

    const deepOrder = tracker.selectOrder('deep', 2_000);
    assert.deepEqual(
      deepOrder.map((entry) => entry.model),
      [FAST_GEMINI_MODEL, FAST_GEMINI_MODEL]
    );

    tracker.reset();
    assert.equal(tracker.selectOrder('deep', 2_000)[0].model, DEEP_GEMINI_MODEL);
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
  });
});
