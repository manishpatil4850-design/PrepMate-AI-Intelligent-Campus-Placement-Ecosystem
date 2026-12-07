import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Express } from 'express';
import { createApiApp, type CreateApiAppOptions } from '../server/app.ts';

let cachedApp: Express | null = null;

function getSharedApiApp(): Express {
  if (!cachedApp) {
    cachedApp = createApiApp();
  }
  return cachedApp;
}

/**
 * Reconstructs the original `/api/...` path and query parameters whether the request
 * arrives directly or via Vercel's `/api/(.*)` -> `/api/index?__prepmate_path=$1` rewrite.
 */
export function normalizeVercelApiUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl || '/api', 'http://localhost');
  const rewrittenPath = parsed.searchParams.get('__prepmate_path');
  if (rewrittenPath !== null) {
    parsed.searchParams.delete('__prepmate_path');
    const cleaned = rewrittenPath.replace(/^\/+/, '');
    const nextPath = cleaned ? `/api/${cleaned}` : '/api';
    const qs = parsed.searchParams.toString();
    return qs ? `${nextPath}?${qs}` : nextPath;
  }
  return `${parsed.pathname}${parsed.search}`;
}

export function createVercelHandler(options?: CreateApiAppOptions) {
  const app = options ? createApiApp(options) : getSharedApiApp();
  return async function vercelApiHandler(req: IncomingMessage, res: ServerResponse): Promise<void> {
    req.url = normalizeVercelApiUrl(req.url ?? '/api');
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      res.once('finish', done);
      res.once('close', done);
      res.once('error', (err) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      });
      (app as unknown as (req: IncomingMessage, res: ServerResponse) => void)(req, res);
    });
  };
}

export default createVercelHandler();

