import express from 'express';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { accountTypes, dateBoxLabels, fields, pointsPerMm, types } from '../shared/cheque.js';
import { bookLeaves, seed, template as starterTemplate } from './seed.js';
import { chequeLayoutIssues, renderCheque } from './print.js';
import { MemoryStore, PostgresStore, demoIdentity, fail, newWorkspace } from './workspaces.js';
import { demoBooks } from './demo-books.js';
import { checkBill, getRecord, validatePayment } from './books.js';
import { mountSettings } from './settings.js';
import { createZoho, liveConfig } from './zoho.js';
import { createDeployment, serveClient, waitForDatabase } from './deployment.js';
import { captureAssociation, mountAssociationReports } from './associations.js';

const dist = path.resolve(import.meta.dirname, '../dist');

function lookup(items, id, label) {
  return items.find(item => item.id === id) ?? fail(404, `${label} was not found.`);
}

export function createApp({ store = new MemoryStore(), config = null, provider = demoBooks, storeReady = false } = {}) {
  const app = express();
  const demo = !config;
  const sampleWorkspace = demo ? newWorkspace(demoIdentity, 'Cheque Desk demo', seed()) : null;
  const ready = (storeReady ? Promise.resolve() : store.init()).then(() => demo && store.create(sampleWorkspace));
  app.use(express.json({ limit: '40kb' }));
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!demo && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('origin') !== config.origin) {
      return res.status(403).json({ error: 'This request must come from Cheque Desk.' });
    }
    next();
  });

  const { useWorkspace } = mountSettings(app, { store, provider, config, demoId: sampleWorkspace?.id, ready });
  mountAssociationReports(app, { useWorkspace, provider });
  const register = (method, url, action, admin = false) => app[method](url, async (req, res) => {
    let status = 200;
    const response = {
      status(value) { status = value; return response; },
      json(value) { return { value }; },
      pdf(bytes) { return { bytes }; },
    };
    const result = await useWorkspace(req, method !== 'get', (row, actor, role) => {
      const state = row.document.register;
      function addEvent(leaf, label) {
        const event = {
          label, date: new Date().toISOString(),
          actor: row.document.profiles[JSON.stringify([actor.issuer, actor.subject])]?.name || actor.name,
        };
        leaf.events.unshift(event);
        return event;
      }
      return action(req, response, state, row, addEvent, role);
    }, admin);
    if (result.bytes) {
      const filename = demo ? 'sample-cheque.pdf' : 'cheque.pdf';
      return res.type('pdf').set('Content-Disposition', `inline; filename="${filename}"`).send(Buffer.from(result.bytes));
    }
    res.status(status).json(result.value);
  });

  register('get', '/api/state', (_req, res, state, row, _addEvent, role) => res.json({
    ...state, generation: row.document.generation, templatePhotoAlignment: true, booksIntegration: true, chequeReports: true, demo, role,
  }));

  if (demo) register('post', '/api/reset', (_req, res, _state, row) => {
    row.document.register = seed();
    row.document.generation = randomUUID();
    return res.json({ ...row.document.register, generation: row.document.generation, templatePhotoAlignment: true, booksIntegration: true, chequeReports: true, demo, role: 'owner' });
  });

  register('post', '/api/books', (req, res, state) => {
    const { bankId, newAccount, name, start, end, templateId } = req.body ?? {};
    const bookName = typeof name === 'string' ? name.trim() : '';
    if (!bookName || bookName.length > 50) fail(422, 'Enter a cheque book name of up to 50 characters.');
    if (typeof start !== 'string' || typeof end !== 'string' || !/^\d{6}$/.test(start) || !/^\d{6}$/.test(end)) {
      fail(422, 'Enter the first and last six-digit cheque numbers, including leading zeroes.');
    }
    if (end < start || Number(end) - Number(start) >= 1_000) {
      fail(422, 'Enter an ascending cheque number range with up to 1,000 leaves.');
    }

    let bank;
    let template;
    if (bankId) {
      bank = lookup(state.banks, bankId, 'Bank account');
      if (bank.booksActive === false) fail(409, 'This Books bank account is inactive.');
      if (bank.currency && bank.currency !== 'INR') fail(422, 'Select an INR bank account for cheque printing.');
      template = lookup(state.templates.filter(item => item.bankId === bank.id), templateId, 'Template for this bank account');
    } else {
      const bankName = typeof newAccount?.name === 'string' ? newAccount.name.trim() : '';
      if (!bankName || bankName.length > 80 || !accountTypes.includes(newAccount?.type) ||
          typeof newAccount.lastFour !== 'string' || !/^\d{4}$/.test(newAccount.lastFour)) {
        fail(422, 'Enter an Indian bank name, account type, and the last four digits of the account.');
      }
      const account = `${newAccount.type} · •••• ${newAccount.lastFour}`;
      if (state.banks.some(item => item.name.toLowerCase() === bankName.toLowerCase() && item.account === account)) {
        fail(409, 'That bank account is already listed. Select it from the bank account menu.');
      }
      bank = { id: randomUUID(), name: bankName, account, color: 'blue' };
      template = starterTemplate(randomUUID(), bank.id, `${bankName} · Starter layout`);
    }

    if (state.books.some(book => book.bankId === bank.id && start <= book.end && end >= book.start)) {
      fail(409, 'Those cheque numbers overlap another book for this account.');
    }
    const book = { id: randomUUID(), bankId: bank.id, name: bookName, start, end, templateId: template.id };
    if (!bankId) {
      state.banks.push(bank);
      state.templates.push(template);
    }
    const leaves = bookLeaves(book);
    state.books.push(book);
    state.leaves.push(...leaves);
    return res.status(201).json({ bank, book, template, leaves });
  }, true);

  register('post', '/api/cheques', async (req, res, state, row, addEvent) => {
    const { bookId, leafId, payee, amount, date, type, memo, sourceId, booksBillId } = req.body ?? {};
    const chequeType = type === 'Account payee' ? types[0] : type;
    const book = lookup(state.books, bookId, 'Cheque book');
    const bank = lookup(state.banks, book.bankId, 'Bank account');
    if (bank.booksActive === false || (bank.currency && bank.currency !== 'INR')) fail(409, 'Choose an active INR bank account.');
    const cleanPayee = typeof payee === 'string' ? payee.trim() : '';
    const parsedAmount = typeof amount === 'string' && /^\d{1,9}(\.\d{1,2})?$/.test(amount)
      ? Math.round(Number(amount) * 100) : 0;
    if (!cleanPayee || cleanPayee.length > 100 || !parsedAmount || !types.includes(chequeType)) {
      fail(422, 'Enter a payee, a positive amount with up to two decimal places, and a cheque type.');
    }
    if (typeof memo !== 'string' || memo.length > 120) fail(422, 'Keep the memo within 120 characters.');
    const parsedDate = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(date) : null;
    if (!parsedDate || Number.isNaN(+parsedDate) || parsedDate.toISOString().slice(0, 10) !== date) {
      fail(422, 'Enter a valid cheque date.');
    }
    if (sourceId && !demo) fail(422, 'Choose a live Books bill.');
    if (sourceId) {
      const source = lookup(state.sources, sourceId, 'Sample source');
      if (source.product === 'Zoho Books' && state.leaves.some(leaf => leaf.cheque?.sourceId === sourceId && leaf.status !== 'Voided')) {
        fail(409, 'This sample Books payment already has a cheque in the register.');
      }
    }
    const leaf = leafId
      ? lookup(state.leaves.filter(item => item.bookId === book.id), leafId, 'Cheque leaf')
      : state.leaves.find(item => item.bookId === book.id && item.status === 'Available');
    if (leaf?.status !== 'Available') fail(409, 'That leaf is unavailable. Select another cheque leaf.');
    const bill = booksBillId ? await getRecord(provider, row, 'bills', booksBillId) : null;
    if (bill) {
      checkBill(bill, parsedAmount);
      if (cleanPayee !== bill.payee) fail(409, 'The vendor has changed in Books. Reopen the bill to prepare the cheque.');
    }
    leaf.cheque = { payee: cleanPayee, paise: parsedAmount, date, type: chequeType, memo: memo.trim(), sourceId: sourceId || null };
    leaf.status = 'Reserved';
    const event = addEvent(leaf, 'Cheque number reserved');
    if (bill) leaf.cheque.booksSource = captureAssociation(bill, row.booksOrgId, event);
    return res.status(201).json(leaf);
  });

  function templateLayout({ name, width, height, fields: layout }) {
    const validNumber = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80 ||
        !validNumber(width, 80, 300) || !validNumber(height, 50, 160)) {
      fail(422, 'Enter a template name and dimensions between 80–300 mm wide and 50–160 mm high.');
    }
    const entries = Object.keys(fields).map(key => {
      const { x, y, width: fieldWidth, fontSize, spacing } = layout?.[key] ?? {};
      if (!validNumber(x, 0, width) || !validNumber(y, 0, height) || !validNumber(fieldWidth, 1, width - x) ||
          !validNumber(fontSize, 6, 30) || y + fontSize / pointsPerMm > height || !validNumber(spacing, 0, 15)) {
        fail(422, `${fields[key]} must fit within the cheque and use a valid font size and spacing.`);
      }
      if (key === 'date' && (spacing < fontSize / pointsPerMm * 0.75 || dateBoxLabels.length * spacing > fieldWidth)) {
        fail(422, 'The eight date boxes must fit within the date field. Adjust its width, font size, or digit spacing.');
      }
      return [key, { x, y, width: fieldWidth, fontSize, spacing }];
    });
    return { name: name.trim(), width, height, fields: Object.fromEntries(entries) };
  }

  register('post', '/api/templates', (req, res, state) => {
    const { bankId, name, sourceId } = req.body ?? {};
    const bank = lookup(state.banks, bankId, 'Bank account');
    const defaults = sourceId
      ? lookup(state.templates, sourceId, 'Template to duplicate')
      : starterTemplate(null, bank.id, '');
    const layout = templateLayout({ ...defaults, name });
    const created = { ...layout, id: randomUUID(), bankId: bank.id, revision: 1 };
    state.templates.push(created);
    return res.status(201).json(created);
  }, true);

  register('put', '/api/templates/:id', (req, res, state) => {
    const previous = lookup(state.templates, req.params.id, 'Template');
    const input = req.body ?? {};
    if (input.revision !== previous.revision) fail(409, 'This template changed. Reload it before saving.');
    Object.assign(previous, templateLayout(input), { revision: previous.revision + 1 });
    return res.json(previous);
  }, true);

  register('patch', '/api/books/:id', (req, res, state) => {
    const book = lookup(state.books, req.params.id, 'Cheque book');
    const template = lookup(state.templates.filter(item => item.bankId === book.bankId), req.body?.templateId, 'Template for this bank account');
    book.templateId = template.id;
    return res.json(book);
  }, true);

  function printTemplate(state, leaf) {
    const book = lookup(state.books, leaf.bookId, 'Cheque book');
    return lookup(state.templates, book.templateId, 'Template');
  }

  register('get', '/api/cheques/:id/preview', async (req, res, state) => {
    const leaf = lookup(state.leaves, req.params.id, 'Cheque leaf');
    if (!leaf.cheque) fail(409, 'Reserve a cheque leaf to preview it.');
    const template = leaf.print?.template ?? printTemplate(state, leaf);
    const cheque = leaf.print?.cheque ?? leaf.cheque;
    return res.json({ template, cheque, issues: await chequeLayoutIssues(template, cheque) });
  });

  register('post', '/api/cheques/:id/print', async (req, res, state, _row, addEvent) => {
    const leaf = lookup(state.leaves, req.params.id, 'Cheque leaf');
    if (leaf.status !== 'Reserved') fail(409, 'Only a reserved cheque can start a sample print.');
    const template = structuredClone(leaf.print?.template ?? printTemplate(state, leaf));
    const expected = req.body?.expectedTemplate;
    if (expected && (expected.id !== template.id || expected.revision !== template.revision)) {
      fail(409, 'The print template changed. Close and reopen the preview to check the latest layout.');
    }
    if (leaf.print) return res.json(leaf);
    const cheque = structuredClone(leaf.cheque);
    const issues = await chequeLayoutIssues(template, cheque);
    if (issues.length) fail(422, issues[0]);
    leaf.print = { id: randomUUID(), template, cheque };
    addEvent(leaf, `${demo ? 'Sample PDF' : 'Cheque PDF'} prepared · template v${template.revision}`);
    return res.json(leaf);
  });

  register('get', '/api/prints/:id', async (req, res, state) => {
    const leaf = state.leaves.find(item => item.print?.id === req.params.id);
    if (!leaf) fail(404, 'This cheque PDF is unavailable.');
    return res.pdf(await renderCheque(leaf.print.template, leaf.print.cheque, { sample: demo }));
  });

  register('post', '/api/books/payments/:id/link', async (req, res, state, row, addEvent) => {
    const record = await getRecord(provider, row, 'payments', req.params.id);
    if (state.leaves.some(item => item.cheque?.booksPayment?.id === record.id)) fail(409, 'This Books payment is already linked.');
    const leaf = lookup(state.leaves, req.body?.leafId, 'Cheque leaf');
    const book = lookup(state.books, leaf.bookId, 'Cheque book');
    const bank = lookup(state.banks, book.bankId, 'Bank account');
    validatePayment(record, bank, leaf);
    if (leaf.cheque?.booksPayment || ['Voided', 'Bounced', 'Reserved'].includes(leaf.status)) {
      fail(409, 'Choose an available, printed, issued, or cleared cheque leaf without a linked payment.');
    }
    if (req.body?.confirmed !== true) fail(422, 'Confirm that this is the leaf for the recorded payment.');
    const paise = Math.round(Number(record.amount) * 100);
    if (leaf.cheque && (leaf.cheque.payee.trim().toLowerCase() !== record.payee.trim().toLowerCase() || leaf.cheque.paise !== paise)) {
      fail(409, 'The payee or amount differs from the selected cheque.');
    }
    if (leaf.status === 'Available') {
      leaf.status = 'Issued';
      leaf.cheque = { payee: record.payee, paise, date: record.date, type: types[0], memo: '' };
    }
    const event = addEvent(leaf, 'Linked to recorded Books payment');
    leaf.cheque.booksPayment = captureAssociation(record, row.booksOrgId, event);
    return res.json(leaf);
  });

  register('post', '/api/books/banks/:id/link', (req, res, state) => {
    const imported = lookup(state.banks, req.params.id, 'Imported bank');
    const local = lookup(state.banks, req.body?.localId, 'Local bank');
    if (!imported.booksAccountId || local.booksAccountId || imported.id === local.id || state.books.some(book => book.bankId === imported.id)) {
      fail(409, 'Choose an imported account without cheque books and an unlinked local account.');
    }
    for (const key of ['booksAccountId', 'booksActive', 'currency', 'currencyId']) local[key] = imported[key];
    for (const template of state.templates) {
      if (template.bankId === imported.id) template.bankId = local.id;
    }
    state.banks = state.banks.filter(bank => bank.id !== imported.id);
    return res.json(local);
  }, true);

  const transitions = {
    Available: [],
    Reserved: ['Printed', 'Voided'],
    Printed: ['Issued', 'Voided'],
    Issued: ['Cleared', 'Bounced'],
    Cleared: [],
    Bounced: ['Voided'],
    Voided: [],
  };

  register('post', '/api/cheques/:id/status', (req, res, state, _row, addEvent) => {
    const leaf = lookup(state.leaves, req.params.id, 'Cheque leaf');
    const { status } = req.body ?? {};
    if (!transitions[leaf.status].includes(status)) fail(409, 'That status is unavailable for this cheque.');
    if (status === 'Printed' && !leaf.print) fail(409, 'Generate the sample PDF before confirming the print.');
    const wasReserved = leaf.status === 'Reserved';
    leaf.status = status;
    addEvent(leaf, status === 'Voided' && wasReserved ? 'Voided · spoiled leaf' : status);
    return res.json(leaf);
  });

  app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found.' }));
  serveClient(app, dist);
  app.use((error, _req, res, _next) => {
    const status = error.status ?? 500;
    if (status === 500) console.error(error.name, error.code || 'INTERNAL');
    return res.status(status).json({ error: status === 500 ? 'Cheque Desk could not complete that action.' : error.message });
  });

  return { app, ready };
}

export const { app } = createApp();

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const catalystPort = process.env.X_ZOHO_CATALYST_LISTEN_PORT;
  const port = Number(catalystPort || process.env.PORT || 4173);
  const host = catalystPort ? '0.0.0.0' : '127.0.0.1';
  const live = process.env.APP_MODE === 'live' || Boolean(catalystPort);
  const running = live ? createDeployment({
    dist,
    configure: () => liveConfig(process.env),
    async start(config) {
      const store = new PostgresStore(config.databaseUrl);
      await waitForDatabase(store);
      const { app: liveApp, ready } = createApp({ store, config, provider: createZoho(config), storeReady: true });
      await ready;
      return liveApp;
    },
  }) : { app };
  running.app.listen(port, host, error => {
    if (error) {
      console.error(error.message);
      process.exitCode = 1;
      return;
    }
    console.log(`Cheque Desk listening at http://${host}:${port}`);
    if (running.initialise) void running.initialise();
  });
}
