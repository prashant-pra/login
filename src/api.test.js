import assert from 'node:assert/strict';
import { test } from 'node:test';
import { request } from './api.js';

test('a static preview that rewrites the session route to HTML displays a deployment error', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('<!doctype html><title>Cheque Desk</title>', {
    headers: { 'Content-Type': 'text/html' },
  }));

  await assert.rejects(request('/api/session'), /Open the AppSail deployment URL/);
});
