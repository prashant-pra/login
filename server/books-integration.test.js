import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from './index.js';
import { demoBooks } from './demo-books.js';
import { MemoryStore, newWorkspace, tokenHash } from './workspaces.js';
import { seed } from './seed.js';

const origin = 'https://cheque.example.test';
const owner = { issuer: 'zoho-test', subject: 'owner', name: 'Owner', email: 'owner@example.test' };
const operator = { issuer: 'zoho-test', subject: 'operator', name: 'Meera Shah', email: 'meera@example.test' };

async function start(t, options) {
  const { app, ready } = createApp(options);
  await ready;
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  return (path, method = 'GET', body, auth, headers = {}) => fetch(base + '/api' + path, {
    method, redirect: 'manual',
    headers: {
      Origin: origin,
      ...(auth && { Cookie: `cheque_session=${auth}` }),
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test('Books connection, records and a recorded cheque link run through the demo API', async t => {
  let extraBank = false;
  const provider = {
    ...demoBooks,
    async get(row, resource, query) {
      const response = await demoBooks.get(row, resource, query);
      if (resource === 'bankaccounts' && extraBank) return {
        ...response,
        bankaccounts: [...response.bankaccounts, {
          account_id: '303', account_type: 'bank', bank_name: 'ICICI Bank', account_name: 'Operating account',
          account_number: '12340077', is_active: true, currency_code: 'INR',
        }],
      };
      return response;
    },
  };
  const send = await start(t, { provider });
  assert.equal((await send('/books/records/bills')).status, 409);
  assert.equal((await send('/books/connect/start', 'POST')).status, 200);
  const choices = await (await send('/books/organisations')).json();
  assert.equal(choices.organisations.length, 2);
  const results = await Promise.all(choices.organisations.map(org => send('/books/organisations', 'POST', { id: org.id })));
  assert.deepEqual(results.map(response => response.status).sort(), [200, 409]);
  const selected = await results.find(response => response.ok).json();
  assert.equal(selected.users.added, 2);
  assert.equal(selected.banks.added, 0);
  extraBank = true;
  assert.equal((await (await send('/books/banks/sync', 'POST')).json()).added, 1);
  assert.equal((await (await send('/books/banks/sync', 'POST')).json()).added, 0);
  const register = await (await send('/state')).json();
  assert.equal(register.banks.find(bank => bank.booksAccountId === '303').account, 'Operating account · •••• 0077');
  assert.equal(register.books.find(book => book.id === 'sbi-01').bankId, 'sbi');
  const users = await (await send('/settings/users')).json();
  assert.ok(users.users.every(user => user.status === 'inactive'));
  assert.equal(users.users.find(user => user.booksRole === 'admin').role, 'operator');
  assert.equal((await send('/settings/users/' + users.users[0].id, 'PATCH', { status: 'active', role: 'operator' })).status, 200);
  assert.equal((await (await send('/books/users/sync', 'POST')).json()).added, 0);
  assert.equal((await (await send('/settings/users')).json()).users[0].status, 'active');
  const bills = await (await send('/books/records/bills?page=1&q=Gujarat')).json();
  assert.equal(bills.records.length, 1);
  assert.equal(bills.records[0].balance, 18320.75);
  const payment = await (await send('/books/records/payments/1042')).json();
  assert.deepEqual(payment.chequeNumbers, ['000109']);
  const link = { leafId: 'sbi-01-000109', confirmed: true };
  assert.equal((await send('/books/payments/1042/link', 'POST', { ...link, leafId: 'sbi-01-000110' })).status, 409);
  const linked = await send('/books/payments/1042/link', 'POST', link);
  assert.equal(linked.status, 200);
  assert.equal((await linked.json()).status, 'Issued');
  assert.equal((await send('/books/payments/1042/link', 'POST', link)).status, 409);
});

test('live route membership is scoped per workspace and suspension blocks the current session', async t => {
  const store = new MemoryStore();
  const first = newWorkspace(owner, 'First', seed());
  first.booksOrgId = '1001';
  first.booksRegion = 'in';
  first.credentials = 'test';
  await store.create(first);
  const second = newWorkspace({ ...owner, subject: 'other' }, 'Second', seed());
  await store.create(second);
  const saveSession = (token, identity, workspaceId) => {
    const expires = Date.now() + 60000;
    return store.putTemporary('session:' + tokenHash(token), { identity, workspaceId, expires }, expires);
  };
  await saveSession('owner', owner, first.id);
  await saveSession('operator', operator, null);
  await saveSession('other', second.owner, second.id);

  let sourceActive = true;
  let failPage = false;
  let paid = false;
  const provider = {
    ...demoBooks,
    async get(row, resource, query) {
      if (resource === 'users') {
        if (query.page === 2) {
          assert.ok(failPage);
          throw Object.assign(new Error('Upstream fetch failed.'), { status: 503 });
        }
        const response = await demoBooks.get(row, resource, query);
        return { users: sourceActive ? response.users : [], page_context: { has_more_page: failPage } };
      }
      if (resource === 'bills/218' && paid) {
        const response = await demoBooks.get(row, resource, query);
        return { bill: { ...response.bill, status: 'paid', balance: 0 } };
      }
      return demoBooks.get(row, resource, query);
    },
  };
  const send = await start(t, { store, config: { origin }, provider });
  assert.equal((await send('/state')).status, 401);
  assert.equal((await send('/settings/organisation', 'PUT', { name: 'Cross origin' }, 'owner', { Origin: 'https://other.example.test' })).status, 403);
  assert.equal((await send('/organisations/select', 'POST', { id: first.id }, 'other')).status, 403);
  assert.equal((await send('/books/users/sync', 'POST', undefined, 'owner')).status, 200);
  const directory = await (await send('/settings/users', 'GET', undefined, 'owner')).json();
  const user = directory.users.find(candidate => candidate.email === operator.email);
  assert.equal((await send('/organisations/select', 'POST', { id: first.id }, 'operator')).status, 403);
  assert.equal((await send(`/settings/users/${user.id}`, 'PATCH', { status: 'active', role: 'operator' }, 'owner')).status, 200);
  assert.equal((await send('/organisations/select', 'POST', { id: first.id }, 'operator')).status, 200);
  assert.equal((await send('/state', 'GET', undefined, 'operator')).status, 200);
  assert.equal((await send('/books/users/sync', 'POST', undefined, 'operator')).status, 403);
  assert.equal((await send('/templates', 'POST', { bankId: 'sbi', name: 'Prohibited template' }, 'operator')).status, 403);

  const bill = await (await send('/books/records/bills/218', 'GET', undefined, 'operator')).json();
  paid = true;
  const stale = await send('/cheques', 'POST', {
    bookId: 'sbi-01', leafId: 'sbi-01-000105', payee: bill.payee,
    amount: String(bill.balance), date: '2026-12-16', type: 'A/C payee', memo: '', booksBillId: bill.id,
  }, 'operator');
  assert.equal(stale.status, 409);

  sourceActive = false;
  failPage = true;
  assert.equal((await send('/books/users/sync', 'POST', undefined, 'owner')).status, 503);
  assert.equal((await send('/state', 'GET', undefined, 'operator')).status, 200);
  failPage = false;
  assert.equal((await send('/books/users/sync', 'POST', undefined, 'owner')).status, 200);
  assert.equal((await send('/state', 'GET', undefined, 'operator')).status, 403);
  sourceActive = true;
  assert.equal((await send('/books/users/sync', 'POST', undefined, 'owner')).status, 200);
  assert.equal((await send('/state', 'GET', undefined, 'operator')).status, 403);
  assert.equal((await send(`/settings/users/${user.id}`, 'PATCH', { status: 'active', role: 'operator' }, 'owner')).status, 200);
  assert.equal((await send('/state', 'GET', undefined, 'operator')).status, 200);
  assert.equal((await send('/settings', 'GET', undefined, 'other').then(response => response.json())).organisation.name, 'Second');
});

test('Books consent callback is scoped to its initiating session and used once', async t => {
  const store = new MemoryStore();
  const workspace = await store.create(newWorkspace(owner, 'Test organisation'));
  const expires = Date.now() + 60000;
  await store.putTemporary('session:' + tokenHash('owner'), { identity: owner, workspaceId: workspace.id, expires }, expires);
  let exchanges = 0;
  const provider = {
    ...demoBooks,
    authorise: attempt => `https://accounts.example.test/auth?state=${attempt.state}`,
    async exchange() {
      exchanges++;
      return { credentials: 'encrypted-refresh-test', organisations: [{ id: '1001', name: 'Test Books' }] };
    },
  };
  const send = await start(t, { store, config: { origin }, provider });
  const startConsent = await send('/books/connect/start', 'POST', undefined, 'owner');
  const url = new URL((await startConsent.json()).url);
  const state = url.searchParams.get('state');
  const callback = `/books/connect/callback?state=${state}&code=test-code`;
  const callbackCookie = { Cookie: `cheque_session=owner; cheque_books_state=${state}` };
  const missingCookie = await send(callback, 'GET', undefined, 'owner');
  assert.match(missingCookie.headers.get('location'), /error=/);
  assert.equal(exchanges, 0);
  assert.equal((await send(callback, 'GET', undefined, undefined, callbackCookie)).headers.get('location'), '/?view=settings&connected=select');
  assert.equal(exchanges, 1);
  assert.match((await send(callback, 'GET', undefined, undefined, callbackCookie)).headers.get('location'), /error=/);
  assert.equal(exchanges, 1);
  const choices = await (await send('/books/organisations', 'GET', undefined, 'owner')).json();
  assert.deepEqual(choices.organisations, [{ id: '1001', name: 'Test Books' }]);
  const confirmed = await (await send('/books/organisations', 'POST', { id: '1001' }, 'owner')).json();
  assert.equal(confirmed.organisationId, '1001');
  assert.equal(confirmed.credentials, undefined);
  assert.equal((await send('/books/organisations', 'POST', { id: '1002' }, 'owner')).status, 409);
});
