import { createHash } from 'node:crypto';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

export const FAST_GEMINI_MODEL = 'gemini-3.1-flash-lite';
export const DEEP_GEMINI_MODEL = 'gemini-4-hydrogen';

const DEFAULT_DEEP_FAILOVER_CHAIN = [
  DEEP_GEMINI_MODEL,
  'gemini-3.1-pro-preview',
  'gemini-3.7-flash',
  'gemini-2.5-flash',
  FAST_GEMINI_MODEL,
];

const DEFAULT_FAST_FAILOVER_CHAIN = [
  FAST_GEMINI_MODEL,
  'gemini-3.5-flash-lite',
  'gemini-3.7-flash',
  'gemini-2.5-flash',
  DEEP_GEMINI_MODEL,
];

function parseModelList(envVal: string | undefined, defaults: string[]): string[] {
  const fromEnv = (envVal ?? '')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  const source = fromEnv.length > 0 ? fromEnv : defaults;
  return Array.from(new Set(source));
}

export function getModelChain(profile: ModelProfile): string[] {
  return profile === 'deep'
    ? parseModelList(process.env.GEMINI_DEEP_MODELS, DEFAULT_DEEP_FAILOVER_CHAIN)
    : parseModelList(process.env.GEMINI_FAST_MODELS, DEFAULT_FAST_FAILOVER_CHAIN);
}

export type ModelProfile = 'fast' | 'deep';

export type AiErrorCode =
  | 'API_KEY_MISSING'
  | 'AUTH_ERROR'
  | 'MODEL_UNAVAILABLE'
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
  const normalized = parts.map((p) => p.trim().toLowerCase().replace(/\s+/g, ' ')).join('|');
  if (normalized.length <= 160) {
    return `${namespace}::${normalized}`;
  }
  const digest = createHash('sha256').update(normalized).digest('hex');
  return `${namespace}::sha256:${digest}`;
}

/**
 * Tracks temporary per-model 429/503 cooldowns and longer daily-quota lockouts
 * so requests route directly to the available model instead of hammering an
 * already daily-exhausted model or misreporting transient 503s as 429s.
 */
export class ModelHealthTracker {
  private readonly cooldownUntil = new Map<string, number>();
  private readonly dailyExhaustedUntil = new Map<string, number>();
  private readonly unavailableUntil = new Map<string, number>();
  private readonly cooldownMs: number;
  private readonly dailyCooldownMs: number;
  private readonly unavailableCooldownMs: number;

  constructor(cooldownMs = 45_000, dailyCooldownMs = 15 * 60 * 1000, unavailableCooldownMs = 30 * 60 * 1000) {
    this.cooldownMs = cooldownMs;
    this.dailyCooldownMs = dailyCooldownMs;
    this.unavailableCooldownMs = unavailableCooldownMs;
  }

  markDegraded(model: string, now = Date.now(), retryDelaySec?: number): void {
    const durationMs =
      typeof retryDelaySec === 'number' && Number.isFinite(retryDelaySec) && retryDelaySec > 0
        ? Math.max(5_000, Math.min(this.cooldownMs * 2, retryDelaySec * 1000))
        : this.cooldownMs;
    this.cooldownUntil.set(model, now + durationMs);
  }

  markUnavailable(model: string, now = Date.now()): void {
    this.unavailableUntil.set(model, now + this.unavailableCooldownMs);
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
    this.unavailableUntil.delete(model);
  }

  reset(): void {
    this.cooldownUntil.clear();
    this.dailyExhaustedUntil.clear();
    this.unavailableUntil.clear();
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

  isUnavailable(model: string, now = Date.now()): boolean {
    const until = this.unavailableUntil.get(model);
    if (!until) return false;
    if (until <= now) {
      this.unavailableUntil.delete(model);
      return false;
    }
    return true;
  }

  selectOrder(
    profile: ModelProfile,
    now = Date.now(),
    explicitChain?: string[]
  ): Array<{ model: string; useThinkingLow: boolean }> {
    const chain = explicitChain && explicitChain.length > 0 ? explicitChain : getModelChain(profile);
    const toAttempt = (model: string) => ({
      model,
      useThinkingLow: model === DEEP_GEMINI_MODEL || (model.startsWith('gemini-3') && model.includes('pro')),
    });

    const healthy: string[] = [];
    const degraded: string[] = [];
    for (const model of chain) {
      if (this.isUnavailable(model, now) || this.isDailyExhausted(model, now)) {
        continue;
      }
      if (this.isDegraded(model, now)) {
        degraded.push(model);
      } else {
        healthy.push(model);
      }
    }

    const ordered = [...healthy, ...degraded];
    if (ordered.length === 0) {
      // Every model is temporarily locked out; still try the first non-unavailable model once
      const fallback = chain.find((m) => !this.isUnavailable(m, now)) ?? chain[0];
      return [toAttempt(fallback)];
    }

    // If only 1 model remains available (e.g. other models hit daily cap), allow 1 quick transient retry
    if (ordered.length === 1) {
      return [toAttempt(ordered[0]), toAttempt(ordered[0])];
    }

    return ordered.map(toAttempt);
  }
}

export const modelHealthTracker = new ModelHealthTracker(45_000, 15 * 60 * 1000);

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey: string | null = null;

export function normalizeApiKey(rawKey: string | undefined): string {
  return (rawKey ?? '').trim().replace(/^["']|["']$/g, '').trim();
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = normalizeApiKey(process.env.GEMINI_API_KEY);
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new AiServiceError(
      'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in your server or Vercel Environment Variables.',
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
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'object' &&
          err !== null &&
          'message' in err &&
          typeof (err as { message: unknown }).message === 'string'
        ? (err as { message: string }).message
        : String(err);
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
      'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in your server or Vercel Environment Variables.',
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
    lower.includes('api_key_expired') ||
    lower.includes('api key expired') ||
    lower.includes('invalid header value') ||
    lower.includes('permission_denied')
  ) {
    return new AiServiceError(
      'Gemini API authentication failed. Please verify the GEMINI_API_KEY configured in your environment variables.',
      403,
      'AUTH_ERROR',
      false
    );
  }

  if (
    statusHint === 404 ||
    lower.includes('404') ||
    (lower.includes('model') &&
      (lower.includes('not found') || lower.includes('is not supported') || lower.includes('does not exist')))
  ) {
    return new AiServiceError(
      'The selected AI model is currently unavailable; switching to a fallback model.',
      503,
      'MODEL_UNAVAILABLE',
      true
    );
  }

  if (
    statusHint === 400 &&
    (lower.includes('thinking') || lower.includes('schema') || lower.includes('invalid_argument'))
  ) {
    return new AiServiceError(
      'The selected AI model rejected a request parameter; retrying with fallback settings.',
      503,
      'MODEL_UNAVAILABLE',
      true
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
    lower.includes('overloaded') ||
    lower.includes('fetch failed') ||
    lower.includes('econnreset') ||
    lower.includes('enotfound') ||
    lower.includes('eai_again')
  ) {
    return new AiServiceError(
      'Gemini AI is temporarily unavailable or experiencing high demand. Please retry in a few seconds.',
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
  validate?: (parsed: Record<string, unknown>) => boolean;
  client?: {
    models: {
      generateContent: (args: Record<string, unknown>) => Promise<{ text?: string }>;
      generateContentStream: (args: Record<string, unknown>) => Promise<AsyncIterable<{ text?: string }>>;
    };
  };
  tracker?: ModelHealthTracker;
}

export interface GenerateResult<T> {
  data: T;
  model: string;
  geminiMs: number;
}

function computeRetryBackoffMs(
  attemptIndex: number,
  code: AiErrorCode,
  retryDelaySec?: number
): number {
  if (code === 'MODEL_UNAVAILABLE' || code === 'INVALID_AI_RESPONSE') {
    return 150;
  }
  if (typeof retryDelaySec === 'number' && Number.isFinite(retryDelaySec) && retryDelaySec > 0 && retryDelaySec <= 5) {
    return Math.round(retryDelaySec * 1000);
  }
  const base = Math.min(1800, 350 * Math.pow(2, attemptIndex));
  const jitter = Math.floor(Math.random() * 180);
  return base + jitter;
}

function recordModelFailure(
  tracker: ModelHealthTracker,
  model: string,
  classified: AiServiceError,
  rawErr: unknown
): { retryDelaySec?: number } {
  if (classified.code === 'MODEL_UNAVAILABLE') {
    tracker.markUnavailable(model);
    return {};
  }
  if (classified.code === 'QUOTA_EXCEEDED') {
    const dailyInfo = detectDailyQuotaInfo(rawErr);
    if (dailyInfo.isDailyQuota) {
      tracker.markDailyQuotaExhausted(model, dailyInfo.retryDelaySec);
    } else {
      tracker.markDegraded(model, Date.now(), dailyInfo.retryDelaySec);
    }
    return { retryDelaySec: dailyInfo.retryDelaySec };
  }
  if (classified.code === 'SERVICE_OVERLOADED' || classified.code === 'TIMEOUT') {
    tracker.markDegraded(model);
  }
  return {};
}

export async function generateStructuredJson<T extends Record<string, unknown>>(
  options: GenerateOptions
): Promise<GenerateResult<T>> {
  const ai = options.client ?? getGeminiClient();
  const tracker = options.tracker ?? modelHealthTracker;
  const profile = options.profile ?? 'fast';
  const timeoutMs = options.timeoutMs ?? (profile === 'deep' ? 28_000 : 18_000);
  const attempts = tracker.selectOrder(profile);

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
      if (options.validate && !options.validate(parsed)) {
        throw new AiServiceError(
          'The AI model returned an incomplete structured payload. Retrying with fallback.',
          502,
          'INVALID_AI_RESPONSE',
          true
        );
      }

      tracker.markHealthy(model);
      return {
        data: parsed as T,
        model,
        geminiMs: totalGeminiMs,
      };
    } catch (err) {
      totalGeminiMs += Date.now() - t0;
      const classified = classifyAiError(err);
      lastError = classified;

      const { retryDelaySec } = recordModelFailure(tracker, model, classified, err);
      console.warn(
        `[PrepMate AI] ${options.endpoint} | attempt=${i + 1}/${attempts.length} | model=${model} | code=${classified.code} | status=${classified.status} | detail=${extractRawErrorMessage(err).slice(0, 240)}`
      );
      if (classified.code === 'SERVICE_OVERLOADED' && !firstTransientOverload) {
        firstTransientOverload = classified;
      }

      if (!classified.retryable || i === attempts.length - 1) {
        break;
      }

      const backoffMs = computeRetryBackoffMs(i, classified.code, retryDelaySec);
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
  const ai = options.client ?? getGeminiClient();
  const tracker = options.tracker ?? modelHealthTracker;
  const profile = options.profile ?? 'fast';
  const timeoutMs = options.timeoutMs ?? (profile === 'deep' ? 32_000 : 22_000);
  const attempts = tracker.selectOrder(profile);

  let lastError: AiServiceError | null = null;
  let firstTransientOverload: AiServiceError | null = null;
  let totalGeminiMs = 0;

  for (let i = 0; i < attempts.length; i++) {
    const { model, useThinkingLow } = attempts[i];
    const t0 = Date.now();
    let accumulated = '';
    let lastPreview = '';

    try {
      const deadline = Date.now() + timeoutMs;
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

      const iterator = stream[Symbol.asyncIterator]();
      while (true) {
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) {
          throw new AiServiceError(`Gemini stream ${model} timed out.`, 504, 'TIMEOUT', true);
        }
        const nextResult = await withTimeout(iterator.next(), remainingMs, `Gemini stream ${model}`);
        if (nextResult.done) break;
        const piece = nextResult.value?.text ?? '';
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
      if (options.validate && !options.validate(parsed)) {
        throw new AiServiceError(
          'The AI stream returned an incomplete structured payload. Retrying with fallback.',
          502,
          'INVALID_AI_RESPONSE',
          true
        );
      }

      tracker.markHealthy(model);
      return {
        data: parsed as T,
        model,
        geminiMs: totalGeminiMs,
      };
    } catch (err) {
      totalGeminiMs += Date.now() - t0;
      const classified = classifyAiError(err);
      lastError = classified;

      const { retryDelaySec } = recordModelFailure(tracker, model, classified, err);
      console.warn(
        `[PrepMate AI Stream] ${options.endpoint} | attempt=${i + 1}/${attempts.length} | model=${model} | code=${classified.code} | status=${classified.status} | detail=${extractRawErrorMessage(err).slice(0, 240)}`
      );
      if (classified.code === 'SERVICE_OVERLOADED' && !firstTransientOverload) {
        firstTransientOverload = classified;
      }

      if (!classified.retryable || i === attempts.length - 1) {
        break;
      }

      const backoffMs = computeRetryBackoffMs(i, classified.code, retryDelaySec);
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
