import { isPlainObject } from './normalizers';

export interface ParsedSseEvent {
  event: string;
  data: string;
}

/**
 * Incrementally parses Server-Sent Events (SSE) frames from a streamed text buffer.
 * Returns completed events and the remaining trailing incomplete buffer.
 */
export function consumeSseBuffer(buffer: string): {
  events: ParsedSseEvent[];
  remainder: string;
} {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const blocks = normalized.split('\n\n');
  const remainder = blocks.pop() ?? '';
  const events: ParsedSseEvent[] = [];

  for (const block of blocks) {
    const trimmedBlock = block.trim();
    if (!trimmedBlock || trimmedBlock.startsWith(':')) {
      continue;
    }
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim() || 'message';
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length > 0) {
      events.push({ event: eventName, data: dataLines.join('\n') });
    }
  }

  return { events, remainder };
}

/**
 * Classifies an HTTP status + raw body + Content-Type into either a valid JSON object
 * or a clear, user-friendly error message (checking HTTP status and Content-Type BEFORE JSON.parse).
 */
export function parseBackendJsonBody(params: {
  ok: boolean;
  status: number;
  contentType: string;
  rawText: string;
}): Record<string, unknown> {
  const { ok, status, contentType, rawText } = params;
  const trimmed = rawText.trim();
  const looksJson =
    contentType.toLowerCase().includes('application/json') ||
    trimmed.startsWith('{') ||
    trimmed.startsWith('[');

  let parsed: unknown = null;
  if (trimmed && looksJson) {
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      parsed = null;
    }
  }

  if (!ok) {
    if (isPlainObject(parsed) && typeof parsed.error === 'string' && parsed.error.trim()) {
      throw new Error(parsed.error.trim());
    }
    if (status === 413) {
      throw new Error('The submitted file or text is too large. Please shorten it and retry.');
    }
    if (status === 429) {
      throw new Error('AI service rate limit reached. Please wait a few seconds and retry.');
    }
    if (status === 503) {
      throw new Error('AI service is temporarily busy. Please retry in a few seconds.');
    }
    if (status === 408 || status === 504 || status === 502) {
      throw new Error('The AI request timed out on the server. Please retry.');
    }
    if (status === 404) {
      throw new Error('Requested AI endpoint was not found. Please refresh the page.');
    }
    throw new Error(`AI request failed with status ${status}. Please retry.`);
  }

  if (!trimmed) {
    throw new Error('The AI backend returned an empty response. Please retry.');
  }

  if (!looksJson || !isPlainObject(parsed)) {
    throw new Error('The AI backend returned an unexpected non-JSON response. Please refresh and retry.');
  }

  return parsed;
}
