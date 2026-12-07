import 'dotenv/config';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import {
  SlidingWindowRateLimiter,
  createApiApp,
  type CreateApiAppOptions,
} from './server/app.ts';

export { SlidingWindowRateLimiter };

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

export interface CreateAppOptions extends CreateApiAppOptions {
  skipVite?: boolean;
}

export async function createApp(options: CreateAppOptions = {}) {
  const app = createApiApp(options);

  if (!IS_PROD && !options.skipVite && !process.env.VERCEL) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (IS_PROD && !process.env.VERCEL) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  return app;
}

if (!process.env.VERCEL && process.env.PREPMATE_SKIP_LISTEN !== '1') {
  createApp()
    .then((app) => {
      app.listen(PORT, '0.0.0.0', () => {
        console.log(`PrepMate AI server running on http://0.0.0.0:${PORT}`);
      });
    })
    .catch((err) => {
      console.error('Failed to start PrepMate AI server:', err);
      process.exit(1);
    });
}
