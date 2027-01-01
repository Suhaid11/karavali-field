import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';

import { shutdownTrustedAdminApp } from './src/server/firebaseAdmin.ts';
import { createFirebaseAuthHelperProxy } from './src/server/authProxy.ts';
import { attachTrustedApiRoutes } from './src/server/trustedApp.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = path.resolve(__dirname, 'dist');
const DIST_INDEX = path.resolve(DIST_DIR, 'index.html');

function resolveProductionMode(): boolean {
  if (process.env.NODE_ENV === 'production') {
    return true;
  }
  const hasDistIndex = fs.existsSync(DIST_INDEX);
  if (!hasDistIndex) {
    return false;
  }
  if (process.env.npm_lifecycle_event === 'start') {
    return true;
  }
  const runningUnderTsx = process.execArgv.some((arg) => arg.includes('tsx'));
  if (process.env.K_SERVICE && process.env.npm_lifecycle_event !== 'dev' && !runningUnderTsx) {
    return true;
  }
  return false;
}

async function startServer() {
  const isProduction = resolveProductionMode();
  const app = express();

  // Transparent Firebase Auth helper reverse proxy (`/__/auth/*` -> `https://karavali-feild-route.firebaseapp.com/__/auth/*`)
  // Mounted BEFORE `attachTrustedApiRoutes` (`express.json()`) so raw request bytes, query strings,
  // form-encoded POST bodies, and multi-valued Set-Cookie headers pass through unmodified.
  app.use('/__/auth', createFirebaseAuthHelperProxy());

  const { getEnvStatus } = attachTrustedApiRoutes(app, {
    isFrontendReady: () => (!isProduction ? true : fs.existsSync(DIST_INDEX)),
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: disableHmr ? null : {},
      },
      plugins: disableHmr
        ? [
            {
              name: 'disable-vite-client-ws',
              transform(code, id) {
                if (id.includes('/vite/dist/client/client.mjs')) {
                  return code
                    .replace(
                      'transport.connect(createHMRHandler(handleMessage));',
                      '/* HMR WebSocket disabled when DISABLE_HMR=true */'
                    )
                    .replace(
                      'else throw new SendBeforeConnectError("send was called before connect");',
                      'else return;'
                    );
                }
              },
            },
          ]
        : [],
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use('/api', (_req, res) => {
      res.status(404).json({
        ok: false,
        code: 'API_NOT_FOUND',
        message: 'API route not found.',
      });
    });

    // Never expose source maps or hidden/config files in production
    app.use((req, res, next) => {
      const reqPath = req.path || '';
      if (reqPath.endsWith('.map') || /(^|\/)\./.test(reqPath)) {
        res.status(404).end();
        return;
      }
      next();
    });

    app.use(
      express.static(DIST_DIR, {
        dotfiles: 'ignore',
        index: 'index.html',
        fallthrough: true,
      }),
    );

    // Missing static assets (paths with file extensions) return 404 rather than index.html
    app.get('*', (req, res) => {
      const baseName = path.posix.basename(req.path || '');
      if (baseName.includes('.')) {
        res.status(404).send('Not found');
        return;
      }
      if (fs.existsSync(DIST_INDEX)) {
        res.sendFile(DIST_INDEX);
        return;
      }
      res.status(503).send('Application bundle is not built yet.');
    });
  }

  const defaultPort = isProduction ? 8080 : 3000;
  const port = Number(process.env.PORT) || defaultPort;
  const server = app.listen(port, '0.0.0.0', () => {
    try {
      const envStatus = getEnvStatus();
      console.log(
        `Karavali Field server running at http://0.0.0.0:${port} [mode=${isProduction ? 'production' : 'development'}] [trustedPosting=${envStatus.enabled ? `${envStatus.mode}:${envStatus.projectId}` : `disabled:${envStatus.reasonCode}`}]`,
      );
    } catch {
      console.log(`Karavali Field server running at http://0.0.0.0:${port}`);
    }
  });

  const gracefulShutdown = async () => {
    await shutdownTrustedAdminApp();
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', () => void gracefulShutdown());
  process.on('SIGINT', () => void gracefulShutdown());
}

startServer().catch((err) => {
  console.error('Server failed to start:', err);
  process.exit(1);
});
