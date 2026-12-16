import { randomUUID } from 'node:crypto';
import { emailKey, fail, membership, sameIdentity } from './workspaces.js';
import { template as starterTemplate } from './seed.js';

const resources = {
  bills: { path: 'bills', one: 'bill', id: 'bill_id' },
  payments: { path: 'vendorpayments', one: 'vendorpayment', id: 'payment_id' },
};
const inactiveBills = new Set(['draft', 'void', 'voided', 'paid', 'cancelled', 'canceled', 'pending_approval', 'rejected']);
const chequeMode = /^(cheque|check)$/i;
const now = () => new Date().toISOString();
export const signInKey = actor => JSON.stringify([actor.issuer, actor.subject]);

export function audit(document, actor, action, target) {
  document.audit.unshift({ date: now(), actor: actor.email, action, target });
}

export function requireAdmin(role) {
  if (!['owner', 'admin'].includes(role)) fail(403, 'An organisation admin is required.');
}

export function integrationStatus(row) {
  return { organisationId: row.booksOrgId, ...row.document.integration };
}

function currencyCode(workspace, raw) {
  return raw.currency_code || (raw.currency_symbol === '₹' ? 'INR' : null)
    || workspace.document.register.banks.find(bank => bank.booksAccountId === String(raw.paid_through_account_id)
      && bank.currencyId && bank.currencyId === String(raw.currency_id))?.currency
    || null;
}

function normalise(workspace, kind, raw) {
  const bill = kind === 'bills';
  const check = (Array.isArray(raw.check_details) ? raw.check_details : [raw.check_details]).filter(Boolean);
  const record = {
    id: String(raw[resources[kind].id]), kind, payee: raw.vendor_name || '',
    number: String((bill ? raw.bill_number : raw.payment_number) || ''),
    reference: raw.reference_number ?? '', date: raw.date ?? '',
    currency: currencyCode(workspace, raw), symbol: raw.currency_symbol || '',
    amount: bill ? raw.total : raw.amount,
  };
  if (bill) {
    return { ...record, status: raw.status ?? '', dueDate: raw.due_date ?? '', balance: raw.balance,
      items: (raw.line_items ?? []).map(item => ({
        name: item.name || item.description, quantity: item.quantity, rate: item.rate, total: item.item_total,
      })),
      taxes: (raw.taxes ?? []).map(tax => ({ name: tax.tax_name, amount: tax.tax_amount })),
      taxTotal: raw.tax_total,
      applied: (raw.payments ?? []).map(payment => ({ number: payment.payment_number, date: payment.date, amount: payment.amount })),
      credits: (raw.vendor_credits ?? []).map(credit => ({ number: credit.vendor_credit_number, date: credit.date, amount: credit.amount_applied })),
    };
  }
  const bankId = raw.paid_through_account_id == null ? null : String(raw.paid_through_account_id);
  return { ...record, mode: raw.payment_mode ?? '', bankId, bank: raw.paid_through_account_name ?? '',
    cheque: chequeMode.test(String(raw.payment_mode).trim()) || raw.is_paid_via_print_check === true,
    chequeNumbers: [...new Set(check.map(item => String(item.check_number ?? '').trim()).filter(Boolean))],
    chequeStatuses: [...new Set(check.map(item => item.check_status).filter(Boolean))],
    applied: (raw.bills ?? []).map(bill => ({ number: bill.bill_number || bill.bill_id, date: bill.date, amount: bill.amount_applied })),
  };
}

export async function listRecords(provider, workspace, kind, query) {
  const resource = resources[kind] ?? fail(404, 'Books list not found.');
  const page = Math.max(1, Math.min(10000, parseInt(query.page, 10) || 1));
  const search = typeof query.q === 'string' ? query.q.trim().slice(0, 100) : '';
  const response = await provider.get(workspace, resource.path, { page, per_page: 25, ...(search && { search_text: search }) });
  const records = response[resource.path];
  if (!Array.isArray(records)) fail(502, 'Zoho Books did not return a record list.');
  return { records: records.map(raw => normalise(workspace, kind, raw)), page,
    more: response.page_context?.has_more_page === true, fetchedAt: now() };
}

export async function getRecord(provider, workspace, kind, id) {
  const resource = resources[kind];
  if (!resource || typeof id !== 'string' || !/^\d{1,32}$/.test(id)) fail(404, 'Books record not found.');
  const response = await provider.get(workspace, `${resource.path}/${id}`);
  if (String(response[resource.one]?.[resource.id]) !== id) fail(404, 'Books record not found.');
  return normalise(workspace, kind, response[resource.one]);
}

async function fetchAll(provider, workspace, kind, filter) {
  const result = [];
  const deadline = Date.now() + 18000;
  for (let page = 1; page <= 200 && Date.now() < deadline; page++) {
    const response = await provider.get(workspace, kind, { page, per_page: 100, filter_by: filter });
    const rows = response[kind];
    if (!Array.isArray(rows) || (rows.length >= 100 && typeof response.page_context?.has_more_page !== 'boolean')) {
      fail(502, 'Zoho Books returned an incomplete list. Try fetching again.');
    }
    result.push(...rows);
    if (response.page_context?.has_more_page !== true) return result;
  }
  fail(503, 'Zoho Books did not finish returning every page. Try fetching again.');
}

export function fetchUsers(provider, row) {
  return fetchAll(provider, row, 'users', 'Status.Active');
}

export function fetchBanks(provider, row) {
  return fetchAll(provider, row, 'bankaccounts', 'Status.All');
}

export function applyUsers(row, users, actor) {
  const active = new Map();
  for (const user of users) {
    if (!user.user_id || typeof user.status !== 'string') fail(502, 'Zoho Books returned a user without an ID or status.');
    if (user.status.toLowerCase() === 'active') active.set(String(user.user_id), user);
  }
  const existing = new Map(row.document.users.map(user => [user.booksUserId, user]));
  let added = 0;
  let suspended = 0;
  for (const [id, raw] of active) {
    const email = emailKey(raw.email);
    const details = { name: raw.name || email || 'Zoho Books user', email, booksActive: true, booksRole: raw.user_role || '' };
    const known = existing.get(id);
    if (known) Object.assign(known, details);
    else {
      row.document.users.push({ id: randomUUID(), booksUserId: id, ...details, status: 'inactive', role: 'operator' });
      added++;
    }
  }
  for (const user of row.document.users) {
    if (active.has(user.booksUserId)) continue;
    user.booksActive = false;
    if (user.status === 'active') {
      user.status = 'suspended';
      audit(row.document, actor, 'Suspended after Books sync', user.id);
      suspended++;
    }
  }
  const result = { added, suspended, total: active.size, fetchedAt: now() };
  row.document.integration.users = result;
  audit(row.document, actor, 'Fetched Books users', row.booksOrgId);
  return result;
}

export function applyBanks(row, accounts, actor) {
  const { banks, templates } = row.document.register;
  const ids = new Set();
  let added = 0;
  let updated = 0;
  for (const raw of accounts.filter(account => account.account_type === 'bank')) {
    if (!raw.account_id || typeof raw.is_active !== 'boolean') fail(502, 'Zoho Books returned a bank without an ID or status.');
    const booksAccountId = String(raw.account_id);
    const accountNumber = String(raw.account_number ?? '').replace(/\D/g, '');
    const name = raw.bank_name || raw.account_name || 'Bank account';
    const label = raw.account_name || 'Bank account';
    const account = accountNumber.length >= 4 ? `${label} · •••• ${accountNumber.slice(-4)}` : label;
    const details = {
      name, account, booksAccountId, booksActive: raw.is_active,
      currency: raw.currency_code ?? null, currencyId: raw.currency_id == null ? null : String(raw.currency_id),
    };
    if (ids.has(booksAccountId)) continue;
    ids.add(booksAccountId);
    const existing = banks.find(bank => bank.booksAccountId === booksAccountId);
    if (existing) {
      if (Object.entries(details).some(([key, value]) => existing[key] !== value)) {
        Object.assign(existing, details);
        updated++;
      }
    } else if (raw.is_active) {
      const bank = { id: randomUUID(), ...details, color: 'blue' };
      banks.push(bank);
      templates.push(starterTemplate(randomUUID(), bank.id, `${name.slice(0, 62)} · Starter layout`));
      added++;
    }
  }
  for (const bank of banks) {
    if (bank.booksAccountId && !ids.has(bank.booksAccountId) && bank.booksActive !== false) {
      bank.booksActive = false;
      updated++;
    }
  }
  const result = { added, updated, fetchedAt: now() };
  row.document.integration.banks = result;
  audit(row.document, actor, 'Fetched Books banks', row.booksOrgId);
  return result;
}

export function setUserAccess(row, actor, id, input) {
  const user = row.document.users.find(candidate => candidate.id === id) ?? fail(404, 'User not found.');
  const { status, role } = input ?? {};
  if (!['active', 'inactive'].includes(status) || !['admin', 'operator'].includes(role)) fail(422, 'Choose a valid access status and role.');
  if (status === 'active' && (!user.booksActive || !user.email)) fail(409, 'Only an active Books user with an email can be activated.');
  if (status === 'active' && row.document.users.some(other => other.id !== id && other.status === 'active' && emailKey(other.email) === emailKey(user.email))) {
    fail(409, 'Another active membership uses this email address.');
  }
  if (sameIdentity(user.identity, actor)) fail(409, 'Ask another organisation admin to change your access.');
  Object.assign(user, { status, role });
  audit(row.document, actor, status === 'active' ? `Activated as ${role}` : 'Deactivated user', user.id);
  return publicUser(user);
}

export function publicUser({ identity, ...user }) {
  return user;
}

export function claimMembership(row, actor) {
  const known = membership(row, actor);
  if (known) return known;
  const matches = row.document.users.filter(user =>
    user.status === 'active' && !user.identity && emailKey(user.email) === emailKey(actor.email));
  if (matches.length !== 1) fail(403, 'An organisation admin needs to activate your access.');
  const [user] = matches;
  user.identity = { issuer: actor.issuer, subject: actor.subject };
  return user;
}

export function checkBill(record, amount) {
  if (record.currency !== 'INR' || inactiveBills.has(String(record.status).toLowerCase().replaceAll(' ', '_'))
      || !Number.isFinite(Number(record.balance)) || Number(record.balance) <= 0) {
    fail(409, 'This bill no longer has an eligible INR balance.');
  }
  const balance = Math.round(Number(record.balance) * 100);
  if (amount > balance) fail(409, 'The cheque amount exceeds the current balance in Zoho Books.');
}

export function validatePayment(record, bank, leaf) {
  if (!record.cheque || !record.payee || !/^\d{4}-\d{2}-\d{2}$/.test(record.date) ||
      !Number.isFinite(Number(record.amount)) || Number(record.amount) <= 0) fail(422, 'Choose a recorded cheque payment with valid details.');
  if (!record.bankId || bank?.booksAccountId !== record.bankId) fail(409, 'Choose a leaf from the Books payment account.');
  if (record.currency !== 'INR') fail(422, 'The payment must have a verified INR currency to link it to a cheque.');
  if (record.chequeNumbers.length && !record.chequeNumbers.includes(leaf.number)) fail(409, 'This leaf does not match the cheque number in Zoho Books.');
}
