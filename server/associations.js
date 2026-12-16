import { statuses } from '../shared/cheque.js';
import { getRecord } from './books.js';
import { fail } from './workspaces.js';

export function captureAssociation(record, organisationId, event) {
  const { items, taxes, applied, credits, ...snapshot } = record;
  return {
    kind: record.kind, id: record.id, organisationId,
    reference: record.number || record.reference,
    linkedAt: event.date, linkedBy: event.actor, snapshot,
  };
}

function describeLink(link, event) {
  if (!link) return null;
  return {
    id: link.id, reference: link.reference || '', organisationId: link.organisationId ?? null,
    linkedAt: link.linkedAt ?? event?.date ?? null,
    linkedBy: link.linkedBy ?? event?.actor ?? null,
    snapshot: link.snapshot ?? null, legacy: Boolean(link.legacy),
  };
}

function readAssociations(state, leaf) {
  const { cheque, events } = leaf;
  if (!cheque) return { bill: null, payment: null };
  const sample = state.sources?.find(item => item.id === cheque.sourceId && item.product === 'Zoho Books' && item.kind === 'Vendor payment');
  const legacy = sample && {
    id: sample.id, reference: sample.reference, legacy: true,
    snapshot: { payee: sample.payee, date: sample.date, amount: sample.paise / 100, currency: 'INR' },
  };
  return {
    bill: describeLink(cheque.booksSource, events.find(event => event.label === 'Cheque number reserved')),
    payment: describeLink(cheque.booksPayment ?? legacy, events.find(event =>
      event.label === (cheque.booksPayment ? 'Linked to recorded Books payment' : 'Cheque number reserved'))),
  };
}

function chequeRow(state, leaf, book, bank) {
  const { bill, payment } = readAssociations(state, leaf);
  if (!bill && !payment) return null;
  const { cheque } = leaf;
  return {
    id: leaf.id, number: leaf.number, status: leaf.status, bankId: bank?.id, bank: bank?.name ?? '',
    account: bank?.account ?? '', bookId: leaf.bookId, book: book?.name ?? '',
    payee: cheque.payee, date: cheque.date, paise: cheque.paise, type: cheque.type, memo: cheque.memo || '',
    bill, payment,
  };
}

export function reportRows(state, query) {
  const scalar = key => typeof query[key] === 'string' ? query[key].trim() : '';
  const search = scalar('q').slice(0, 120).toLowerCase();
  const bankId = scalar('bank');
  const bookId = scalar('book');
  const status = scalar('status');
  const kind = scalar('kind');
  const from = scalar('from');
  const to = scalar('to');
  const validDate = date => /^\d{4}-\d{2}-\d{2}$/.test(date)
    && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
  if ((from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to)) {
    fail(422, 'Enter a valid cheque date range.');
  }
  if ((status && !statuses.includes(status)) || (kind && !['bill', 'payment', 'both'].includes(kind))) {
    fail(422, 'Choose a valid status and association type.');
  }

  const books = new Map(state.books.map(book => [book.id, book]));
  const banks = new Map(state.banks.map(bank => [bank.id, bank]));
  return state.leaves.flatMap(leaf => {
    const book = books.get(leaf.bookId);
    const row = chequeRow(state, leaf, book, banks.get(book?.bankId));
    if (!row || (bankId && row.bankId !== bankId) || (bookId && row.bookId !== bookId) ||
        (status && row.status !== status) || (from && row.date < from) || (to && row.date > to)) return [];
    if ((kind === 'bill' && !row.bill) || (kind === 'payment' && !row.payment) ||
        (kind === 'both' && (!row.bill || !row.payment))) return [];
    const terms = [row.number, row.payee, row.bill?.id, row.bill?.reference, row.bill?.snapshot?.reference,
      row.payment?.id, row.payment?.reference, row.payment?.snapshot?.reference];
    return !search || terms.some(value => String(value ?? '').toLowerCase().includes(search)) ? [row] : [];
  }).sort((a, b) => String(b.date).localeCompare(String(a.date)) || a.book.localeCompare(b.book) ||
    a.number.localeCompare(b.number) || a.id.localeCompare(b.id));
}

export function associationCsv(rows) {
  const headers = [
    'Cheque number', 'Bank', 'Masked account', 'Cheque book', 'Payee', 'Cheque date', 'Cheque amount (INR)', 'Status',
    'Cheque type', 'Memo', 'Books bill number', 'Books bill ID', 'Bill organisation ID', 'Bill total at association',
    'Bill currency', 'Bill linked at', 'Bill linked by', 'Books payment number', 'Books payment ID', 'Payment organisation ID',
    'Payment amount at association', 'Payment currency', 'Payment linked at', 'Payment linked by',
  ];
  const escape = value => {
    const text = String(value ?? '');
    const safe = /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/u.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const fields = row => [
    row.number, row.bank, row.account, row.book, row.payee, row.date, (row.paise / 100).toFixed(2), row.status,
    row.type, row.memo, row.bill?.reference, row.bill?.id, row.bill?.organisationId, row.bill?.snapshot?.amount,
    row.bill?.snapshot?.currency, row.bill?.linkedAt, row.bill?.linkedBy, row.payment?.reference, row.payment?.id,
    row.payment?.organisationId, row.payment?.snapshot?.amount, row.payment?.snapshot?.currency, row.payment?.linkedAt, row.payment?.linkedBy,
  ];
  return [headers, ...rows.map(fields)].map(values => values.map(escape).join(',')).join('\r\n') + '\r\n';
}

async function recordDetails(provider, workspace, link, kind) {
  if (!link) return null;
  if (link.legacy) return { ...link, availability: 'sample' };
  if (!link.organisationId || link.organisationId !== workspace.booksOrgId ||
      workspace.booksRegion !== provider.region || !workspace.credentials) {
    return { ...link, availability: 'unavailable' };
  }
  try {
    const current = await getRecord(provider, workspace, kind, link.id);
    return { ...link, current, availability: 'live' };
  } catch (error) {
    if (!error.status) throw error;
    return { ...link, availability: 'unavailable' };
  }
}

export function mountAssociationReports(app, { useWorkspace, provider }) {
  const route = '/api/reports/cheque-associations';
  app.get(route, async (req, res) => {
    res.json(await useWorkspace(req, false, workspace => {
      const rows = reportRows(workspace.document.register, req.query);
      const size = 25;
      const pages = Math.max(1, Math.ceil(rows.length / size));
      const page = Math.max(1, Math.min(pages, Number.parseInt(req.query.page, 10) || 1));
      const start = (page - 1) * size;
      return { rows: rows.slice(start, start + size), total: rows.length, page, pages };
    }));
  });
  app.get(route + '/export', async (req, res) => {
    const csv = await useWorkspace(req, false, workspace => associationCsv(reportRows(workspace.document.register, req.query)));
    res.attachment('cheque-associations.csv').type('text/csv').send(csv);
  });
  app.get(route + '/:id', async (req, res) => {
    const detail = await useWorkspace(req, false, async workspace => {
      const state = workspace.document.register;
      const leaf = state.leaves.find(item => item.id === req.params.id);
      if (!leaf) fail(404, 'Cheque association not found.');
      const book = state.books.find(item => item.id === leaf.bookId);
      const bank = state.banks.find(item => item.id === book?.bankId);
      const row = chequeRow(state, leaf, book, bank);
      if (!row) fail(404, 'Cheque association not found.');
      const [bill, payment] = await Promise.all([
        recordDetails(provider, workspace, row.bill, 'bills'),
        recordDetails(provider, workspace, row.payment, 'payments'),
      ]);
      return {
        ...row, bill, payment,
        print: leaf.print && { id: leaf.print.id, template: leaf.print.template.name, revision: leaf.print.template.revision },
        events: leaf.events,
      };
    });
    res.json(detail);
  });
}
