import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createDeployment } from './deployment.js';
import { liveConfig } from './zoho.js';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));

async function listen(t, app) {
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

test('AppSail can serve a setup error when live settings are missing', async t => {
  const deployment = createDeployment({
    dist,
    configure: () => liveConfig({}),
    start: () => assert.fail('The live server requires valid configuration'),
    log: () => {},
  });
  const url = await listen(t, deployment.app);
  await deployment.initialise();

  const health = await fetch(`${url}/api/health`);
  assert.equal(health.status, 503);
  assert.deepEqual(await health.json(), { status: 'configuration-required' });
  const session = await fetch(`${url}/api/session`);
  assert.equal(session.status, 503);
  assert.match((await session.json()).error, /Set DATABASE_URL/);
});

test('AppSail accepts requests while PostgreSQL initialises and serves the live API when ready', async t => {
  const liveApp = express();
  const session = { signedIn: false, workspaces: [], activeId: null };
  liveApp.get('/api/session', (_req, res) => res.json(session));
  const start = Promise.withResolvers();
  const deployment = createDeployment({ dist, configure: () => ({}), start: () => start.promise });
  const url = await listen(t, deployment.app);
  const startup = deployment.initialise();

  const pending = await fetch(`${url}/api/health`);
  assert.equal(pending.status, 503);
  assert.deepEqual(await pending.json(), { status: 'starting' });

  start.resolve(liveApp);
  await startup;
  const ready = await fetch(`${url}/api/health`);
  assert.equal(ready.status, 200);
  assert.deepEqual(await ready.json(), { status: 'ready' });
  assert.deepEqual(await (await fetch(`${url}/api/session`)).json(), session);
});
