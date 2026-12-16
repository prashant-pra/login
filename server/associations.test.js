import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { reportRows, associationCsv } from './associations.js';
import { createApp } from './index.js';
import { demoBooks } from './demo-books.js';
import { seed } from './seed.js';
import { MemoryStore, newWorkspace, tokenHash } from './workspaces.js';

const api = '/api/reports/cheque-associations';

test('report combines both links, preserves history and safely exports filtered leaves', () => {
  const state = seed();
  const bounced = state.leaves.find(leaf => leaf.number === '000102');
  bounced.status = 'Bounced';
  const legacy = state.leaves.find(leaf => leaf.number === '000104');
  legacy.cheque.booksSource = { kind: 'bills', id: '221', reference: 'BILL-0221', organisationId: '1001' };
  legacy.cheque.payee = '=Example "test"';
  const rows = reportRows(state, {});
  assert.deepEqual(rows.map(row => row.number), ['000104', '000106', '000102', '000101']);
  assert.equal(rows.find(row => row.number === '000106').status, 'Voided');
  assert.equal(rows.find(row => row.number === '000102').status, 'Bounced');
  assert.equal(rows[0].bill.linkedBy, 'Demo operator');
  assert.equal(reportRows(state, { kind: 'both' }).length, 1);
  assert.equal(reportRows(state, { kind: 'payment', q: 'PMT-1044', bank: 'sbi', book: 'sbi-01', from: '2026-12-09', to: '2026-12-09' })[0].number, '000101');
  assert.equal(reportRows(state, { status: 'Voided', book: 'hdfc-01' }).length, 0);
  assert.throws(() => reportRows(state, { from: '2026-02-30' }), { status: 422 });
  const csv = associationCsv(rows);
  assert.match(csv, /"000101".*"BILL-0220".*"PMT-1044"/);
  assert.match(csv, /"'=Example ""test"""/);
});

test('report endpoints paginate, retain saved associations offline and enforce tenant access', async t => {
  const store = new MemoryStore();
  const actor = { issuer: 'test', subject: 'reports-user', email: 'staff@example.test', name: 'Staff' };
  const other = { ...actor, subject: 'other-user' };
  const state = seed();
  for (let index = 0; index < 30; index++) {
    const leaf = structuredClone(state.leaves.find(item => item.number === '000101'));
    leaf.id = `history-${index}`;
    leaf.number = String(index + 500).padStart(6, '0');
    state.leaves.push(leaf);
  }
  const tenant = newWorkspace(actor, 'Report organisation', state);
  Object.assign(tenant, { booksOrgId: '1001', booksRegion: 'in', credentials: 'test' });
  await store.create(tenant);
  const otherTenant = await store.create(newWorkspace(other, 'Other organisation'));
  const expires = Date.now() + 60000;
  await store.putTemporary('session:' + tokenHash('one'), { identity: actor, workspaceId: tenant.id, expires }, expires);
  await store.putTemporary('session:' + tokenHash('two'), { identity: other, workspaceId: otherTenant.id, expires }, expires);
  let offline = false;
  let calls = 0;
  const provider = {
    ...demoBooks,
    async get(row, path, query) {
      calls++;
      assert.equal(row.id, tenant.id);
      if (offline) throw Object.assign(new Error('Zoho Books unavailable'), { status: 503 });
      return demoBooks.get(row, path, query);
    },
  };
  const { app, ready } = createApp({ store, provider, config: { origin: 'https://cheque.example.test' } });
  await ready;
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const send = (suffix, token = 'one') => fetch(base + api + suffix, { headers: token ? { Cookie: `cheque_session=${token}` } : {} });

  const first = await (await send('?kind=both')).json();
  const second = await (await send('?kind=both&page=2')).json();
  const download = await send('/export?kind=both');
  assert.equal(first.total, 31);
  assert.equal(first.rows.length, 25);
  assert.equal(second.rows.length, 6);
  assert.equal(download.headers.get('content-type'), 'text/csv; charset=utf-8');
  const csv = await download.text();
  assert.equal(csv.trimEnd().split('\r\n').length, first.total + 1);
  for (const row of [...first.rows, ...second.rows]) assert.ok(csv.includes(`"${row.number}"`));
  assert.equal(calls, 0);
  const id = '/sbi-01-000101';
  const live = await (await send(id)).json();
  assert.equal(live.bill.current.number, 'BILL-0220');
  assert.equal(live.payment.current.number, 'PMT-1044');
  assert.equal(calls, 2);
  offline = true;
  const saved = await (await send(id)).json();
  assert.equal(saved.bill.availability, 'unavailable');
  assert.equal(saved.bill.snapshot.amount, 18500);
  assert.equal(saved.payment.reference, 'PMT-1044');
  assert.equal((await send(id, 'two')).status, 404);
  assert.equal((await (await send('', 'two')).json()).total, 0);
  assert.equal((await (await send('/export', 'two')).text()).trimEnd().split('\r\n').length, 1);
  assert.equal((await send('', '')).status, 401);
});
