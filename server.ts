import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { createApiApp } from './api/index';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

async function createServer() {
  const app = createApiApp();

  // Vite dev middleware or production static assets
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });

    app.use(async (req, res, next) => {
      if (req.path === '/@vite/client') {
        try {
          const transformed = await vite.transformRequest('/@vite/client');
          if (transformed?.code) {
            const startMarker =
              'const transport = normalizeModuleRunnerTransport((() => {';
            const endMarker = '})());\nlet willUnload = false;';
            const startIdx = transformed.code.indexOf(startMarker);
            const endIdx = transformed.code.indexOf(endMarker);

            let safeCode = transformed.code;
            if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
              safeCode =
                transformed.code.slice(0, startIdx) +
                'const transport = normalizeModuleRunnerTransport({ connect() {}, disconnect() {}, send() {} });\nlet willUnload = false;' +
                transformed.code.slice(endIdx + endMarker.length);
            }

            safeCode = safeCode.replace(
              /setupForwardConsoleHandler\s*\(\s*transport\s*,\s*forwardConsole\s*\)\s*;?/g,
              '/* Console forwarding disabled */'
            );

            res.setHeader('Content-Type', 'application/javascript');
            res.setHeader('Cache-Control', 'no-cache');
            res.status(200).send(safeCode);
            return;
          }
        } catch (err) {
          console.warn('Failed to patch /@vite/client:', err);
        }
      }
      next();
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Web-tutor server running on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start Web-tutor server:', err);
  process.exit(1);
});
