import express from 'express';
import { setTimeout as delay } from 'node:timers/promises';

export function serveClient(app, dist) {
  app.use(express.static(dist));
  app.get('/{*rest}', (_req, res) => res.sendFile('index.html', { root: dist }));
}

export async function waitForDatabase(store, log = console.error, wait = delay) {
  let interval = 2000;
  for (;;) {
    try {
      await store.init();
      return;
    } catch (error) {
      // Connection strings and database errors may include credentials or host details.
      const code = typeof error.code === 'string' && /^[A-Z0-9_]{2,32}$/.test(error.code) ? error.code : 'unavailable';
      log(`Cheque Desk: PostgreSQL startup check failed (${code}). Retrying in ${interval / 1000}s.`);
      await wait(interval);
      interval = Math.min(interval * 2, 30000);
    }
  }
}

export function createDeployment({ dist, configure, start, log = console.error }) {
  const app = express();
  const fallback = express.Router();
  let liveApp;
  let state = 'starting';
  let message = 'Cheque Desk is connecting to its database. Try again shortly.';

  app.get('/api/health', (_req, res) => {
    res.set('Cache-Control', 'no-store').status(liveApp ? 200 : 503).json({ status: state });
  });

  app.use((req, res, next) => (liveApp ?? fallback)(req, res, next));
  fallback.use('/api', (_req, res) => {
    res.set('Cache-Control', 'no-store').status(503).json({ error: message });
  });
  serveClient(fallback, dist);

  async function initialise() {
    let config;
    try {
      config = configure();
    } catch (error) {
      state = 'configuration-required';
      const hint = error instanceof TypeError ? 'PUBLIC_URL must be the HTTPS origin of Cheque Desk.' : error.message;
      message = `Cheque Desk setup is incomplete. ${hint}`;
      log(message);
      return;
    }

    try {
      liveApp = await start(config);
      state = 'ready';
    } catch {
      state = 'startup-failed';
      message = 'Cheque Desk could not initialise. Check the AppSail application log.';
      log(message);
    }
  }

  return { app, initialise };
}
