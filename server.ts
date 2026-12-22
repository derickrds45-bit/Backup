import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { apiRouter } from './src/server/routes.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const PORT = Number(process.env.PORT) || 3000;
  const distPath = path.resolve(__dirname, 'dist');
  const distIndexPath = path.join(distPath, 'index.html');
  const isProduction =
    process.env.NODE_ENV === 'production' ||
    (process.env.NODE_ENV !== 'development' && fs.existsSync(distIndexPath));

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    if (isProduction) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    // Never publicly expose uploaded document PDFs without authentication
    if (/^\/assets\/aistudio\/.*\.pdf$/i.test(req.path)) {
      return res.status(404).json({ error: 'Arquivo não disponível publicamente.' });
    }
    next();
  });
  // Allow larger JSON payloads only for full backup restores; cap all other routes at 2 MB
  app.use('/api/backup/restore', express.json({ limit: '15mb' }));
  app.use(express.json({ limit: '2mb' }));

  // Lightweight Cloud Run health probe endpoint
  app.get('/healthz', (_req, res) => {
    res.status(200).json({ ok: true, service: 'ava-control' });
  });

  // Prevent browser/proxy caching of authenticated API responses
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Mount API routes
  app.use('/api', apiRouter);
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Endpoint não encontrado.' });
  });

  // Sanitized JSON error handler for malformed payloads, oversized bodies, or unexpected API errors
  app.use(
    '/api',
    (
      err: { status?: number; statusCode?: number; type?: string },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      if (err?.type === 'entity.too.large' || err?.status === 413 || err?.statusCode === 413) {
        return res.status(413).json({ error: 'Payload excede o limite permitido.' });
      }
      if (err?.type === 'entity.parse.failed' || err?.status === 400 || err?.statusCode === 400) {
        return res.status(400).json({ error: 'Corpo JSON inválido.' });
      }
      console.error('Unhandled API middleware error:', err);
      return res.status(500).json({ error: 'Erro interno no servidor.' });
    }
  );

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.use((req, res, next) => {
      if (req.method !== 'GET') return next();
      if (fs.existsSync(distIndexPath)) {
        res.sendFile(distIndexPath);
      } else {
        res.status(503).send('AVA Control build output not found.');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(
      `AVA Control server running on http://0.0.0.0:${PORT} (${isProduction ? 'production' : 'development'})`
    );
  });

  const shutdown = () => {
    httpServer.close(() => {
      process.exit(0);
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start AVA Control server:', err);
  process.exit(1);
});
