import { GoogleGenAI, ThinkingLevel } from '@google/genai';

export const FAST_GEMINI_MODEL = 'gemini-3.1-flash-lite';
export const DEEP_GEMINI_MODEL = 'gemini-4-hydrogen';

export type ModelProfile = 'fast' | 'deep';

export type AiErrorCode =
  | 'API_KEY_MISSING'
  | 'AUTH_ERROR'
  | 'QUOTA_EXCEEDED'
  | 'SERVICE_OVERLOADED'
  | 'TIMEOUT'
  | 'INVALID_AI_RESPONSE'
  | 'BAD_REQUEST'
  | 'INVALID_JSON'
  | 'PAYLOAD_TOO_LARGE'
  | 'UPLOAD_ERROR'
  | 'NOT_FOUND'
  | 'INTERNAL_ERROR';

export interface StructuredErrorBody {
  error: string;
  code: AiErrorCode;
  retryable: boolean;
}

export class AiServiceError extends Error {
  readonly status: number;
  readonly code: AiErrorCode;
  readonly retryable: boolean;

  constructor(message: string, status: number, code: AiErrorCode, retryable: boolean) {
    super(message);
    this.name = 'AiServiceError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }

  toBody(): StructuredErrorBody {
    return {
      error: this.message,
      code: this.code,
      retryable: this.retryable,
    };
  }
}

export interface AiExecutionMetrics {
  endpoint: string;
  model: string;
  cacheHit: boolean;
  streamed: boolean;
  geminiMs: number;
  processingMs: number;
  totalMs: number;
}

/**
 * Bounded in-memory TTL cache with LRU refresh semantics.
 * Used strictly for reusable, non-personalized educational content.
 */
export class TtlCache<T> {
  private readonly store = new Map<string, { value: T; expiresAt: number }>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(maxEntries = 200, ttlMs = 30 * 60 * 1000) {
    this.maxEntries = Math.max(1, maxEntries);
    this.ttlMs = Math.max(1000, ttlMs);
  }

  get(key: string, now = Date.now()): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= now) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh recency order for LRU eviction
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, now = Date.now()): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, { value, expiresAt: now + this.ttlMs });
  }

  size(): number {
    return this.store.size;
  }

  clear(): void {
    this.store.clear();
  }
}

export function buildCacheKey(namespace: string, parts: string[]): string {
  return `${namespace}::${parts.map((p) => p.trim().toLowerCase().replace(/\s+/g, ' ')).join('|')}`;
}

/**
 * Tracks temporary per-model 429/503 cooldowns and longer daily-quota lockouts
 * so requests route directly to the available model instead of hammering an
 * already daily-exhausted model or misreporting transient 503s as 429s.
 */
export class ModelHealthTracker {
  private readonly cooldownUntil = new Map<string, number>();
  private readonly dailyExhaustedUntil = new Map<string, number>();
  private readonly cooldownMs: number;
  private readonly dailyCooldownMs: number;

  constructor(cooldownMs = 45_000, dailyCooldownMs = 15 * 60 * 1000) {
    this.cooldownMs = cooldownMs;
    this.dailyCooldownMs = dailyCooldownMs;
  }

  markDegraded(model: string, now = Date.now()): void {
    this.cooldownUntil.set(model, now + this.cooldownMs);
  }

  markDailyQuotaExhausted(model: string, retryDelaySec?: number, now = Date.now()): void {
    const durationMs =
      typeof retryDelaySec === 'number' && Number.isFinite(retryDelaySec) && retryDelaySec > 60
        ? Math.min(this.dailyCooldownMs, retryDelaySec * 1000)
        : this.dailyCooldownMs;
    this.dailyExhaustedUntil.set(model, now + durationMs);
  }

  markHealthy(model: string): void {
    this.cooldownUntil.delete(model);
    this.dailyExhaustedUntil.delete(model);
  }

  reset(): void {
    this.cooldownUntil.clear();
    this.dailyExhaustedUntil.clear();
  }

  isDegraded(model: string, now = Date.now()): boolean {
    const until = this.cooldownUntil.get(model);
    if (!until) return false;
    if (until <= now) {
      this.cooldownUntil.delete(model);
      return false;
    }
    return true;
  }

  isDailyExhausted(model: string, now = Date.now()): boolean {
    const until = this.dailyExhaustedUntil.get(model);
    if (!until) return false;
    if (until <= now) {
      this.dailyExhaustedUntil.delete(model);
      return false;
    }
    return true;
  }

  selectOrder(profile: ModelProfile, now = Date.now()): Array<{ model: string; useThinkingLow: boolean }> {
    const preferred =
      profile === 'deep'
        ? [
            { model: DEEP_GEMINI_MODEL, useThinkingLow: true },
            { model: FAST_GEMINI_MODEL, useThinkingLow: false },
          ]
        : [
            { model: FAST_GEMINI_MODEL, useThinkingLow: false },
            { model: DEEP_GEMINI_MODEL, useThinkingLow: true },
          ];

    const primaryDaily = this.isDailyExhausted(preferred[0].model, now);
    const secondaryDaily = this.isDailyExhausted(preferred[1].model, now);

    // If one model has hit its daily Free Tier cap and the other has not,
    // stick strictly to the available model with transient retry instead of calling the capped model.
    if (primaryDaily && !secondaryDaily) {
      return [preferred[1], preferred[1]];
    }
    if (!primaryDaily && secondaryDaily) {
      return [preferred[0], preferred[0]];
    }

    const primaryDegraded = this.isDegraded(preferred[0].model, now);
    const secondaryDegraded = this.isDegraded(preferred[1].model, now);
    if (primaryDegraded && !secondaryDegraded) {
      return [preferred[1], preferred[0]];
    }
    return preferred;
  }
}

export const modelHealthTracker = new ModelHealthTracker(45_000, 15 * 60 * 1000);

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey: string | null = null;

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new AiServiceError(
      'GEMINI_API_KEY is not configured on the server. Please add it in Settings > Secrets.',
      503,
      'API_KEY_MISSING',
      false
    );
  }
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    modelHealthTracker.reset();
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}

/**
 * Extracts and parses a JSON object from Gemini output, safely stripping markdown
 * fences or stray wrapper text and rejecting empty or non-object payloads.
 */
export function extractAndParseJsonObject(rawText: string): Record<string, unknown> {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new AiServiceError(
      'The AI model returned an empty response. Please retry.',
      502,
      'INVALID_AI_RESPONSE',
      true
    );
  }

  const candidates: string[] = [trimmed];

  // Strip ```json ... ``` or ``` ... ``` markdown wrappers if present
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch && fenceMatch[1]) {
    candidates.push(fenceMatch[1].trim());
  }

  // Fallback: extract outermost JSON object block { ... }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        const obj = parsed as Record<string, unknown>;
        if (Object.keys(obj).length === 0) {
          throw new AiServiceError(
            'The AI model returned an incomplete empty object. Please retry.',
            502,
            'INVALID_AI_RESPONSE',
            true
          );
        }
        return obj;
      }
    } catch (err) {
      if (err instanceof AiServiceError) throw err;
      // Try next candidate
    }
  }

  throw new AiServiceError(
    'The AI model returned malformed JSON. Please retry.',
    502,
    'INVALID_AI_RESPONSE',
    true
  );
}

/**
 * Extracts clean human-readable snippet text from partial streamed JSON so
 * progressive UI previews never show raw JSON syntax brackets to students.
 */
export function extractReadableStreamPreview(partialJson: string, maxLen = 240): string {
  const matches: string[] = [];
  const regex = /"(?:summary|title|educationAnalysis|progressNarrative|whyItMatters|weeklyTarget)"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(partialJson)) !== null) {
    const unescaped = match[1]
      .replace(/\\n/g, ' ')
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\')
      .trim();
    if (unescaped.length >= 6) {
      matches.push(unescaped);
    }
  }
  if (matches.length === 0) return '';
  const latest = matches[matches.length - 1];
  return latest.length > maxLen ? `${latest.slice(0, maxLen - 1)}…` : latest;
}

export function extractRawErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string } };
    if (parsed?.error?.message) {
      return parsed.error.message;
    }
  } catch {
    // Plain text message
  }
  return raw || 'An unexpected AI service error occurred.';
}

export interface DailyQuotaInfo {
  isDailyQuota: boolean;
  retryDelaySec?: number;
}

/**
 * Inspects a raw Gemini SDK error to distinguish short per-minute rate limits
 * from exhausted daily Free Tier quotas (e.g. 20 req/day with multi-hour retryDelay).
 */
export function detectDailyQuotaInfo(err: unknown): DailyQuotaInfo {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  let retryDelaySec: number | undefined;
  const retryJsonMatch = raw.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  if (retryJsonMatch) {
    retryDelaySec = Math.ceil(Number(retryJsonMatch[1]));
  } else {
    const retryTextMatch = raw.match(/retry in\s+(\d+(?:\.\d+)?)s/i);
    if (retryTextMatch) {
      retryDelaySec = Math.ceil(Number(retryTextMatch[1]));
    }
  }

  const hasDailyMarker =
    lower.includes('perday') ||
    lower.includes('per_day') ||
    lower.includes('requests per day') ||
    lower.includes('daily limit') ||
    (lower.includes('freetier') && lower.includes('quota')) ||
    (typeof retryDelaySec === 'number' && retryDelaySec > 120);

  return {
    isDailyQuota: hasDailyMarker,
    retryDelaySec,
  };
}

export function classifyAiError(err: unknown): AiServiceError {
  if (err instanceof AiServiceError) {
    return err;
  }

  const rawMsg = extractRawErrorMessage(err);
  const lower = rawMsg.toLowerCase();
  const statusHint =
    typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status: unknown }).status === 'number'
      ? (err as { status: number }).status
      : undefined;

  if (lower.includes('gemini_api_key')) {
    return new AiServiceError(
      'GEMINI_API_KEY is not configured on the server. Please add it in Settings > Secrets.',
      503,
      'API_KEY_MISSING',
      false
    );
  }

  if (
    statusHint === 403 ||
    statusHint === 401 ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied')
  ) {
    return new AiServiceError(
      'Gemini API authentication failed. Please verify the configured API key.',
      403,
      'AUTH_ERROR',
      false
    );
  }

  if (
    statusHint === 429 ||
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit')
  ) {
    const dailyInfo = detectDailyQuotaInfo(err);
    return new AiServiceError(
      dailyInfo.isDailyQuota
        ? 'Daily free-tier AI quota for this model has been reached. Please retry shortly or check your API quota.'
        : 'AI service rate limit or quota reached. Please wait a few seconds and retry.',
      429,
      'QUOTA_EXCEEDED',
      true
    );
  }

  if (
    statusHint === 503 ||
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded')
  ) {
    return new AiServiceError(
      'Gemini AI is temporarily experiencing high demand. Please retry in a few seconds.',
      503,
      'SERVICE_OVERLOADED',
      true
    );
  }

  if (
    statusHint === 504 ||
    statusHint === 408 ||
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    lower.includes('abort')
  ) {
    return new AiServiceError(
      'The AI request timed out before finishing. Please retry.',
      504,
      'TIMEOUT',
      true
    );
  }

  if (
    lower.includes('malformed json') ||
    lower.includes('empty response') ||
    lower.includes('unexpected token') ||
    lower.includes('json')
  ) {
    return new AiServiceError(
      'The AI model returned an incomplete response. Please retry.',
      502,
      'INVALID_AI_RESPONSE',
      true
    );
  }

  return new AiServiceError(
    rawMsg.length <= 240 ? rawMsg : 'The AI service encountered an unexpected error. Please retry.',
    500,
    'INTERNAL_ERROR',
    true
  );
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new AiServiceError(`${label} timed out after ${Math.round(timeoutMs / 1000)}s.`, 504, 'TIMEOUT', true));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export interface GenerateOptions {
  endpoint: string;
  prompt: string;
  systemInstruction: string;
  responseSchema: Record<string, unknown>;
  profile?: ModelProfile;
  timeoutMs?: number;
}

export interface GenerateResult<T> {
  data: T;
  model: string;
  geminiMs: number;
}

export async function generateStructuredJson<T extends Record<string, unknown>>(
  options: GenerateOptions
): Promise<GenerateResult<T>> {
  const ai = getGeminiClient();
  const profile = options.profile ?? 'fast';
  const timeoutMs = options.timeoutMs ?? (profile === 'deep' ? 28_000 : 18_000);
  const attempts = modelHealthTracker.selectOrder(profile);

  let lastError: AiServiceError | null = null;
  let firstTransientOverload: AiServiceError | null = null;
  let totalGeminiMs = 0;

  for (let i = 0; i < attempts.length; i++) {
    const { model, useThinkingLow } = attempts[i];
    const t0 = Date.now();
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model,
          contents: options.prompt,
          config: {
            systemInstruction: options.systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: options.responseSchema,
            ...(useThinkingLow ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
          },
        }),
        timeoutMs,
        `Gemini ${model}`
      );

      const elapsed = Date.now() - t0;
      totalGeminiMs += elapsed;

      const parsed = extractAndParseJsonObject(response.text ?? '');
      modelHealthTracker.markHealthy(model);
      return {
        data: parsed as T,
        model,
        geminiMs: totalGeminiMs,
      };
    } catch (err) {
      totalGeminiMs += Date.now() - t0;
      const classified = classifyAiError(err);
      lastError = classified;

      if (classified.code === 'QUOTA_EXCEEDED') {
        const dailyInfo = detectDailyQuotaInfo(err);
        if (dailyInfo.isDailyQuota) {
          modelHealthTracker.markDailyQuotaExhausted(model, dailyInfo.retryDelaySec);
        } else {
          modelHealthTracker.markDegraded(model);
        }
      } else if (classified.code === 'SERVICE_OVERLOADED') {
        if (!firstTransientOverload) {
          firstTransientOverload = classified;
        }
        modelHealthTracker.markDegraded(model);
      }

      if (!classified.retryable || i === attempts.length - 1) {
        break;
      }

      const backoffMs = Math.min(1000, 450 * (i + 1));
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
  }

  if (lastError?.code === 'QUOTA_EXCEEDED' && firstTransientOverload) {
    throw firstTransientOverload;
  }

  throw lastError ?? new AiServiceError('Gemini API request failed.', 500, 'INTERNAL_ERROR', true);
}

export interface StreamGenerateOptions extends GenerateOptions {
  onChunk?: (info: { chars: number; preview: string; model: string }) => void;
}

export async function streamStructuredJson<T extends Record<string, unknown>>(
  options: StreamGenerateOptions
): Promise<GenerateResult<T>> {
  const ai = getGeminiClient();
  const profile = options.profile ?? 'fast';
  const timeoutMs = options.timeoutMs ?? (profile === 'deep' ? 32_000 : 22_000);
  const attempts = modelHealthTracker.selectOrder(profile);

  let lastError: AiServiceError | null = null;
  let firstTransientOverload: AiServiceError | null = null;
  let totalGeminiMs = 0;

  for (let i = 0; i < attempts.length; i++) {
    const { model, useThinkingLow } = attempts[i];
    const t0 = Date.now();
    let accumulated = '';
    let lastPreview = '';

    try {
      const stream = await withTimeout(
        ai.models.generateContentStream({
          model,
          contents: options.prompt,
          config: {
            systemInstruction: options.systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: options.responseSchema,
            ...(useThinkingLow ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
          },
        }),
        timeoutMs,
        `Gemini stream ${model}`
      );

      const deadline = Date.now() + timeoutMs;
      for await (const chunk of stream) {
        if (Date.now() > deadline) {
          throw new AiServiceError(`Gemini stream ${model} timed out.`, 504, 'TIMEOUT', true);
        }
        const piece = chunk.text ?? '';
        if (!piece) continue;
        accumulated += piece;
        const preview = extractReadableStreamPreview(accumulated);
        if (preview !== lastPreview || accumulated.length % 120 < piece.length) {
          lastPreview = preview;
          options.onChunk?.({ chars: accumulated.length, preview, model });
        }
      }

      totalGeminiMs += Date.now() - t0;
      const parsed = extractAndParseJsonObject(accumulated);
      modelHealthTracker.markHealthy(model);
      return {
        data: parsed as T,
        model,
        geminiMs: totalGeminiMs,
      };
    } catch (err) {
      totalGeminiMs += Date.now() - t0;
      const classified = classifyAiError(err);
      lastError = classified;

      if (classified.code === 'QUOTA_EXCEEDED') {
        const dailyInfo = detectDailyQuotaInfo(err);
        if (dailyInfo.isDailyQuota) {
          modelHealthTracker.markDailyQuotaExhausted(model, dailyInfo.retryDelaySec);
        } else {
          modelHealthTracker.markDegraded(model);
        }
      } else if (classified.code === 'SERVICE_OVERLOADED') {
        if (!firstTransientOverload) {
          firstTransientOverload = classified;
        }
        modelHealthTracker.markDegraded(model);
      }

      if (!classified.retryable || i === attempts.length - 1) {
        break;
      }

      const backoffMs = Math.min(1000, 450 * (i + 1));
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
  }

  if (lastError?.code === 'QUOTA_EXCEEDED' && firstTransientOverload) {
    throw firstTransientOverload;
  }

  throw lastError ?? new AiServiceError('Gemini streaming request failed.', 500, 'INTERNAL_ERROR', true);
}

export function logAiTiming(metrics: AiExecutionMetrics): void {
  console.log(
    `[PrepMate AI Timing] ${metrics.endpoint} | model=${metrics.model} | cache=${metrics.cacheHit ? 'HIT' : 'MISS'} | stream=${metrics.streamed} | gemini=${metrics.geminiMs}ms | proc=${metrics.processingMs}ms | total=${metrics.totalMs}ms`
  );
}
