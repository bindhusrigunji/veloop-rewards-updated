import express from 'express';
import cors from 'cors';
import authRoutes from './routes/authRoutes.js';
import walletRoutes from './routes/walletRoutes.js';
import payoutRoutes from './routes/payoutRoutes.js';
import withdrawalRoutes from './routes/withdrawalRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import referralRoutes from './routes/referralRoutes.js';
import integrationRoutes from './routes/integrationRoutes.js';
import { getDBStatus, pingDB } from './db.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    next();
  });

  const configuredOrigins = (process.env.CORS_ORIGIN || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (process.env.APP_URL && !process.env.APP_URL.includes('MY_APP_URL')) {
    try {
      configuredOrigins.push(new URL(process.env.APP_URL).origin);
    } catch {
      // ignore malformed optional APP_URL
    }
  }
  const allowlist = new Set(configuredOrigins);

  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow same-origin requests, server-side calls, and tools without Origin header
        if (!origin) {
          callback(null, true);
          return;
        }
        if (allowlist.has(origin)) {
          callback(null, true);
          return;
        }
        // Allow localhost / loopback in non-production for Vite/dev previews
        if (
          process.env.NODE_ENV !== 'production' &&
          /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
        ) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization']
    })
  );
  app.use(
    express.json({
      limit: '100kb',
      verify: (req, _res, buf) => {
        (req as any).rawBody = buf;
      }
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '100kb' }));

  app.get('/api/health', async (_req, res) => {
    const dbStatus = getDBStatus();
    const ping = await pingDB();
    const isProduction = process.env.NODE_ENV === 'production';
    const isAtlasConnected = dbStatus.mode === 'atlas' && dbStatus.connected && ping.ok;
    const isHealthy = isProduction ? isAtlasConnected : dbStatus.connected && ping.ok;

    res.status(isHealthy ? 200 : 503).json({
      status: isHealthy ? 'healthy' : 'degraded',
      app: 'VELoop Rewards - Wallet & Payout System',
      environment: isProduction ? 'production' : 'development',
      database: {
        ...dbStatus,
        persistent: dbStatus.mode === 'atlas' && dbStatus.connected && ping.ok,
        pingOk: ping.ok,
        latencyMs: ping.latencyMs,
        readyState: ping.readyState
      },
      timestamp: new Date().toISOString()
    });
  });

  // In production, fail fast with 503 rather than buffering or falling back to embedded storage
  app.use('/api', (req, res, next) => {
    if (req.path === '/health') {
      next();
      return;
    }
    const dbStatus = getDBStatus();
    if (process.env.NODE_ENV === 'production' && (!dbStatus.connected || dbStatus.mode !== 'atlas')) {
      res.status(503).json({
        success: false,
        message: 'Production database unavailable: MongoDB Atlas connection failed.',
        errorCategory: dbStatus.errorCategory || 'UNKNOWN',
        envSource: dbStatus.envSource
      });
      return;
    }
    next();
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/wallet', walletRoutes);
  app.use('/api/payout', payoutRoutes);
  app.use('/api/withdrawals', withdrawalRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/referrals', referralRoutes);
  app.use('/api/integrations', integrationRoutes);

  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.log('Handled server error:', err?.message || 'Unknown error');
    const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
    res.status(status).json({
      success: false,
      message: status >= 500 ? 'Internal Server Error' : err?.message || 'Bad Request'
    });
  });

  return app;
}
