// server/app.ts
import express from "express";
import multer from "multer";
import { Type } from "@google/genai";

// server/aiService.ts
import { createHash } from "node:crypto";
import { GoogleGenAI, ThinkingLevel } from "@google/genai";
var FAST_GEMINI_MODEL = "gemini-3.1-flash-lite";
var DEEP_GEMINI_MODEL = "gemini-4-hydrogen";
var DEFAULT_DEEP_FAILOVER_CHAIN = [
  DEEP_GEMINI_MODEL,
  "gemini-3.1-pro-preview",
  "gemini-3.7-flash",
  "gemini-2.5-flash",
  FAST_GEMINI_MODEL
];
var DEFAULT_FAST_FAILOVER_CHAIN = [
  FAST_GEMINI_MODEL,
  "gemini-3.5-flash-lite",
  "gemini-3.7-flash",
  "gemini-2.5-flash",
  DEEP_GEMINI_MODEL
];
function parseModelList(envVal, defaults) {
  const fromEnv = (envVal ?? "").split(",").map((m) => m.trim()).filter(Boolean);
  const source = fromEnv.length > 0 ? fromEnv : defaults;
  return Array.from(new Set(source));
}
function getModelChain(profile) {
  return profile === "deep" ? parseModelList(process.env.GEMINI_DEEP_MODELS, DEFAULT_DEEP_FAILOVER_CHAIN) : parseModelList(process.env.GEMINI_FAST_MODELS, DEFAULT_FAST_FAILOVER_CHAIN);
}
var AiServiceError = class extends Error {
  constructor(message, status, code, retryable) {
    super(message);
    this.name = "AiServiceError";
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
  toBody() {
    return {
      error: this.message,
      code: this.code,
      retryable: this.retryable
    };
  }
};
var TtlCache = class {
  constructor(maxEntries = 200, ttlMs = 30 * 60 * 1e3) {
    this.store = /* @__PURE__ */ new Map();
    this.maxEntries = Math.max(1, maxEntries);
    this.ttlMs = Math.max(1e3, ttlMs);
  }
  get(key, now = Date.now()) {
    const entry = this.store.get(key);
    if (!entry) return void 0;
    if (entry.expiresAt <= now) {
      this.store.delete(key);
      return void 0;
    }
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }
  set(key, value, now = Date.now()) {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== void 0) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, { value, expiresAt: now + this.ttlMs });
  }
  size() {
    return this.store.size;
  }
  clear() {
    this.store.clear();
  }
};
function buildCacheKey(namespace, parts) {
  const normalized = parts.map((p) => p.trim().toLowerCase().replace(/\s+/g, " ")).join("|");
  if (normalized.length <= 160) {
    return `${namespace}::${normalized}`;
  }
  const digest = createHash("sha256").update(normalized).digest("hex");
  return `${namespace}::sha256:${digest}`;
}
var ModelHealthTracker = class {
  constructor(cooldownMs = 45e3, dailyCooldownMs = 15 * 60 * 1e3, unavailableCooldownMs = 30 * 60 * 1e3) {
    this.cooldownUntil = /* @__PURE__ */ new Map();
    this.dailyExhaustedUntil = /* @__PURE__ */ new Map();
    this.unavailableUntil = /* @__PURE__ */ new Map();
    this.cooldownMs = cooldownMs;
    this.dailyCooldownMs = dailyCooldownMs;
    this.unavailableCooldownMs = unavailableCooldownMs;
  }
  markDegraded(model, now = Date.now(), retryDelaySec) {
    const durationMs = typeof retryDelaySec === "number" && Number.isFinite(retryDelaySec) && retryDelaySec > 0 ? Math.max(5e3, Math.min(this.cooldownMs * 2, retryDelaySec * 1e3)) : this.cooldownMs;
    this.cooldownUntil.set(model, now + durationMs);
  }
  markUnavailable(model, now = Date.now()) {
    this.unavailableUntil.set(model, now + this.unavailableCooldownMs);
  }
  markDailyQuotaExhausted(model, retryDelaySec, now = Date.now()) {
    const durationMs = typeof retryDelaySec === "number" && Number.isFinite(retryDelaySec) && retryDelaySec > 60 ? Math.min(this.dailyCooldownMs, retryDelaySec * 1e3) : this.dailyCooldownMs;
    this.dailyExhaustedUntil.set(model, now + durationMs);
  }
  markHealthy(model) {
    this.cooldownUntil.delete(model);
    this.dailyExhaustedUntil.delete(model);
    this.unavailableUntil.delete(model);
  }
  reset() {
    this.cooldownUntil.clear();
    this.dailyExhaustedUntil.clear();
    this.unavailableUntil.clear();
  }
  isDegraded(model, now = Date.now()) {
    const until = this.cooldownUntil.get(model);
    if (!until) return false;
    if (until <= now) {
      this.cooldownUntil.delete(model);
      return false;
    }
    return true;
  }
  isDailyExhausted(model, now = Date.now()) {
    const until = this.dailyExhaustedUntil.get(model);
    if (!until) return false;
    if (until <= now) {
      this.dailyExhaustedUntil.delete(model);
      return false;
    }
    return true;
  }
  isUnavailable(model, now = Date.now()) {
    const until = this.unavailableUntil.get(model);
    if (!until) return false;
    if (until <= now) {
      this.unavailableUntil.delete(model);
      return false;
    }
    return true;
  }
  selectOrder(profile, now = Date.now(), explicitChain) {
    const chain = explicitChain && explicitChain.length > 0 ? explicitChain : getModelChain(profile);
    const toAttempt = (model) => ({
      model,
      useThinkingLow: model === DEEP_GEMINI_MODEL || model.startsWith("gemini-3") && model.includes("pro")
    });
    const healthy = [];
    const degraded = [];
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
      const fallback = chain.find((m) => !this.isUnavailable(m, now)) ?? chain[0];
      return [toAttempt(fallback)];
    }
    if (ordered.length === 1) {
      return [toAttempt(ordered[0]), toAttempt(ordered[0])];
    }
    return ordered.map(toAttempt);
  }
};
var modelHealthTracker = new ModelHealthTracker(45e3, 15 * 60 * 1e3);
var cachedClient = null;
var cachedApiKey = null;
function normalizeApiKey(rawKey) {
  return (rawKey ?? "").trim().replace(/^["']|["']$/g, "").trim();
}
function getGeminiClient() {
  const apiKey = normalizeApiKey(process.env.GEMINI_API_KEY);
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    throw new AiServiceError(
      "GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in your server or Vercel Environment Variables.",
      503,
      "API_KEY_MISSING",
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
          "User-Agent": "aistudio-build"
        }
      }
    });
  }
  return cachedClient;
}
function extractAndParseJsonObject(rawText) {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new AiServiceError(
      "The AI model returned an empty response. Please retry.",
      502,
      "INVALID_AI_RESPONSE",
      true
    );
  }
  const candidates = [trimmed];
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch && fenceMatch[1]) {
    candidates.push(fenceMatch[1].trim());
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        const obj = parsed;
        if (Object.keys(obj).length === 0) {
          throw new AiServiceError(
            "The AI model returned an incomplete empty object. Please retry.",
            502,
            "INVALID_AI_RESPONSE",
            true
          );
        }
        return obj;
      }
    } catch (err) {
      if (err instanceof AiServiceError) throw err;
    }
  }
  throw new AiServiceError(
    "The AI model returned malformed JSON. Please retry.",
    502,
    "INVALID_AI_RESPONSE",
    true
  );
}
function extractReadableStreamPreview(partialJson, maxLen = 240) {
  const matches = [];
  const regex = /"(?:summary|title|educationAnalysis|progressNarrative|whyItMatters|weeklyTarget)"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
  let match;
  while ((match = regex.exec(partialJson)) !== null) {
    const unescaped = match[1].replace(/\\n/g, " ").replace(/\\"/g, '"').replace(/\\\\/g, "\\").trim();
    if (unescaped.length >= 6) {
      matches.push(unescaped);
    }
  }
  if (matches.length === 0) return "";
  const latest = matches[matches.length - 1];
  return latest.length > maxLen ? `${latest.slice(0, maxLen - 1)}\u2026` : latest;
}
function extractRawErrorMessage(err) {
  const raw = err instanceof Error ? err.message : typeof err === "object" && err !== null && "message" in err && typeof err.message === "string" ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.error?.message) {
      return parsed.error.message;
    }
  } catch {
  }
  return raw || "An unexpected AI service error occurred.";
}
function detectDailyQuotaInfo(err) {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  let retryDelaySec;
  const retryJsonMatch = raw.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  if (retryJsonMatch) {
    retryDelaySec = Math.ceil(Number(retryJsonMatch[1]));
  } else {
    const retryTextMatch = raw.match(/retry in\s+(\d+(?:\.\d+)?)s/i);
    if (retryTextMatch) {
      retryDelaySec = Math.ceil(Number(retryTextMatch[1]));
    }
  }
  const hasDailyMarker = lower.includes("perday") || lower.includes("per_day") || lower.includes("requests per day") || lower.includes("daily limit") || lower.includes("freetier") && lower.includes("quota") || typeof retryDelaySec === "number" && retryDelaySec > 120;
  return {
    isDailyQuota: hasDailyMarker,
    retryDelaySec
  };
}
function classifyAiError(err) {
  if (err instanceof AiServiceError) {
    return err;
  }
  const rawMsg = extractRawErrorMessage(err);
  const lower = rawMsg.toLowerCase();
  const statusHint = typeof err === "object" && err !== null && "status" in err && typeof err.status === "number" ? err.status : void 0;
  if (lower.includes("gemini_api_key")) {
    return new AiServiceError(
      "GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in your server or Vercel Environment Variables.",
      503,
      "API_KEY_MISSING",
      false
    );
  }
  if (statusHint === 403 || statusHint === 401 || lower.includes("api_key_invalid") || lower.includes("api key not valid") || lower.includes("api_key_expired") || lower.includes("api key expired") || lower.includes("invalid header value") || lower.includes("permission_denied")) {
    return new AiServiceError(
      "Gemini API authentication failed. Please verify the GEMINI_API_KEY configured in your environment variables.",
      403,
      "AUTH_ERROR",
      false
    );
  }
  if (statusHint === 404 || lower.includes("404") || lower.includes("model") && (lower.includes("not found") || lower.includes("is not supported") || lower.includes("does not exist"))) {
    return new AiServiceError(
      "The selected AI model is currently unavailable; switching to a fallback model.",
      503,
      "MODEL_UNAVAILABLE",
      true
    );
  }
  if (statusHint === 400 && (lower.includes("thinking") || lower.includes("schema") || lower.includes("invalid_argument"))) {
    return new AiServiceError(
      "The selected AI model rejected a request parameter; retrying with fallback settings.",
      503,
      "MODEL_UNAVAILABLE",
      true
    );
  }
  if (statusHint === 429 || lower.includes("429") || lower.includes("resource_exhausted") || lower.includes("quota") || lower.includes("rate limit")) {
    const dailyInfo = detectDailyQuotaInfo(err);
    return new AiServiceError(
      dailyInfo.isDailyQuota ? "Daily free-tier AI quota for this model has been reached. Please retry shortly or check your API quota." : "AI service rate limit or quota reached. Please wait a few seconds and retry.",
      429,
      "QUOTA_EXCEEDED",
      true
    );
  }
  if (statusHint === 503 || lower.includes("503") || lower.includes("unavailable") || lower.includes("high demand") || lower.includes("overloaded") || lower.includes("fetch failed") || lower.includes("econnreset") || lower.includes("enotfound") || lower.includes("eai_again")) {
    return new AiServiceError(
      "Gemini AI is temporarily unavailable or experiencing high demand. Please retry in a few seconds.",
      503,
      "SERVICE_OVERLOADED",
      true
    );
  }
  if (statusHint === 504 || statusHint === 408 || lower.includes("timed out") || lower.includes("timeout") || lower.includes("abort")) {
    return new AiServiceError(
      "The AI request timed out before finishing. Please retry.",
      504,
      "TIMEOUT",
      true
    );
  }
  if (lower.includes("malformed json") || lower.includes("empty response") || lower.includes("unexpected token") || lower.includes("json")) {
    return new AiServiceError(
      "The AI model returned an incomplete response. Please retry.",
      502,
      "INVALID_AI_RESPONSE",
      true
    );
  }
  return new AiServiceError(
    rawMsg.length <= 240 ? rawMsg : "The AI service encountered an unexpected error. Please retry.",
    500,
    "INTERNAL_ERROR",
    true
  );
}
async function withTimeout(promise, timeoutMs, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new AiServiceError(`${label} timed out after ${Math.round(timeoutMs / 1e3)}s.`, 504, "TIMEOUT", true));
        }, timeoutMs);
      })
    ]);
  } finally {
    if (timer !== void 0) {
      clearTimeout(timer);
    }
  }
}
function computeRetryBackoffMs(attemptIndex, code, retryDelaySec) {
  if (code === "MODEL_UNAVAILABLE" || code === "INVALID_AI_RESPONSE") {
    return 150;
  }
  if (typeof retryDelaySec === "number" && Number.isFinite(retryDelaySec) && retryDelaySec > 0 && retryDelaySec <= 5) {
    return Math.round(retryDelaySec * 1e3);
  }
  const base = Math.min(1800, 350 * Math.pow(2, attemptIndex));
  const jitter = Math.floor(Math.random() * 180);
  return base + jitter;
}
function recordModelFailure(tracker, model, classified, rawErr) {
  if (classified.code === "MODEL_UNAVAILABLE") {
    tracker.markUnavailable(model);
    return {};
  }
  if (classified.code === "QUOTA_EXCEEDED") {
    const dailyInfo = detectDailyQuotaInfo(rawErr);
    if (dailyInfo.isDailyQuota) {
      tracker.markDailyQuotaExhausted(model, dailyInfo.retryDelaySec);
    } else {
      tracker.markDegraded(model, Date.now(), dailyInfo.retryDelaySec);
    }
    return { retryDelaySec: dailyInfo.retryDelaySec };
  }
  if (classified.code === "SERVICE_OVERLOADED" || classified.code === "TIMEOUT") {
    tracker.markDegraded(model);
  }
  return {};
}
async function generateStructuredJson(options) {
  const ai = options.client ?? getGeminiClient();
  const tracker = options.tracker ?? modelHealthTracker;
  const profile = options.profile ?? "fast";
  const timeoutMs = options.timeoutMs ?? (profile === "deep" ? 28e3 : 18e3);
  const attempts = tracker.selectOrder(profile);
  let lastError = null;
  let firstTransientOverload = null;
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
            responseMimeType: "application/json",
            responseSchema: options.responseSchema,
            ...useThinkingLow ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}
          }
        }),
        timeoutMs,
        `Gemini ${model}`
      );
      const elapsed = Date.now() - t0;
      totalGeminiMs += elapsed;
      const parsed = extractAndParseJsonObject(response.text ?? "");
      if (options.validate && !options.validate(parsed)) {
        throw new AiServiceError(
          "The AI model returned an incomplete structured payload. Retrying with fallback.",
          502,
          "INVALID_AI_RESPONSE",
          true
        );
      }
      tracker.markHealthy(model);
      return {
        data: parsed,
        model,
        geminiMs: totalGeminiMs
      };
    } catch (err) {
      totalGeminiMs += Date.now() - t0;
      const classified = classifyAiError(err);
      lastError = classified;
      const { retryDelaySec } = recordModelFailure(tracker, model, classified, err);
      console.warn(
        `[PrepMate AI] ${options.endpoint} | attempt=${i + 1}/${attempts.length} | model=${model} | code=${classified.code} | status=${classified.status} | detail=${extractRawErrorMessage(err).slice(0, 240)}`
      );
      if (classified.code === "SERVICE_OVERLOADED" && !firstTransientOverload) {
        firstTransientOverload = classified;
      }
      if (!classified.retryable || i === attempts.length - 1) {
        break;
      }
      const backoffMs = computeRetryBackoffMs(i, classified.code, retryDelaySec);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
  }
  if (lastError?.code === "QUOTA_EXCEEDED" && firstTransientOverload) {
    throw firstTransientOverload;
  }
  throw lastError ?? new AiServiceError("Gemini API request failed.", 500, "INTERNAL_ERROR", true);
}
async function streamStructuredJson(options) {
  const ai = options.client ?? getGeminiClient();
  const tracker = options.tracker ?? modelHealthTracker;
  const profile = options.profile ?? "fast";
  const timeoutMs = options.timeoutMs ?? (profile === "deep" ? 32e3 : 22e3);
  const attempts = tracker.selectOrder(profile);
  let lastError = null;
  let firstTransientOverload = null;
  let totalGeminiMs = 0;
  for (let i = 0; i < attempts.length; i++) {
    const { model, useThinkingLow } = attempts[i];
    const t0 = Date.now();
    let accumulated = "";
    let lastPreview = "";
    try {
      const deadline = Date.now() + timeoutMs;
      const stream = await withTimeout(
        ai.models.generateContentStream({
          model,
          contents: options.prompt,
          config: {
            systemInstruction: options.systemInstruction,
            responseMimeType: "application/json",
            responseSchema: options.responseSchema,
            ...useThinkingLow ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}
          }
        }),
        timeoutMs,
        `Gemini stream ${model}`
      );
      const iterator = stream[Symbol.asyncIterator]();
      while (true) {
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) {
          throw new AiServiceError(`Gemini stream ${model} timed out.`, 504, "TIMEOUT", true);
        }
        const nextResult = await withTimeout(iterator.next(), remainingMs, `Gemini stream ${model}`);
        if (nextResult.done) break;
        const piece = nextResult.value?.text ?? "";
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
          "The AI stream returned an incomplete structured payload. Retrying with fallback.",
          502,
          "INVALID_AI_RESPONSE",
          true
        );
      }
      tracker.markHealthy(model);
      return {
        data: parsed,
        model,
        geminiMs: totalGeminiMs
      };
    } catch (err) {
      totalGeminiMs += Date.now() - t0;
      const classified = classifyAiError(err);
      lastError = classified;
      const { retryDelaySec } = recordModelFailure(tracker, model, classified, err);
      console.warn(
        `[PrepMate AI Stream] ${options.endpoint} | attempt=${i + 1}/${attempts.length} | model=${model} | code=${classified.code} | status=${classified.status} | detail=${extractRawErrorMessage(err).slice(0, 240)}`
      );
      if (classified.code === "SERVICE_OVERLOADED" && !firstTransientOverload) {
        firstTransientOverload = classified;
      }
      if (!classified.retryable || i === attempts.length - 1) {
        break;
      }
      const backoffMs = computeRetryBackoffMs(i, classified.code, retryDelaySec);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
  }
  if (lastError?.code === "QUOTA_EXCEEDED" && firstTransientOverload) {
    throw firstTransientOverload;
  }
  throw lastError ?? new AiServiceError("Gemini streaming request failed.", 500, "INTERNAL_ERROR", true);
}
function logAiTiming(metrics) {
  console.log(
    `[PrepMate AI Timing] ${metrics.endpoint} | model=${metrics.model} | cache=${metrics.cacheHit ? "HIT" : "MISS"} | stream=${metrics.streamed} | gemini=${metrics.geminiMs}ms | proc=${metrics.processingMs}ms | total=${metrics.totalMs}ms`
  );
}

// server/app.ts
var dsaStaticCache = new TtlCache(200, 30 * 60 * 1e3);
var aptitudeExplainCache = new TtlCache(250, 30 * 60 * 1e3);
var resumeAnalyzeCache = new TtlCache(100, 15 * 60 * 1e3);
var aiInsightCache = new TtlCache(200, 10 * 60 * 1e3);
var SlidingWindowRateLimiter = class {
  constructor(maxRequests = 45, windowMs = 6e4) {
    this.hits = /* @__PURE__ */ new Map();
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }
  allow(key, now = Date.now()) {
    const cutoff = now - this.windowMs;
    const prev = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);
    if (prev.length >= this.maxRequests) {
      const oldest = prev[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1e3));
      this.hits.set(key, prev);
      return { allowed: false, retryAfterSec };
    }
    prev.push(now);
    this.hits.set(key, prev);
    if (this.hits.size > 2e3) {
      for (const [k, list] of this.hits) {
        if (list.length === 0 || list[list.length - 1] <= cutoff) {
          this.hits.delete(k);
        }
      }
    }
    return { allowed: true, retryAfterSec: 0 };
  }
};
var apiRateLimiter = new SlidingWindowRateLimiter(
  Number(process.env.PREPMATE_RATE_LIMIT_PER_MIN) || 45,
  6e4
);
function isRecord(val) {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}
function sanitizeString(input, maxLen) {
  if (typeof input !== "string") return "";
  return input.trim().slice(0, maxLen);
}
function compressWhitespace(input, maxLen) {
  return input.replace(/\u0000/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, maxLen);
}
function clampScore(val) {
  const n = typeof val === "number" && Number.isFinite(val) ? val : 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}
function sanitizeStringList(input, maxItems, maxItemLen = 280) {
  if (!Array.isArray(input)) return [];
  return input.filter((item) => typeof item === "string" && item.trim().length > 0).slice(0, maxItems).map((item) => item.trim().slice(0, maxItemLen));
}
function wantsSseStream(req) {
  const q = req.query?.stream;
  if (q === "1" || q === "true") return true;
  const accept = req.headers.accept ?? "";
  return accept.includes("text/event-stream");
}
function writeSseEvent(res, event, data) {
  if (res.writableEnded) return;
  res.write(`event: ${event}
`);
  res.write(`data: ${JSON.stringify(data)}

`);
}
function sendJsonError(res, err) {
  const classified = classifyAiError(err);
  const isUnexpectedServerError = classified.status >= 500 && classified.status !== 503 && classified.status !== 504;
  const logLine = `[PrepMate API] ${classified.code} (${classified.status}): ${classified.message}`;
  if (isUnexpectedServerError) {
    console.error(logLine);
  } else {
    console.warn(logLine);
  }
  if (res.headersSent) {
    if (!res.writableEnded) {
      writeSseEvent(res, "error", classified.toBody());
      res.end();
    }
    return;
  }
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.status(classified.status).json(classified.toBody());
}
function sendTimedJson(res, payload, timing) {
  const totalMs = Date.now() - timing.startedAt;
  const processingMs = Math.max(0, totalMs - timing.geminiMs);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Response-Time-Ms", String(totalMs));
  res.setHeader("X-Gemini-Time-Ms", String(timing.geminiMs));
  res.setHeader("X-AI-Cache", timing.cacheHit ? "HIT" : "MISS");
  logAiTiming({
    endpoint: timing.endpoint,
    model: timing.model,
    cacheHit: timing.cacheHit,
    streamed: false,
    geminiMs: timing.geminiMs,
    processingMs,
    totalMs
  });
  res.json(payload);
}
async function runStructuredOrStreamed(params) {
  const startedAt = Date.now();
  const isStream = wantsSseStream(params.req);
  const cachedPayload = params.cache && params.cacheKey ? params.cache.get(params.cacheKey) : void 0;
  if (cachedPayload) {
    if (!isStream) {
      sendTimedJson(params.res, cachedPayload, {
        endpoint: params.endpoint,
        model: "cache",
        cacheHit: true,
        startedAt,
        geminiMs: 0
      });
      return;
    }
    params.res.status(200);
    params.res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    params.res.setHeader("Cache-Control", "no-cache, no-transform");
    params.res.setHeader("Connection", "keep-alive");
    params.res.setHeader("X-Accel-Buffering", "no");
    params.res.flushHeaders?.();
    writeSseEvent(params.res, "stage", { stage: "Loaded validated cached insights...", progress: 100 });
    writeSseEvent(params.res, "result", cachedPayload);
    params.res.end();
    logAiTiming({
      endpoint: params.endpoint,
      model: "cache",
      cacheHit: true,
      streamed: true,
      geminiMs: 0,
      processingMs: Date.now() - startedAt,
      totalMs: Date.now() - startedAt
    });
    return;
  }
  if (!isStream) {
    const { data, model, geminiMs } = await generateStructuredJson({
      endpoint: params.endpoint,
      prompt: params.prompt,
      systemInstruction: params.systemInstruction,
      responseSchema: params.responseSchema,
      profile: params.profile,
      timeoutMs: params.timeoutMs,
      validate: params.validate,
      client: params.aiClient
    });
    const finalPayload = params.transform(data);
    if (params.cache && params.cacheKey) {
      params.cache.set(params.cacheKey, finalPayload);
    }
    sendTimedJson(params.res, finalPayload, {
      endpoint: params.endpoint,
      model,
      cacheHit: false,
      startedAt,
      geminiMs
    });
    return;
  }
  params.res.status(200);
  params.res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  params.res.setHeader("Cache-Control", "no-cache, no-transform");
  params.res.setHeader("Connection", "keep-alive");
  params.res.setHeader("X-Accel-Buffering", "no");
  params.res.flushHeaders?.();
  writeSseEvent(params.res, "stage", { stage: params.stageLabel, progress: 12 });
  const keepAlive = setInterval(() => {
    if (!params.res.writableEnded) {
      params.res.write(": keepalive\n\n");
    }
  }, 8e3);
  const expectedChars = params.expectedChars ?? 1600;
  try {
    const { data, model, geminiMs } = await streamStructuredJson({
      endpoint: params.endpoint,
      prompt: params.prompt,
      systemInstruction: params.systemInstruction,
      responseSchema: params.responseSchema,
      profile: params.profile,
      timeoutMs: params.timeoutMs,
      validate: params.validate,
      client: params.aiClient,
      onChunk: ({ chars, preview }) => {
        const pct = Math.min(92, Math.max(18, Math.round(15 + chars / expectedChars * 75)));
        writeSseEvent(params.res, "preview", {
          text: preview,
          chars,
          progress: pct
        });
      }
    });
    const finalPayload = params.transform(data);
    if (params.cache && params.cacheKey) {
      params.cache.set(params.cacheKey, finalPayload);
    }
    const totalMs = Date.now() - startedAt;
    const processingMs = Math.max(0, totalMs - geminiMs);
    logAiTiming({
      endpoint: params.endpoint,
      model,
      cacheHit: false,
      streamed: true,
      geminiMs,
      processingMs,
      totalMs
    });
    writeSseEvent(params.res, "stage", { stage: "Finalizing validated insights...", progress: 100 });
    writeSseEvent(params.res, "result", finalPayload);
    params.res.end();
  } catch (err) {
    const classified = classifyAiError(err);
    const isUnexpectedServerError = classified.status >= 500 && classified.status !== 503 && classified.status !== 504;
    const logLine = `[PrepMate SSE] ${params.endpoint} | ${classified.code} (${classified.status}): ${classified.message}`;
    if (isUnexpectedServerError) {
      console.error(logLine);
    } else {
      console.warn(logLine);
    }
    writeSseEvent(params.res, "error", classified.toBody());
    params.res.end();
  } finally {
    clearInterval(keepAlive);
  }
}
var upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024,
    // 5MB max
    files: 1
  }
});
function createApiApp(options = {}) {
  const app = express();
  const aiClient = options.aiClient;
  const rateLimiter = options.rateLimiter ?? apiRateLimiter;
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    if (req.readableEnded && isRecord(req.body)) {
      req._body = true;
    }
    next();
  });
  app.use(express.json({ limit: "1mb" }));
  app.use(["/api/ai", "/api/resume"], (req, res, next) => {
    const clientIp = req.ip || req.socket?.remoteAddress || "local";
    const check = rateLimiter.allow(clientIp);
    if (!check.allowed) {
      res.setHeader("Retry-After", String(check.retryAfterSec));
      res.status(429).json({
        error: `Too many AI requests. Please wait ${check.retryAfterSec}s before retrying.`,
        code: "QUOTA_EXCEEDED",
        retryable: true
      });
      return;
    }
    next();
  });
  app.get("/api/health", (_req, res) => {
    const rawKey = (process.env.GEMINI_API_KEY ?? "").trim().replace(/^["']|["']$/g, "");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.json({
      status: "ok",
      service: "PrepMate AI API",
      runtime: process.env.VERCEL ? "vercel-serverless" : "node-express",
      geminiConfigured: Boolean(rawKey && rawKey !== "MY_GEMINI_API_KEY"),
      cacheEntries: {
        dsa: dsaStaticCache.size(),
        aptitude: aptitudeExplainCache.size(),
        resume: resumeAnalyzeCache.size(),
        insights: aiInsightCache.size()
      }
    });
  });
  app.post("/api/resume/extract", upload.single("resume"), async (req, res) => {
    try {
      const file = req.file;
      if (!file) {
        res.status(400).json({
          error: "Please attach a PDF or TXT resume file.",
          code: "BAD_REQUEST",
          retryable: false
        });
        return;
      }
      const fileName = sanitizeString(file.originalname || "resume.pdf", 200);
      const isPdf = file.mimetype === "application/pdf" || fileName.toLowerCase().endsWith(".pdf") || file.buffer.length >= 5 && file.buffer.subarray(0, 5).toString("utf8") === "%PDF-";
      const isTxt = file.mimetype === "text/plain" || fileName.toLowerCase().endsWith(".txt");
      if (!isPdf && !isTxt) {
        res.status(400).json({
          error: "Unsupported file format. Please upload a PDF (.pdf) or plain text (.txt) resume.",
          code: "BAD_REQUEST",
          retryable: false
        });
        return;
      }
      let extractedText = "";
      if (isPdf) {
        const { extractText } = await import("unpdf");
        const result = await extractText(new Uint8Array(file.buffer), { mergePages: true });
        extractedText = String(result.text ?? "");
      } else {
        extractedText = file.buffer.toString("utf8");
      }
      extractedText = compressWhitespace(extractedText, 24e3);
      if (extractedText.length < 30) {
        res.status(422).json({
          error: "Could not extract readable text from this file. If it is a scanned image PDF, please paste your resume text below.",
          code: "BAD_REQUEST",
          retryable: false
        });
        return;
      }
      res.json({
        fileName,
        fileSizeBytes: file.size,
        extractedText
      });
    } catch (err) {
      sendJsonError(res, err);
    }
  });
  app.post("/api/ai/resume-analyze", async (req, res) => {
    try {
      const resumeText = compressWhitespace(String(req.body?.resumeText ?? ""), 12e3);
      const targetRole = sanitizeString(req.body?.targetRole, 120);
      const jobDescription = compressWhitespace(String(req.body?.jobDescription ?? ""), 3500);
      if (resumeText.length < 40) {
        res.status(400).json({
          error: "Resume text must be at least 40 characters to analyze.",
          code: "BAD_REQUEST",
          retryable: false
        });
        return;
      }
      if (!targetRole) {
        res.status(400).json({
          error: "Please select or enter a target job role.",
          code: "BAD_REQUEST",
          retryable: false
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
          recommendedSkills: { type: Type.ARRAY, items: { type: Type.STRING } }
        },
        required: [
          "overallScore",
          "atsScore",
          "identifiedSkills",
          "educationAnalysis",
          "experienceAnalysis",
          "projectAnalysis",
          "strengths",
          "weaknesses",
          "missingKeywords",
          "improvementSuggestions",
          "recommendedSkills"
        ]
      };
      const jdBlock = jobDescription ? `
Target Job Description:
"""
${jobDescription}
"""
Prioritize missingKeywords and improvementSuggestions against both ${targetRole} and the Job Description above.` : "";
      const prompt = `Target Role: ${targetRole}${jdBlock}
Resume:
"""
${resumeText}
"""
Audit for campus placement readiness in ${targetRole}. Give realistic 0-100 scores, extract explicit skills, write crisp 1-2 sentence audits for education/experience/projects, list 3-5 concise strengths, 3-5 weaknesses, 5-8 missing ATS keywords, 4-5 actionable improvements, and 4-6 recommended skills.`;
      const cacheKey = buildCacheKey("resume", [targetRole, jobDescription, resumeText]);
      await runStructuredOrStreamed({
        req,
        res,
        endpoint: "/api/ai/resume-analyze",
        prompt,
        systemInstruction: "You are a concise technical recruiter and campus placement coach. Return accurate, evidence-based JSON grounded strictly in the resume. Keep each audit field to 1-2 crisp sentences and each list item under 18 words.",
        responseSchema: schema,
        profile: "deep",
        timeoutMs: 3e4,
        expectedChars: 1700,
        stageLabel: "Auditing resume sections and ATS keywords...",
        cache: resumeAnalyzeCache,
        cacheKey,
        aiClient,
        validate: (raw) => typeof raw.overallScore === "number" && (Array.isArray(raw.strengths) || Array.isArray(raw.improvementSuggestions)),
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
          recommendedSkills: sanitizeStringList(raw.recommendedSkills, 15, 80)
        })
      });
    } catch (err) {
      sendJsonError(res, err);
    }
  });
  app.post("/api/ai/interview/questions", async (req, res) => {
    const startedAt = Date.now();
    try {
      const jobRole = sanitizeString(req.body?.jobRole, 120);
      const difficulty = sanitizeString(req.body?.difficulty, 20);
      const interviewType = sanitizeString(req.body?.interviewType, 30);
      const skills = sanitizeStringList(req.body?.skills, 15, 50);
      const rawCount = Number(req.body?.questionCount);
      const questionCount = Number.isInteger(rawCount) ? Math.max(3, Math.min(8, rawCount)) : 5;
      if (!jobRole) {
        res.status(400).json({ error: "Job role is required.", code: "BAD_REQUEST", retryable: false });
        return;
      }
      if (!["Easy", "Medium", "Hard"].includes(difficulty)) {
        res.status(400).json({
          error: "Difficulty must be Easy, Medium, or Hard.",
          code: "BAD_REQUEST",
          retryable: false
        });
        return;
      }
      if (!["Technical", "HR", "DSA", "Role-Based"].includes(interviewType)) {
        res.status(400).json({ error: "Invalid interview type.", code: "BAD_REQUEST", retryable: false });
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
                expectedKeyPoints: { type: Type.ARRAY, items: { type: Type.STRING } }
              },
              required: ["question", "focusArea", "expectedKeyPoints"]
            }
          }
        },
        required: ["questions"]
      };
      const skillContext = skills.length > 0 ? `
Candidate Skills: ${skills.join(", ")}` : "";
      const prompt = `Generate ${questionCount} distinct ${difficulty} ${interviewType} placement interview questions for ${jobRole}, progressing from warm-up to deeper evaluation.${skillContext}
Include 2-3 brief expectedKeyPoints per question.`;
      const { data: raw, model, geminiMs } = await generateStructuredJson({
        endpoint: "/api/ai/interview/questions",
        prompt,
        systemInstruction: "You are a campus placement interviewer. Output concise, realistic interview questions in valid JSON. Keep each question to 1-2 sentences and each key point under 12 words.",
        responseSchema: schema,
        profile: "fast",
        timeoutMs: 18e3,
        client: aiClient,
        validate: (obj) => Array.isArray(obj.questions) && obj.questions.some((q) => isRecord(q) && sanitizeString(q.question, 1200).length >= 10)
      });
      const questions = (Array.isArray(raw.questions) ? raw.questions : []).filter(isRecord).slice(0, questionCount).map((q) => ({
        question: sanitizeString(q.question, 1200),
        focusArea: sanitizeString(q.focusArea, 100) || interviewType,
        expectedKeyPoints: sanitizeStringList(q.expectedKeyPoints, 6, 180)
      })).filter((q) => q.question.length >= 10);
      if (questions.length === 0) {
        throw new AiServiceError(
          "Failed to generate valid interview questions. Please retry.",
          502,
          "INVALID_AI_RESPONSE",
          true
        );
      }
      sendTimedJson(res, { questions }, {
        endpoint: "/api/ai/interview/questions",
        model,
        cacheHit: false,
        startedAt,
        geminiMs
      });
    } catch (err) {
      sendJsonError(res, err);
    }
  });
  app.post("/api/ai/interview/evaluate", async (req, res) => {
    const startedAt = Date.now();
    try {
      const jobRole = sanitizeString(req.body?.jobRole, 120);
      const interviewType = sanitizeString(req.body?.interviewType, 30);
      const difficulty = sanitizeString(req.body?.difficulty, 20);
      const question = sanitizeString(req.body?.question, 1e3);
      const answer = compressWhitespace(String(req.body?.answer ?? ""), 3500);
      const previousQuestion = sanitizeString(req.body?.previousQuestion, 600);
      const previousAnswer = compressWhitespace(String(req.body?.previousAnswer ?? ""), 1200);
      const isFollowUp = Boolean(req.body?.isFollowUp);
      if (!question || !answer) {
        res.status(400).json({
          error: "Both question and answer are required.",
          code: "BAD_REQUEST",
          retryable: false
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
          technicalWeaknesses: { type: Type.ARRAY, items: { type: Type.STRING } },
          communicationWeaknesses: { type: Type.ARRAY, items: { type: Type.STRING } },
          followUpQuestion: { type: Type.STRING },
          followUpFocus: { type: Type.STRING }
        },
        required: [
          "score",
          "technicalScore",
          "relevanceScore",
          "communicationScore",
          "feedback",
          "suggestions",
          "idealAnswerSummary",
          "technicalWeaknesses",
          "communicationWeaknesses",
          "followUpQuestion",
          "followUpFocus"
        ]
      };
      const priorContext = previousQuestion && previousAnswer ? `
Prior Q: ${previousQuestion}
Prior Answer: ${previousAnswer}
(This is a follow-up turn; set followUpQuestion to "" so the round progresses cleanly.)` : isFollowUp ? '\n(This is a follow-up turn; set followUpQuestion to "".)' : '\nProvide 1 sharp, contextual followUpQuestion probing any missing edge case, trade-off, or vague claim in the candidate answer (or "" if their answer was already comprehensive).';
      const prompt = `Role: ${jobRole} | Type: ${interviewType} | Difficulty: ${difficulty}
Q: ${question}
Candidate Answer: ${answer}${priorContext}
Grade 0-100 strictly (score low if vague/off-topic). Return 2-3 sentence feedback, 2-3 concise suggestions, a brief 2-sentence idealAnswerSummary, 0-3 specific technicalWeaknesses, and 0-3 specific communicationWeaknesses (e.g., rambling, missing STAR metrics, unclear trade-offs).`;
      const { data: raw, model, geminiMs } = await generateStructuredJson({
        endpoint: "/api/ai/interview/evaluate",
        prompt,
        systemInstruction: "You are a strict, concise campus placement evaluator. Return calibrated JSON feedback without filler.",
        responseSchema: schema,
        profile: "fast",
        timeoutMs: 18e3,
        client: aiClient,
        validate: (obj) => typeof obj.score === "number" && sanitizeString(obj.feedback, 2200).length > 0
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
          idealAnswerSummary: sanitizeString(raw.idealAnswerSummary, 1e3),
          technicalWeaknesses: sanitizeStringList(raw.technicalWeaknesses, 5, 220),
          communicationWeaknesses: sanitizeStringList(raw.communicationWeaknesses, 5, 220),
          followUpQuestion: isFollowUp ? "" : sanitizeString(raw.followUpQuestion, 500),
          followUpFocus: isFollowUp ? "" : sanitizeString(raw.followUpFocus, 80)
        },
        {
          endpoint: "/api/ai/interview/evaluate",
          model,
          cacheHit: false,
          startedAt,
          geminiMs
        }
      );
    } catch (err) {
      sendJsonError(res, err);
    }
  });
  app.post("/api/ai/interview/report", async (req, res) => {
    const startedAt = Date.now();
    try {
      const jobRole = sanitizeString(req.body?.jobRole, 120);
      const interviewType = sanitizeString(req.body?.interviewType, 30);
      const difficulty = sanitizeString(req.body?.difficulty, 20);
      const rawQaList = Array.isArray(req.body?.qaList) ? req.body.qaList : [];
      const qaList = rawQaList.filter(isRecord).slice(0, 10);
      if (qaList.length === 0) {
        res.status(400).json({
          error: "Interview transcript is required for the final report.",
          code: "BAD_REQUEST",
          retryable: false
        });
        return;
      }
      const avgOf = (key) => {
        const vals = qaList.map((item) => item[key]).filter((v) => typeof v === "number" && Number.isFinite(v));
        if (vals.length === 0) return null;
        return clampScore(vals.reduce((sum, v) => sum + v, 0) / vals.length);
      };
      const avgOverall = avgOf("score");
      const avgTech = avgOf("technicalScore");
      const avgRel = avgOf("relevanceScore");
      const avgComm = avgOf("communicationScore");
      const compactTranscript = qaList.map((item, idx) => {
        const q = sanitizeString(item.question, 220);
        const ans = compressWhitespace(String(item.answer ?? ""), 280);
        const fb = sanitizeString(item.feedback, 200);
        const sc = clampScore(item.score);
        return `Q${idx + 1} (${sc}/100): ${q}
Ans: ${ans}${fb ? `
Note: ${fb}` : ""}`;
      }).join("\n\n");
      const schema = {
        type: Type.OBJECT,
        properties: {
          overallScore: { type: Type.NUMBER },
          technicalScore: { type: Type.NUMBER },
          relevanceScore: { type: Type.NUMBER },
          communicationScore: { type: Type.NUMBER },
          strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
          weaknesses: { type: Type.ARRAY, items: { type: Type.STRING } },
          improvements: { type: Type.ARRAY, items: { type: Type.STRING } }
        },
        required: [
          "overallScore",
          "technicalScore",
          "relevanceScore",
          "communicationScore",
          "strengths",
          "weaknesses",
          "improvements"
        ]
      };
      const prompt = `Summarize this ${difficulty} ${interviewType} mock interview for ${jobRole}. Provide 3 concise strengths, 3 weaknesses, and 3 concrete improvements.

${compactTranscript}`;
      const { data: raw, model, geminiMs } = await generateStructuredJson({
        endpoint: "/api/ai/interview/report",
        prompt,
        systemInstruction: "You are a lead hiring manager producing a concise final mock interview summary in valid JSON. Keep each bullet under 18 words.",
        responseSchema: schema,
        profile: "fast",
        timeoutMs: 18e3,
        client: aiClient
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
          improvements: sanitizeStringList(raw.improvements, 8, 300)
        },
        {
          endpoint: "/api/ai/interview/report",
          model,
          cacheHit: false,
          startedAt,
          geminiMs
        }
      );
    } catch (err) {
      sendJsonError(res, err);
    }
  });
  app.post("/api/ai/roadmap", async (req, res) => {
    try {
      const targetCareer = sanitizeString(req.body?.targetCareer, 120);
      const experienceLevel = sanitizeString(req.body?.experienceLevel, 30);
      const hoursPerDay = Math.max(0.5, Math.min(16, Number(req.body?.hoursPerDay) || 2));
      const currentSkills = sanitizeStringList(req.body?.currentSkills, 25, 60);
      const interests = sanitizeString(req.body?.interests, 350);
      if (!targetCareer) {
        res.status(400).json({ error: "Target career path is required.", code: "BAD_REQUEST", retryable: false });
        return;
      }
      if (!["Beginner", "Intermediate", "Advanced"].includes(experienceLevel)) {
        res.status(400).json({
          error: "Experience level must be Beginner, Intermediate, or Advanced.",
          code: "BAD_REQUEST",
          retryable: false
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
                      type: { type: Type.STRING }
                    },
                    required: ["id", "title", "type"]
                  }
                }
              },
              required: ["id", "title", "durationWeeks", "weeklyTarget", "topics", "recommendedProject", "tasks"]
            }
          }
        },
        required: ["summary", "phases"]
      };
      const prompt = `Build a 6-phase campus placement roadmap for ${targetCareer} (${experienceLevel}, ${hoursPerDay} hrs/day).
Skills: ${currentSkills.length > 0 ? currentSkills.join(", ") : "None yet"}
Interests: ${interests || "General readiness"}

Phases in order: 1) Foundations, 2) Core Stack & Depth, 3) Architecture & Scale, 4) Portfolio Projects, 5) Technical & DSA Interview Prep, 6) Placement Execution.
Each phase: durationWeeks calibrated to ${hoursPerDay} hrs/day, 1-sentence weeklyTarget, 4 short topics, 1 concise recommendedProject, and 3 actionable tasks (IDs p1_t1..p6_t3, type: Learn|Build|Practice).`;
      await runStructuredOrStreamed({
        req,
        res,
        endpoint: "/api/ai/roadmap",
        prompt,
        systemInstruction: "You are a senior engineering career mentor. Produce crisp, practical 6-phase JSON roadmaps. Keep summary to 2 sentences, weeklyTarget and recommendedProject to 1 sentence each, and task titles under 14 words.",
        responseSchema: schema,
        profile: "fast",
        timeoutMs: 28e3,
        expectedChars: 2400,
        stageLabel: `Designing 6-phase ${targetCareer} roadmap...`,
        cache: aiInsightCache,
        cacheKey: buildCacheKey("roadmap", [
          targetCareer,
          experienceLevel,
          String(hoursPerDay),
          currentSkills.join(","),
          interests
        ]),
        aiClient,
        validate: (obj) => Array.isArray(obj.phases) && obj.phases.length >= 3,
        transform: (raw) => {
          const phases = (Array.isArray(raw.phases) ? raw.phases : []).filter(isRecord).slice(0, 6).map((phase, pIdx) => {
            const tasks = (Array.isArray(phase.tasks) ? phase.tasks : []).filter(isRecord).slice(0, 6).map((t, tIdx) => ({
              id: `p${pIdx + 1}_t${tIdx + 1}`,
              title: sanitizeString(t.title, 220),
              type: sanitizeString(t.type, 40) || "Practice"
            })).filter((t) => t.title.length > 0);
            return {
              id: `phase_${pIdx + 1}`,
              title: sanitizeString(phase.title, 120) || `Phase ${pIdx + 1}`,
              durationWeeks: sanitizeString(phase.durationWeeks, 40) || `Weeks ${pIdx * 2 + 1}-${pIdx * 2 + 2}`,
              weeklyTarget: sanitizeString(phase.weeklyTarget, 260),
              topics: sanitizeStringList(phase.topics, 8, 120),
              recommendedProject: sanitizeString(phase.recommendedProject, 300),
              tasks
            };
          });
          const totalTasks = phases.reduce((sum, p) => sum + p.tasks.length, 0);
          return {
            summary: sanitizeString(raw.summary, 1800),
            phases,
            totalTasks
          };
        }
      });
    } catch (err) {
      sendJsonError(res, err);
    }
  });
  app.post("/api/ai/dsa/assist", async (req, res) => {
    const startedAt = Date.now();
    try {
      const mode = sanitizeString(req.body?.mode, 20);
      const problemTitle = sanitizeString(req.body?.problemTitle, 160);
      const problemDescription = compressWhitespace(String(req.body?.problemDescription ?? ""), 1800);
      const topic = sanitizeString(req.body?.topic, 60);
      const userCode = sanitizeString(req.body?.userCode, 6e3);
      if (!["hint", "explain", "discussion"].includes(mode)) {
        res.status(400).json({ error: "Mode must be hint, explain, or discussion.", code: "BAD_REQUEST", retryable: false });
        return;
      }
      if (!problemTitle || !problemDescription) {
        res.status(400).json({ error: "Problem title and description are required.", code: "BAD_REQUEST", retryable: false });
        return;
      }
      const isReusable = (mode === "hint" || mode === "explain") && userCode.length < 40;
      const cacheKey = isReusable ? buildCacheKey("dsa", [mode, problemTitle, topic]) : "";
      if (isReusable) {
        const cached = dsaStaticCache.get(cacheKey);
        if (cached) {
          sendTimedJson(res, cached, {
            endpoint: "/api/ai/dsa/assist",
            model: "cache",
            cacheHit: true,
            startedAt,
            geminiMs: 0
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
          keyTakeaways: { type: Type.ARRAY, items: { type: Type.STRING } }
        },
        required: ["title", "content", "timeComplexity", "spaceComplexity", "keyTakeaways"]
      };
      const modeInstructions = mode === "hint" ? "Give a crisp progressive hint nudging toward the optimal pattern without revealing full code." : mode === "explain" ? "Explain the intuition, optimal algorithm steps, and key edge cases concisely." : "Compare brute-force vs optimal approach and review the student code draft statically (note: static review only, not live execution).";
      const prompt = `DSA: ${problemTitle} (${topic})
Problem: ${problemDescription}
${userCode && mode === "discussion" ? `Student Code:
${userCode}
` : ""}Task: ${modeInstructions}`;
      const { data: raw, model, geminiMs } = await generateStructuredJson({
        endpoint: "/api/ai/dsa/assist",
        prompt,
        systemInstruction: "You are a concise DSA interview coach. Keep content under 140 words and provide 3 short keyTakeaways. Never claim code passed automated tests.",
        responseSchema: schema,
        profile: "fast",
        timeoutMs: 18e3,
        client: aiClient,
        validate: (obj) => sanitizeString(obj.content, 4e3).length > 10
      });
      const payload = {
        title: sanitizeString(raw.title, 160) || `${problemTitle} \u2014 ${mode}`,
        content: sanitizeString(raw.content, 4e3),
        timeComplexity: sanitizeString(raw.timeComplexity, 120) || "O(n)",
        spaceComplexity: sanitizeString(raw.spaceComplexity, 120) || "O(1)",
        keyTakeaways: sanitizeStringList(raw.keyTakeaways, 6, 220)
      };
      if (isReusable) {
        dsaStaticCache.set(cacheKey, payload);
      }
      sendTimedJson(res, payload, {
        endpoint: "/api/ai/dsa/assist",
        model,
        cacheHit: false,
        startedAt,
        geminiMs
      });
    } catch (err) {
      sendJsonError(res, err);
    }
  });
  app.post("/api/ai/aptitude/explain", async (req, res) => {
    const startedAt = Date.now();
    try {
      const category = sanitizeString(req.body?.category, 60);
      const question = sanitizeString(req.body?.question, 800);
      const options2 = sanitizeStringList(req.body?.options, 6, 180);
      const correctAnswer = sanitizeString(req.body?.correctAnswer, 180);
      const selectedAnswer = sanitizeString(req.body?.selectedAnswer, 180);
      if (!question || !correctAnswer) {
        res.status(400).json({ error: "Question and correct answer are required.", code: "BAD_REQUEST", retryable: false });
        return;
      }
      const cacheKey = buildCacheKey("aptitude", [category, question, correctAnswer]);
      const cached = aptitudeExplainCache.get(cacheKey);
      if (cached) {
        sendTimedJson(res, cached, {
          endpoint: "/api/ai/aptitude/explain",
          model: "cache",
          cacheHit: true,
          startedAt,
          geminiMs: 0
        });
        return;
      }
      const schema = {
        type: Type.OBJECT,
        properties: {
          stepByStep: { type: Type.STRING },
          shortcutTip: { type: Type.STRING },
          commonTrap: { type: Type.STRING }
        },
        required: ["stepByStep", "shortcutTip", "commonTrap"]
      };
      const prompt = `Category: ${category}
Question: ${question}
Options: ${options2.join(" | ")}
Correct: ${correctAnswer}
Selected: ${selectedAnswer || "None"}
Give a concise step-by-step solution (3-4 lines), a fast exam shortcut, and 1 common trap.`;
      const { data: raw, model, geminiMs } = await generateStructuredJson({
        endpoint: "/api/ai/aptitude/explain",
        prompt,
        systemInstruction: "You are a concise campus aptitude coach. Return crisp, accurate JSON explanations under 120 words total.",
        responseSchema: schema,
        profile: "fast",
        timeoutMs: 16e3,
        client: aiClient,
        validate: (obj) => sanitizeString(obj.stepByStep, 2e3).length > 5
      });
      const payload = {
        stepByStep: sanitizeString(raw.stepByStep, 2e3),
        shortcutTip: sanitizeString(raw.shortcutTip, 500),
        commonTrap: sanitizeString(raw.commonTrap, 500)
      };
      aptitudeExplainCache.set(cacheKey, payload);
      sendTimedJson(res, payload, {
        endpoint: "/api/ai/aptitude/explain",
        model,
        cacheHit: false,
        startedAt,
        geminiMs
      });
    } catch (err) {
      sendJsonError(res, err);
    }
  });
  app.post("/api/ai/readiness/recommendations", async (req, res) => {
    const startedAt = Date.now();
    try {
      const targetRole = sanitizeString(req.body?.targetRole, 120) || "Software Engineer";
      const overallScore = req.body?.overallScore === null ? null : clampScore(req.body?.overallScore);
      const rawCategories = Array.isArray(req.body?.categories) ? req.body.categories.slice(0, 5) : [];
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
                impact: { type: Type.STRING }
              },
              required: ["priority", "area", "action", "impact"]
            }
          }
        },
        required: ["summary", "actionPlan"]
      };
      const breakdown = categories.map((c) => `${sanitizeString(c.label, 50)}: ${c.score === null ? "Incomplete" : `${clampScore(c.score)}/100`}`).join(" | ");
      const readinessCacheKey = buildCacheKey("readiness-rec", [
        targetRole,
        String(overallScore ?? "null"),
        breakdown
      ]);
      const cachedReadiness = aiInsightCache.get(readinessCacheKey);
      if (cachedReadiness) {
        sendTimedJson(res, cachedReadiness, {
          endpoint: "/api/ai/readiness/recommendations",
          model: "cache",
          cacheHit: true,
          startedAt,
          geminiMs: 0
        });
        return;
      }
      const prompt = `Role: ${targetRole} | Overall: ${overallScore === null ? "Incomplete" : `${overallScore}/100`} | Pillars: ${breakdown || "None"}
Return a 2-sentence readiness summary and 4 prioritized next actions focused on incomplete or weakest pillars.`;
      const { data: raw, model, geminiMs } = await generateStructuredJson({
        endpoint: "/api/ai/readiness/recommendations",
        prompt,
        systemInstruction: "You are a concise placement director. Return data-driven JSON coaching; keep each action and impact under 18 words.",
        responseSchema: schema,
        profile: "fast",
        timeoutMs: 18e3,
        client: aiClient,
        validate: (obj) => sanitizeString(obj.summary, 1e3).length > 0 && Array.isArray(obj.actionPlan)
      });
      const readinessPayload = {
        summary: sanitizeString(raw.summary, 1e3),
        actionPlan: (Array.isArray(raw.actionPlan) ? raw.actionPlan : []).filter(isRecord).slice(0, 5).map((item) => ({
          priority: sanitizeString(item.priority, 20) || "High",
          area: sanitizeString(item.area, 60),
          action: sanitizeString(item.action, 300),
          impact: sanitizeString(item.impact, 200)
        }))
      };
      aiInsightCache.set(readinessCacheKey, readinessPayload);
      sendTimedJson(
        res,
        readinessPayload,
        {
          endpoint: "/api/ai/readiness/recommendations",
          model,
          cacheHit: false,
          startedAt,
          geminiMs
        }
      );
    } catch (err) {
      sendJsonError(res, err);
    }
  });
  app.post("/api/ai/gap-predict", async (req, res) => {
    try {
      const targetRole = sanitizeString(req.body?.targetRole, 120) || "Software Developer";
      const studentSkills = sanitizeStringList(req.body?.studentSkills, 30, 50);
      const requiredSkills = sanitizeStringList(req.body?.requiredSkills, 25, 50);
      const missingSkills = sanitizeStringList(req.body?.missingSkills, 20, 50);
      const rawAssessmentScores = Array.isArray(req.body?.assessmentScores) ? req.body.assessmentScores.slice(0, 5) : [];
      const assessmentScores = rawAssessmentScores.filter(isRecord);
      const rawPrioritizedWeaknesses = Array.isArray(req.body?.prioritizedWeaknesses) ? req.body.prioritizedWeaknesses.slice(0, 5) : [];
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
                estimatedHours: { type: Type.NUMBER }
              },
              required: ["skill", "priority", "whyItMatters", "activity", "estimatedHours"]
            }
          }
        },
        required: ["summary", "recommendations"]
      };
      const scoreSummary = assessmentScores.map((s) => `${sanitizeString(s.label, 40)}: ${s.score === null ? "Unassessed" : `${clampScore(s.score)}/100`}`).join(" | ");
      const weaknessSummary = prioritizedWeaknesses.map((w) => `[${sanitizeString(w.priority, 16)}] ${sanitizeString(w.area, 50)}: ${sanitizeString(w.reason, 160)}`).join("; ");
      const prompt = `Role: ${targetRole}
Has: ${studentSkills.join(", ") || "None"}
Required: ${requiredSkills.join(", ") || "Core stack"}
Missing: ${missingSkills.join(", ") || "None"}
Scores: ${scoreSummary || "None"}
Weaknesses: ${weaknessSummary || "None"}
Return a 2-sentence diagnosis summary and 4-5 prioritized recommendations (Critical|High|Moderate) explaining why each matters in ${targetRole} interviews, a concrete practice activity, and estimatedHours (2-24).`;
      await runStructuredOrStreamed({
        req,
        res,
        endpoint: "/api/ai/gap-predict",
        prompt,
        systemInstruction: "You are a concise campus placement gap analyst. Ground every recommendation strictly in the provided assessment scores and missing skills. Keep whyItMatters and activity to 1-2 crisp sentences each.",
        responseSchema: schema,
        profile: "fast",
        timeoutMs: 22e3,
        expectedChars: 1400,
        stageLabel: `Analyzing skill gaps for ${targetRole}...`,
        cache: aiInsightCache,
        cacheKey: buildCacheKey("gap-predict", [
          targetRole,
          studentSkills.join(","),
          missingSkills.join(","),
          scoreSummary
        ]),
        aiClient,
        validate: (obj) => sanitizeString(obj.summary, 1800).length > 0 && Array.isArray(obj.recommendations),
        transform: (raw) => {
          const recommendations = (Array.isArray(raw.recommendations) ? raw.recommendations : []).filter(isRecord).slice(0, 8).map((item) => {
            const rawPriority = sanitizeString(item.priority, 20);
            const priority = rawPriority === "Critical" || rawPriority === "High" || rawPriority === "Moderate" ? rawPriority : "High";
            const rawHours = Number(item.estimatedHours);
            const estimatedHours = Number.isFinite(rawHours) ? Math.max(1, Math.min(80, Math.round(rawHours))) : 6;
            return {
              skill: sanitizeString(item.skill, 100) || targetRole,
              priority,
              whyItMatters: sanitizeString(item.whyItMatters, 450),
              activity: sanitizeString(item.activity, 400),
              estimatedHours
            };
          }).filter((r) => r.whyItMatters.length > 0 && r.activity.length > 0);
          return {
            summary: sanitizeString(raw.summary, 1800),
            recommendations
          };
        }
      });
    } catch (err) {
      sendJsonError(res, err);
    }
  });
  app.post("/api/ai/adaptive/next-question", async (req, res) => {
    const startedAt = Date.now();
    try {
      const domain = sanitizeString(req.body?.domain, 100) || "DSA & Algorithms";
      const targetRole = sanitizeString(req.body?.targetRole, 120) || "Software Developer";
      const difficulty = sanitizeString(req.body?.difficulty, 20);
      const safeDifficulty = difficulty === "Easy" || difficulty === "Medium" || difficulty === "Hard" ? difficulty : "Medium";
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
          recommendedPractice: { type: Type.STRING }
        },
        required: [
          "question",
          "topic",
          "difficulty",
          "options",
          "correctIndex",
          "explanation",
          "remediationTip",
          "recommendedPractice"
        ]
      };
      const prompt = `Generate 1 ${safeDifficulty} placement MCQ for ${domain} (${targetRole}).
Reinforce if relevant: ${misunderstoodTopics.join(", ") || "Any core topic"}
Recent topics: ${recentTopics.join(", ") || "None"}
Do not repeat: ${previousQuestions.join(" | ") || "None"}
Provide 4 distinct options, 0-based correctIndex (0-3), 2-sentence explanation, 1-sentence remediationTip, and 1-sentence recommendedPractice.`;
      const { data: raw, model, geminiMs } = await generateStructuredJson({
        endpoint: "/api/ai/adaptive/next-question",
        prompt,
        systemInstruction: "You are a fast adaptive placement assessment engine. Return one unambiguous, factually verified 4-option MCQ in compact JSON with 4 distinct options.",
        responseSchema: schema,
        profile: "fast",
        timeoutMs: 16e3,
        client: aiClient,
        validate: (obj) => {
          const q = sanitizeString(obj.question, 1e3);
          const opts = sanitizeStringList(obj.options, 4, 240);
          const uniqueOpts = new Set(opts.map((o) => o.toLowerCase()));
          return q.length >= 8 && opts.length === 4 && uniqueOpts.size === 4;
        }
      });
      const questionText = sanitizeString(raw.question, 1e3);
      const options2 = sanitizeStringList(raw.options, 4, 240);
      if (questionText.length < 8 || options2.length < 4) {
        throw new AiServiceError(
          "Adaptive engine generated an incomplete question or options list. Please retry.",
          502,
          "INVALID_AI_RESPONSE",
          true
        );
      }
      const rawIdx = Number(raw.correctIndex);
      const correctIndex = Number.isInteger(rawIdx) && rawIdx >= 0 && rawIdx < options2.length ? rawIdx : 0;
      sendTimedJson(
        res,
        {
          question: questionText,
          topic: sanitizeString(raw.topic, 80) || domain,
          difficulty: safeDifficulty,
          options: options2,
          correctIndex,
          explanation: sanitizeString(raw.explanation, 1500),
          remediationTip: sanitizeString(raw.remediationTip, 600),
          recommendedPractice: sanitizeString(raw.recommendedPractice, 400)
        },
        {
          endpoint: "/api/ai/adaptive/next-question",
          model,
          cacheHit: false,
          startedAt,
          geminiMs
        }
      );
    } catch (err) {
      sendJsonError(res, err);
    }
  });
  app.post("/api/ai/improvement-plan", async (req, res) => {
    try {
      const targetRole = sanitizeString(req.body?.targetRole, 120) || "Software Developer";
      const previousScore = req.body?.previousScore === null || req.body?.previousScore === void 0 ? null : clampScore(req.body?.previousScore);
      const currentScore = req.body?.currentScore === null || req.body?.currentScore === void 0 ? null : clampScore(req.body?.currentScore);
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
                expectedGain: { type: Type.STRING }
              },
              required: ["title", "category", "rationale", "expectedGain"]
            }
          }
        },
        required: ["summary", "progressNarrative", "nextSteps"]
      };
      const prompt = `Placement trajectory for ${targetRole}:
Prev: ${previousScore === null ? "None" : `${previousScore}/100`} | Now: ${currentScore === null ? "Incomplete" : `${currentScore}/100`}
Improved: ${improvedAreas.join(", ") || "None yet"}
Weaknesses: ${remainingWeaknesses.join(", ") || "All >= 70"}
Missed adaptive topics: ${adaptiveMisunderstoodTopics.join(", ") || "None"}
Return a 2-sentence summary, 2-sentence progressNarrative, and 4 high-leverage nextSteps with expectedGain.`;
      await runStructuredOrStreamed({
        req,
        res,
        endpoint: "/api/ai/improvement-plan",
        prompt,
        systemInstruction: "You are a concise data-driven campus placement advisor. Base guidance strictly on the provided metrics. Keep each rationale under 22 words.",
        responseSchema: schema,
        profile: "fast",
        timeoutMs: 2e4,
        expectedChars: 1100,
        stageLabel: "Synthesizing personalized improvement trajectory...",
        cache: aiInsightCache,
        cacheKey: buildCacheKey("improvement-plan", [
          targetRole,
          String(previousScore ?? "null"),
          String(currentScore ?? "null"),
          improvedAreas.join(","),
          remainingWeaknesses.join(","),
          adaptiveMisunderstoodTopics.join(",")
        ]),
        aiClient,
        validate: (obj) => sanitizeString(obj.summary, 1e3).length > 0 && Array.isArray(obj.nextSteps),
        transform: (raw) => ({
          summary: sanitizeString(raw.summary, 1e3),
          progressNarrative: sanitizeString(raw.progressNarrative, 1200),
          nextSteps: (Array.isArray(raw.nextSteps) ? raw.nextSteps : []).filter(isRecord).slice(0, 5).map((step) => ({
            title: sanitizeString(step.title, 140),
            category: sanitizeString(step.category, 60) || "General",
            rationale: sanitizeString(step.rationale, 350),
            expectedGain: sanitizeString(step.expectedGain, 160)
          }))
        })
      });
    } catch (err) {
      sendJsonError(res, err);
    }
  });
  app.use("/api", (_req, res) => {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.status(404).json({
      error: "Requested API endpoint does not exist.",
      code: "NOT_FOUND",
      retryable: false
    });
  });
  app.use("/api", (err, _req, res, _next) => {
    if (res.headersSent) {
      if (!res.writableEnded) res.end();
      return;
    }
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    if (err instanceof multer.MulterError) {
      const status = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
      const msg = err.code === "LIMIT_FILE_SIZE" ? "File exceeds the 5 MB upload limit. Please upload a smaller PDF or TXT resume." : `File upload error: ${err.message}`;
      res.status(status).json({ error: msg, code: "UPLOAD_ERROR", retryable: false });
      return;
    }
    if (isRecord(err) && err.type === "entity.too.large") {
      res.status(413).json({
        error: "Request payload is too large (max 1 MB). Please shorten the submitted content.",
        code: "PAYLOAD_TOO_LARGE",
        retryable: false
      });
      return;
    }
    if (err instanceof SyntaxError && isRecord(err) && "body" in err) {
      res.status(400).json({
        error: "Invalid JSON request body sent to API.",
        code: "INVALID_JSON",
        retryable: false
      });
      return;
    }
    sendJsonError(res, err);
  });
  return app;
}

// server/vercelHandler.ts
var cachedApp = null;
function getSharedApiApp() {
  if (!cachedApp) {
    cachedApp = createApiApp();
  }
  return cachedApp;
}
function normalizeVercelApiUrl(rawUrl) {
  const parsed = new URL(rawUrl || "/api", "http://localhost");
  const rewrittenPath = parsed.searchParams.get("__prepmate_path");
  if (rewrittenPath !== null) {
    parsed.searchParams.delete("__prepmate_path");
    const cleaned = rewrittenPath.replace(/^\/+/, "");
    const nextPath = cleaned ? `/api/${cleaned}` : "/api";
    const qs = parsed.searchParams.toString();
    return qs ? `${nextPath}?${qs}` : nextPath;
  }
  return `${parsed.pathname}${parsed.search}`;
}
function createVercelHandler(options) {
  let localApp = null;
  return async function vercelApiHandler(req, res) {
    try {
      const app = options ? localApp ??= createApiApp(options) : getSharedApiApp();
      const normalizedUrl = normalizeVercelApiUrl(req.url ?? "/api");
      try {
        req.url = normalizedUrl;
      } catch {
        Object.defineProperty(req, "url", {
          value: normalizedUrl,
          configurable: true,
          writable: true
        });
      }
      await new Promise((resolve, reject) => {
        let settled = false;
        const done = () => {
          if (!settled) {
            settled = true;
            resolve();
          }
        };
        res.once("finish", done);
        res.once("close", done);
        res.once("error", (err) => {
          if (!settled) {
            settled = true;
            reject(err);
          }
        });
        app(req, res);
      });
    } catch (err) {
      console.error("[PrepMate Vercel Handler] Unhandled request failure:", err);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(
          JSON.stringify({
            error: err instanceof Error && err.message ? err.message : "The AI backend encountered an unexpected server error. Please retry.",
            code: "INTERNAL_ERROR",
            retryable: true
          })
        );
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  };
}
var vercelHandler_default = createVercelHandler();
export {
  createVercelHandler,
  vercelHandler_default as default,
  normalizeVercelApiUrl
};
