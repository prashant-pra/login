import { randomBytes } from 'node:crypto';
import {
  applyBanks, applyUsers, audit, claimMembership, fetchBanks, fetchUsers, getRecord,
  integrationStatus, listRecords, publicUser, requireAdmin, setUserAccess, signInKey,
} from './books.js';
import { demoGrant } from './demo-books.js';
import { demoIdentity, fail, membership, newWorkspace, tokenHash } from './workspaces.js';
import { oauthChallenge } from './zoho.js';

const sessionDuration = 12 * 60 * 60 * 1000;
const oauthDuration = 10 * 60 * 1000;
const sessionCookie = 'cheque_session';
const sessionOptions = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' };

function cookie(req, name) {
  return (req.headers.cookie || '').split(';').map(value => value.trim()).find(value => value.startsWith(name + '='))?.slice(name.length + 1);
}

function cleanFields(input, fields) {
  const result = {};
  for (const [key, max] of Object.entries(fields)) {
    const value = input?.[key] ?? '';
    if (typeof value !== 'string' || value.trim().length > max) fail(422, `Invalid ${key}.`);
    result[key] = value.trim();
  }
  return result;
}

function company(input) {
  const result = cleanFields(input, { name: 100, businessEmail: 160, phone: 40, address: 350, gstin: 15 });
  if (!result.name) fail(422, 'Enter the organisation name.');
  if (result.businessEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result.businessEmail)) fail(422, 'Enter a valid business email.');
  result.gstin = result.gstin.toUpperCase();
  if (result.gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(result.gstin)) fail(422, 'Enter a valid GSTIN.');
  return result;
}

export function mountSettings(app, { store, provider, config, demoId, ready }) {
  const demo = Boolean(demoId);
  const grantKey = session => `grant:${session.key}:${session.workspaceId}`;

  async function sessionFor(req) {
    await ready;
    if (demo) return { key: 'demo', identity: demoIdentity, workspaceId: demoId };
    const value = cookie(req, sessionCookie);
    if (!value) return null;
    const key = 'session:' + tokenHash(value);
    const session = await store.getTemporary(key);
    return session ? { ...session, key } : null;
  }

  async function signedIn(req) {
    return await sessionFor(req) ?? fail(401, 'Sign in with Zoho to continue.');
  }

  async function useWorkspace(req, write, run, admin = false) {
    const session = await signedIn(req);
    if (!session.workspaceId) fail(403, 'Select an organisation to continue.');
    return store.withWorkspace(session.workspaceId, write, row => {
      const member = membership(row, session.identity);
      if (!member) fail(403, 'An organisation admin needs to activate your access.');
      if (admin) requireAdmin(member.role);
      return run(row, session.identity, member.role, session);
    });
  }

  function storeSession(key, session) {
    return store.putTemporary(key, { identity: session.identity, workspaceId: session.workspaceId, expires: session.expires }, session.expires);
  }

  async function startOAuth(mode, res, session) {
    const attempt = oauthChallenge(mode, session?.workspaceId);
    attempt.sessionKey = session?.key;
    await store.putTemporary('oauth:' + tokenHash(attempt.state), attempt, Date.now() + oauthDuration);
    res.cookie(`cheque_${mode}_state`, attempt.state, { ...sessionOptions, maxAge: oauthDuration });
    return provider.authorise(attempt);
  }

  async function completeOAuth(mode, req, res) {
    const state = req.query.state;
    if (typeof state !== 'string' || state !== cookie(req, `cheque_${mode}_state`)) fail(400, 'The Zoho consent session expired. Try again.');
    res.clearCookie(`cheque_${mode}_state`, sessionOptions);
    const attempt = await store.getTemporary('oauth:' + tokenHash(state), true);
    if (attempt?.mode !== mode || typeof req.query.code !== 'string') fail(400, 'Zoho did not complete authorisation. Try again.');
    if (mode === 'books') {
      await useWorkspace(req, false, async (_row, _actor, _role, session) => {
        if (session.key !== attempt.sessionKey || session.workspaceId !== attempt.workspaceId) fail(400, 'The authorisation was for a different session.');
        const grant = await provider.exchange(attempt, req.query.code, req.query.location);
        await store.putTemporary(grantKey(session), grant, Date.now() + oauthDuration);
      }, true);
      return res.redirect('/?view=settings&connected=select');
    }
    const identity = await provider.exchange(attempt, req.query.code, req.query.location);
    const value = randomBytes(32).toString('base64url');
    const previous = await sessionFor(req);
    if (previous) await store.deleteTemporary(previous.key);
    await storeSession('session:' + tokenHash(value), { identity, workspaceId: null, expires: Date.now() + sessionDuration });
    res.cookie(sessionCookie, value, { ...sessionOptions, maxAge: sessionDuration });
    res.redirect('/');
  }

  app.get('/api/session', async (req, res) => {
    const session = await sessionFor(req);
    if (!session) return res.json({ signedIn: false });
    const workspaces = await store.discover(session.identity);
    return res.json({
      signedIn: true, demo, identity: { name: session.identity.name, email: session.identity.email },
      activeId: workspaces.some(row => row.id === session.workspaceId) ? session.workspaceId : null, workspaces,
    });
  });
  if (!demo) {
    app.get('/api/auth/start', async (_req, res) => res.redirect(await startOAuth('login', res)));
    for (const [url, mode] of [['/api/auth/callback', 'login'], ['/api/books/connect/callback', 'books']]) {
      app.get(url, async (req, res) => {
        try { await completeOAuth(mode, req, res); }
        catch (error) {
          const message = error.status && error.status < 500 ? error.message : 'Zoho authorisation could not be completed.';
          res.redirect(`/?${new URLSearchParams({ view: mode === 'books' ? 'settings' : 'login', error: message })}`);
        }
      });
    }
    app.post('/api/auth/logout', async (req, res) => {
      const session = await sessionFor(req);
      if (session) await store.deleteTemporary(session.key);
      res.clearCookie(sessionCookie, sessionOptions);
      res.json({ signedIn: false });
    });
    app.post('/api/organisations', async (req, res) => {
      const session = await signedIn(req);
      const profile = company(req.body);
      const workspace = newWorkspace(session.identity, profile.name);
      workspace.document.profile = profile;
      await store.create(workspace);
      await storeSession(session.key, { ...session, workspaceId: workspace.id });
      res.status(201).json({ id: workspace.id });
    });
    app.post('/api/organisations/select', async (req, res) => {
      const session = await signedIn(req);
      const id = req.body?.id;
      if (!(await store.discover(session.identity)).some(row => row.id === id)) fail(403, 'An organisation admin needs to activate your access.');
      await store.withWorkspace(id, true, row => claimMembership(row, session.identity));
      await storeSession(session.key, { ...session, workspaceId: id });
      res.json({ id });
    });
  }

  app.get('/api/settings', async (req, res) => {
    res.json(await useWorkspace(req, false, (row, actor, role) => ({
      role, demo, organisation: row.document.profile,
      user: { name: actor.name, phone: '', ...row.document.profiles[signInKey(actor)], email: actor.email },
      integration: integrationStatus(row),
    })));
  });
  app.put('/api/settings/organisation', async (req, res) => {
    res.json(await useWorkspace(req, true, (row, actor) => {
      row.document.profile = company(req.body);
      audit(row.document, actor, 'Updated organisation settings', row.id);
      return row.document.profile;
    }, true));
  });
  app.put('/api/settings/profile', async (req, res) => {
    res.json(await useWorkspace(req, true, (row, actor) => {
      const profile = cleanFields(req.body, { name: 100, phone: 40 });
      if (!profile.name) fail(422, 'Enter your name.');
      row.document.profiles[signInKey(actor)] = profile;
      return { ...profile, email: actor.email };
    }));
  });
  app.get('/api/settings/users', async (req, res) => {
    res.json(await useWorkspace(req, false, row => ({
      owner: { name: row.owner.name, email: row.owner.email }, users: row.document.users.map(publicUser),
    }), true));
  });
  app.patch('/api/settings/users/:id', async (req, res) => {
    res.json(await useWorkspace(req, true, (row, actor) => setUserAccess(row, actor, req.params.id, req.body), true));
  });

  async function sync(req, type) {
    const startedAt = Date.now();
    const snapshot = await useWorkspace(req, false, row => row, true);
    if (!snapshot.booksOrgId || !snapshot.credentials) fail(409, 'Connect Zoho Books before fetching records.');
    const fetch = type === 'users' ? fetchUsers : fetchBanks;
    const apply = type === 'users' ? applyUsers : applyBanks;
    const items = await fetch(provider, snapshot);
    return useWorkspace(req, true, (row, actor) => {
      if (row.id !== snapshot.id || row.credentials !== snapshot.credentials || row.booksOrgId !== snapshot.booksOrgId) {
        fail(409, 'The Books connection changed. Fetch again.');
      }
      const last = row.document.integration[type];
      if (last?.startedAt > startedAt) return last;
      const result = apply(row, items, actor);
      result.startedAt = startedAt;
      return result;
    }, true);
  }

  app.post('/api/books/connect/start', async (req, res) => {
    const result = await useWorkspace(req, false, async (_row, _actor, _role, session) => {
      if (!demo) return { url: await startOAuth('books', res, session) };
      await store.putTemporary(grantKey(session), demoGrant, Date.now() + oauthDuration);
      return { select: true };
    }, true);
    res.json(result);
  });
  app.get('/api/books/organisations', async (req, res) => {
    res.json(await useWorkspace(req, false, async (row, _actor, _role, session) => {
      const grant = await store.getTemporary(grantKey(session));
      return {
        lockedId: row.booksOrgId,
        organisations: grant?.organisations.filter(item => !row.booksOrgId || row.booksOrgId === item.id) ?? [],
      };
    }, true));
  });
  app.post('/api/books/organisations', async (req, res) => {
    const result = await useWorkspace(req, true, async (row, actor, _role, session) => {
      const id = req.body?.id;
      if (row.booksOrgId && row.booksOrgId !== id) fail(409, 'This organisation is locked to its original Zoho Books organisation.');
      const grant = await store.getTemporary(grantKey(session));
      const selection = grant?.organisations.find(item => item.id === id);
      if (!selection) fail(422, 'Select an authorised Books organisation or reconnect.');
      row.booksOrgId = selection.id;
      row.booksRegion = provider.region;
      row.credentials = grant.credentials;
      row.document.integration.name = selection.name;
      audit(row.document, actor, 'Authorised Zoho Books', selection.id);
      return { key: grantKey(session), status: integrationStatus(row) };
    }, true);
    await store.deleteTemporary(result.key);
    const outcomes = await Promise.allSettled([sync(req, 'banks'), sync(req, 'users')]);
    const imports = Object.fromEntries(outcomes.map((outcome, index) => [
      index ? 'users' : 'banks',
      outcome.status === 'fulfilled' ? outcome.value : { error: outcome.reason.status ? outcome.reason.message : 'Fetch failed. Try again from Settings.' },
    ]));
    res.json({ ...result.status, ...imports });
  });
  app.post('/api/books/banks/sync', async (req, res) => res.json(await sync(req, 'banks')));
  app.post('/api/books/users/sync', async (req, res) => res.json(await sync(req, 'users')));

  app.get('/api/books/records/:kind', async (req, res) => {
    res.json(await useWorkspace(req, false, row => listRecords(provider, row, req.params.kind, req.query)));
  });
  app.get('/api/books/records/:kind/:id', async (req, res) => {
    res.json(await useWorkspace(req, false, row => getRecord(provider, row, req.params.kind, req.params.id)));
  });

  return { useWorkspace };
}
