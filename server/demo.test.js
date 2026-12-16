import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { PDFDocument, PDFName } from 'pdf-lib';
import { app } from './index.js';
import { amountWords, pointsPerMm } from '../shared/cheque.js';

test('demo register, template revision, PDF, print outcomes and reset', async t => {
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api`;

  const send = (endpoint, method = 'GET', body) => fetch(base + endpoint, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const state = await (await send('/state')).json();
  assert.equal(state.banks.length, 2);
  const template = state.templates.find(item => item.id === 'sbi-standard');
  template.width = 205;
  template.fields.date.spacing = 5.5;
  assert.equal((await send('/templates/sbi-standard', 'PUT', template)).status, 200);
  assert.equal((await send('/templates/sbi-standard', 'PUT', template)).status, 409);

  const newCheque = {
    bookId: 'sbi-01', leafId: 'sbi-01-000105', sourceId: 'books-1042',
    payee: 'Meera Office Supplies', amount: '24500.75', date: '2026-12-15', type: 'Account payee', memo: 'PMT-1042',
  };
  const concurrent = await Promise.all([send('/cheques', 'POST', newCheque), send('/cheques', 'POST', newCheque)]);
  assert.deepEqual(concurrent.map(result => result.status).sort(), [201, 409]);
  const reserved = await concurrent.find(result => result.ok).json();
  assert.equal(reserved.number, '000105');
  assert.equal(reserved.cheque.paise, 2450075);
  const endpoint = '/cheques/' + reserved.id;
  assert.equal((await send(endpoint + '/status', 'POST', { status: 'Printed' })).status, 409);

  const prepared = await (await send(endpoint + '/print', 'POST')).json();
  const reused = await (await send(endpoint + '/print', 'POST')).json();
  assert.equal(prepared.print.id, reused.print.id);
  assert.equal(prepared.status, 'Reserved');
  assert.equal(prepared.print.template.revision, 2);
  const addedTemplate = await send('/templates', 'POST', { bankId: 'sbi', name: 'SBI office stock', sourceId: 'sbi-standard' });
  assert.equal(addedTemplate.status, 201);
  const duplicate = await addedTemplate.json();
  assert.notEqual(duplicate.id, template.id);
  assert.equal(duplicate.revision, 1);
  assert.equal(duplicate.width, 205);
  assert.equal((await send('/templates', 'POST', { bankId: 'sbi', name: 'SBI vendor stock' })).status, 201);
  duplicate.fields.payee.width = 10;
  assert.equal((await send('/templates/' + duplicate.id, 'PUT', { ...duplicate, photo: 'never saved' })).status, 200);
  assert.equal((await send('/books/hdfc-01', 'PATCH', { templateId: duplicate.id })).status, 404);
  assert.equal((await send('/books/sbi-01', 'PATCH', { templateId: duplicate.id })).status, 200);
  const snapshot = await (await send(endpoint + '/preview')).json();
  assert.equal(snapshot.template.id, 'sbi-standard');
  assert.equal(snapshot.template.revision, 2);
  assert.equal(snapshot.cheque.payee, newCheque.payee);
  assert.deepEqual(snapshot.issues, []);
  const print = await send('/prints/' + prepared.print.id);
  assert.equal(print.headers.get('content-type'), 'application/pdf');
  const pdf = await PDFDocument.load(await print.arrayBuffer());
  assert.equal(pdf.getTitle(), 'Sample cheque');
  assert.equal(pdf.getPageCount(), 1);
  assert.ok(!pdf.context.enumerateIndirectObjects().some(([, object]) => object.dict?.get(PDFName.of('Subtype')) === PDFName.of('Image')));
  assert.ok(Math.abs(pdf.getPage(0).getWidth() - 205 * pointsPerMm) < 0.001);
  assert.ok(Math.abs(pdf.getPage(0).getHeight() - template.height * pointsPerMm) < 0.001);

  const voided = await (await send(endpoint + '/status', 'POST', { status: 'Voided' })).json();
  assert.equal(voided.status, 'Voided');
  assert.match(voided.events[0].label, /spoiled/);
  assert.equal((await send('/cheques', 'POST', newCheque)).status, 409);
  const replacement = await (await send('/cheques', 'POST', { ...newCheque, leafId: '' })).json();
  assert.equal(replacement.number, '000107');
  const replacementPreview = await (await send('/cheques/' + replacement.id + '/preview')).json();
  assert.equal(replacementPreview.template.id, duplicate.id);
  assert.equal(replacementPreview.template.photo, undefined);
  assert.match(replacementPreview.issues[0], /Payee name exceeds/);
  assert.equal((await send('/cheques/' + replacement.id + '/print', 'POST')).status, 422);
  assert.equal((await send('/books/sbi-01', 'PATCH', { templateId: 'sbi-standard' })).status, 200);
  assert.equal((await send('/cheques/' + replacement.id + '/print', 'POST', {
    expectedTemplate: { id: duplicate.id, revision: 2 },
  })).status, 409);
  assert.equal((await send('/cheques/' + replacement.id + '/print', 'POST')).status, 200);
  assert.equal((await send('/cheques/' + replacement.id + '/status', 'POST', { status: 'Printed' })).status, 200);
  assert.equal((await send('/reset', 'POST')).status, 200);
  assert.equal((await send('/prints/' + prepared.print.id)).status, 404);

  const book = { bankId: 'sbi', name: 'SBI-2026-03', start: '000121', end: '000130', templateId: 'sbi-standard' };
  assert.equal((await send('/books', 'POST', { ...book, start: '121' })).status, 422);
  assert.equal((await send('/books', 'POST', { ...book, start: '000120' })).status, 409);
  assert.equal((await send('/books', 'POST', { ...book, templateId: 'hdfc-standard' })).status, 404);
  const added = await send('/books', 'POST', book);
  assert.equal(added.status, 201);
  const created = await added.json();
  assert.equal(created.leaves.length, 10);
  assert.equal(created.leaves[0].number, '000121');
  assert.ok(created.leaves.every(leaf => leaf.status === 'Available'));

  const newAccount = { name: 'ICICI Bank', type: 'Current account', lastFour: '0012' };
  const second = await send('/books', 'POST', { ...book, bankId: '', newAccount });
  assert.equal(second.status, 201);
  const other = await second.json();
  assert.equal(other.bank.name, 'ICICI Bank');
  assert.equal(other.template.bankId, other.bank.id);
  assert.equal(other.template.id, other.book.templateId);

  const fresh = await (await send('/state')).json();
  assert.ok(fresh.books.some(item => item.id === created.book.id));
  const used = await send('/cheques', 'POST', { ...newCheque, bookId: created.book.id, leafId: '' });
  assert.equal(used.status, 201);
  assert.equal((await used.json()).number, '000121');
});

test('INR words use lakh grouping and include paise', () => {
  assert.equal(amountWords(12345678), 'Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six and Seventy Eight Paise Only');
});
