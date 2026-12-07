import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { consumeSseBuffer, parseBackendJsonBody } from './streamParser';

describe('consumeSseBuffer', () => {
  it('parses complete SSE events and preserves incomplete trailing buffer', () => {
    const chunk1 = 'event: stage\ndata: {"stage":"Working","progress":20}\n\nevent: preview\ndata: {"text":"Half';
    const r1 = consumeSseBuffer(chunk1);
    assert.equal(r1.events.length, 1);
    assert.equal(r1.events[0].event, 'stage');
    assert.equal(JSON.parse(r1.events[0].data).progress, 20);

    const r2 = consumeSseBuffer(`${r1.remainder} done"}\n\n: keepalive\n\nevent: result\ndata: {"ok":true}\n\n`);
    assert.equal(r2.events.length, 2);
    assert.equal(r2.events[0].event, 'preview');
    assert.equal(r2.events[1].event, 'result');
    assert.equal(r2.remainder, '');
  });
});

describe('parseBackendJsonBody', () => {
  it('returns parsed object on valid 200 JSON response', () => {
    const out = parseBackendJsonBody({
      ok: true,
      status: 200,
      contentType: 'application/json; charset=utf-8',
      rawText: '{"overallScore": 88}',
    });
    assert.equal(out.overallScore, 88);
  });

  it('surfaces backend structured JSON error message on non-2xx status', () => {
    assert.throws(
      () =>
        parseBackendJsonBody({
          ok: false,
          status: 429,
          contentType: 'application/json',
          rawText: '{"error":"Quota reached. Wait a moment.","code":"QUOTA_EXCEEDED"}',
        }),
      /Quota reached\. Wait a moment\./
    );
  });

  it('handles non-JSON HTML error pages cleanly by status code instead of crashing JSON.parse', () => {
    assert.throws(
      () =>
        parseBackendJsonBody({
          ok: false,
          status: 504,
          contentType: 'text/html',
          rawText: '<!DOCTYPE html><html><body>504 Gateway Timeout</body></html>',
        }),
      /timed out/i
    );
  });

  it('rejects 200 HTML SPA fallback with a clear non-JSON backend message', () => {
    assert.throws(
      () =>
        parseBackendJsonBody({
          ok: true,
          status: 200,
          contentType: 'text/html; charset=utf-8',
          rawText: '<!doctype html><html><body>SPA</body></html>',
        }),
      /unexpected non-JSON response/i
    );
  });
});
