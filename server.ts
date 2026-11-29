/**
 * Kretz Full-Stack Server
 * Mounts Express API (/api/v1) and Vite dev middlewares on port 3000
 */

import express, { Request, Response } from 'express';
import http from 'http';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import fs from 'fs';
import dotenv from 'dotenv';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Self-bootstrap tsx if running under plain node (e.g. npm start / node server.ts)
const isTsxActive = process.execArgv.some(arg => arg.includes('tsx')) || 
                    Boolean(process.env.NODE_OPTIONS?.includes('tsx')) ||
                    process.env.__TSX_BOOTSTRAPPED__ === 'true';

if (!isTsxActive) {
  const child = spawn(process.execPath, ['--import', 'tsx', ...process.argv.slice(1)], {
    stdio: 'inherit',
    env: { ...process.env, __TSX_BOOTSTRAPPED__: 'true' },
  });
  child.on('exit', (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    else process.exit(code ?? 0);
  });
} else {
  runServer();
}

async function runServer() {
  const [
    { default: v1Routes },
    { correlationAndTimingMiddleware, authenticateToken, validateCsrf, errorHandler },
    { logger },
    { validateAdminEnvironment },
    { attachSupportWebSocket },
    { getBetterAuth }
  ] = await Promise.all([
    import('./server/routes'),
    import('./server/middleware'),
    import('./server/logger'),
    import('./server/adminAuth'),
    import('./server/supportMessenger'),
    import('./server/betterAuth')
  ]);

  // Global resilience listeners to prevent unexpected dev server process exits
  process.on('uncaughtException', (err: any) => {
    console.error('[server] Uncaught Exception caught safely:', err?.message || err);
  });

  process.on('unhandledRejection', (reason: any) => {
    console.error('[server] Unhandled Rejection caught safely:', reason?.message || reason);
  });

  async function startServer() {
    const app = express();
  const server = http.createServer(app);
  attachSupportWebSocket(server);

  // Resolve port and environment for both AI Studio dev server and Cloud deployments (Cloud Run, etc.)
  const portArgIndex = process.argv.indexOf('--port');
  const portArg = portArgIndex !== -1 && process.argv[portArgIndex + 1] ? parseInt(process.argv[portArgIndex + 1], 10) : null;
  const isProd = process.env.NODE_ENV === 'production';
  const PORT = portArg || (process.env.PORT ? parseInt(process.env.PORT, 10) : 3000);

  // Body Parsers (preserve rawBody for webhook HMAC signature verification)
  app.use(express.json({ limit: '25mb', verify: (req, _res, buffer) => { (req as any).rawBody = buffer.toString('utf8'); } }));
  app.use(express.urlencoded({ extended: true, limit: '4mb' }));

  // CORS: never wildcard with credentials. Production only allows same-origin requests and
  // origins listed in ALLOWED_ORIGINS (comma-separated). Non-production reflects any origin
  // so AI Studio / preview hosts keep working.
  const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);

  const CAPACITOR_ORIGINS = ['https://localhost', 'http://localhost', 'capacitor://localhost'];

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      let sameOrigin = false;
      try {
        sameOrigin = new URL(origin).host === req.headers.host;
      } catch (_) {}
      const normalizedOrigin = origin.replace(/\/$/, '');
      const allowed =
        !isProd ||
        sameOrigin ||
        allowedOrigins.includes(normalizedOrigin) ||
        CAPACITOR_ORIGINS.includes(normalizedOrigin);
      res.header('Vary', 'Origin');
      if (allowed) {
        res.header('Access-Control-Allow-Origin', origin);
        res.header('Access-Control-Allow-Credentials', 'true');
        res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, PATCH, OPTIONS');
        res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization, X-Request-Id, X-CSRF-Token, X-XSRF-Token');
        res.header('Access-Control-Expose-Headers', 'X-Request-Id, X-CSRF-Token');
      } else if (req.method === 'OPTIONS') {
        return res.sendStatus(403);
      }
    }
    if (req.method === 'OPTIONS') {
      return res.sendStatus(origin ? 200 : 204);
    }
    next();
  });

  // Enforce HTTPS in production environments behind proxies
  app.use((req, res, next) => {
    if (process.env.NODE_ENV === 'production' && req.headers['x-forwarded-proto'] && req.headers['x-forwarded-proto'] !== 'https') {
      return res.redirect(301, `https://${req.headers.host}${req.url}`);
    }
    next();
  });

  // Startup Administrator Environment Validation
  const adminEnv = validateAdminEnvironment();
  logger.log({
    level: 'info',
    category: 'security',
    requestId: 'server-boot',
    eventType: 'ADMIN_AUTH_VALIDATION',
    outcome: 'success',
    message: `Administrator authentication engine initialized in mode: ${adminEnv.mode}`,
    metadata: { mode: adminEnv.mode, isProduction: process.env.NODE_ENV === 'production' }
  });

  // Correlation IDs and Request Timing
  app.use(correlationAndTimingMiddleware);

  // Better Auth endpoints must run before legacy bearer-token middleware.
  // The existing dashboard auth UI is migrated in a later cutover step.
  if (process.env.DATABASE_URL && process.env.BETTER_AUTH_SECRET) {
    const { toNodeHandler } = await import('better-auth/node');
    app.all('/api/auth/*', toNodeHandler(getBetterAuth()));
  }

  // Authentication Context
  app.use(authenticateToken);

  // CSRF Protection for state-changing operations
  app.use(validateCsrf);

  // Health endpoint
  app.get(['/api/health', '/api/v1/health'], (req: Request, res: Response) => {
    const metrics = logger.computeMetrics();
    res.json({
      status: metrics.healthy ? 'healthy' : 'degraded',
      platform: 'Kretz Prime Real Estate Platform API',
      version: '1.0.0',
      apiVersion: 'v1',
      timestamp: new Date().toISOString(),
      uptimeSeconds: metrics.uptimeSeconds,
      requestId: (req as any).id
    });
  });

  // Zoho Domain Verification Endpoint
  app.get(['/zoho-domain-verification.html', '/zoho-domain-verification_8faa2c8b.html'], (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.status(200).send('38305949');
  });

  // Direct Android APK download endpoint when built locally
  app.get('/download/android-apk', (_req: Request, res: Response) => {
    const apkCandidates = [
      path.resolve(__dirname, 'android/app/build/outputs/apk/release/app-release.apk'),
      path.resolve(__dirname, 'android/app/build/outputs/apk/debug/app-debug.apk'),
    ];
    const apkPath = apkCandidates.find((candidate) => fs.existsSync(candidate));
    if (!apkPath) {
      return res.status(404).json({
        success: false,
        error: 'Android APK has not been compiled on this server yet.',
        code: 'APK_NOT_BUILT',
      });
    }
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', 'attachment; filename="lagence-kretz.apk"');
    return res.sendFile(apkPath);
  });

  // Versioned API Routes (/api/v1)
  app.use('/api/v1', v1Routes);

  // Legacy API fallback (/api)
  app.use('/api', v1Routes);

  // Direct auth route fallback (/auth/* -> v1Routes /auth/*)
  app.use('/auth', (req, res, next) => {
    req.url = '/auth' + req.url;
    v1Routes(req, res, next);
  });

  // Error handling for /api and /auth routes
  app.use(['/api', '/auth'], errorHandler);

  // In development, mount Vite dev server middlewares
  if (!isProd) {
    const vite = await createViteServer({
      server: { 
        middlewareMode: true,
        host: '0.0.0.0',
        port: PORT,
        hmr: false,
        ws: false,
        watch: null
      },
      appType: 'custom',
    });
    app.use(vite.middlewares);
    app.use(express.static(path.resolve(__dirname, 'public')));

    // Fallback for HTML navigation routes
    app.use('*', async (req, res, next) => {
      const url = req.originalUrl;
      if (url.startsWith('/api') || url.startsWith('/auth')) {
        return next();
      }
      try {
        let template = fs.readFileSync(path.resolve(__dirname, 'index.html'), 'utf-8');
        template = await vite.transformIndexHtml(url, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
      } catch (e) {
        next(e);
      }
    });
  } else {
    // Production static file serving
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (req, res) => {
      if (req.originalUrl.startsWith('/api') || req.originalUrl.startsWith('/auth')) {
        return res.status(404).json({ success: false, error: 'Endpoint not found', code: 'NOT_FOUND' });
      }
      const distIndexPath = path.resolve(__dirname, 'dist', 'index.html');
      if (fs.existsSync(distIndexPath)) {
        res.sendFile(distIndexPath);
      } else {
        res.sendFile(path.resolve(__dirname, 'index.html'));
      }
    });
  }

  server.on('error', (err: any) => {
    if (err.code === 'EADDRINUSE') {
      console.warn(`[server] Port ${PORT} already in use. Retrying in 1s...`);
      setTimeout(() => {
        try {
          server.close();
        } catch (_) {}
        server.listen(PORT, '0.0.0.0');
      }, 1000);
    } else {
      console.error('[server] Unhandled server error:', err);
    }
  });

  const handleShutdown = () => {
    try {
      server.close(() => {
        process.exit(0);
      });
    } catch (_) {
      process.exit(0);
    }
    setTimeout(() => process.exit(0), 1000);
  };

  process.on('SIGTERM', handleShutdown);
  process.on('SIGINT', handleShutdown);

  server.listen(PORT, '0.0.0.0', () => {
    logger.log({
      level: 'info',
      category: 'system',
      requestId: 'req-boot',
      eventType: 'SERVER_LISTENING',
      outcome: 'success',
      message: `Kretz Unified Full-Stack Platform running on port ${PORT} (/api/v1 and frontend)`
    });
    console.log(`> Kretz Unified Server running on http://0.0.0.0:${PORT}`);
  });
}

  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    // Retry instead of immediately exiting the process
    setTimeout(() => {
      startServer().catch((e) => console.error('Secondary start failure:', e));
    }, 2000);
  });
}

