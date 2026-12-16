import { sampleCheque } from '../shared/cheque.js';

export function template(id, bankId, name, { width = 203.2, height = 93.13, payeeY = 28 } = {}) {
  return {
    id, bankId, name, width, height, revision: 1,
    fields: {
      date: { x: width - 62, y: 10, width: 52, fontSize: 11, spacing: 6 },
      payee: { x: 21, y: payeeY, width: width - 33, fontSize: 12, spacing: 0.1 },
      words: { x: 21, y: 39, width: width - 70, fontSize: 9, spacing: 0 },
      amount: { x: width - 42, y: 39, width: 33, fontSize: 11, spacing: 0.1 },
      crossing: { x: 12, y: 14, width: 60, fontSize: 9, spacing: 0.2 },
      memo: { x: 21, y: height - 29, width: 100, fontSize: 9, spacing: 0 },
    },
  };
}

export function bookLeaves(book) {
  return Array.from({ length: Number(book.end) - Number(book.start) + 1 }, (_, index) => {
    const number = String(Number(book.start) + index).padStart(book.start.length, '0');
    return { id: `${book.id}-${number}`, bookId: book.id, number, status: 'Available', cheque: null, events: [] };
  });
}

export const sources = [
  { id: 'books-1042', product: 'Zoho Books', kind: 'Vendor payment', reference: 'PMT-1042', payee: 'Meera Office Supplies', paise: 2450000, date: '2026-12-15' },
  { id: 'books-1043', product: 'Zoho Books', kind: 'Vendor payment', reference: 'PMT-1043', payee: 'Aarav Logistics', paise: 870000, date: '2026-12-14' },
];

export const sampleAssociations = [
  { leafId: 'sbi-01-000101', bill: { id: '220', number: 'BILL-0220', date: '2026-12-06' }, payment: { id: '1044', number: 'PMT-1044', date: '2026-12-09' } },
  { leafId: 'sbi-01-000102', payment: { id: '1045', number: 'PMT-1045', date: '2026-12-10' } },
  { leafId: 'sbi-01-000104', bill: { id: '221', number: 'BILL-0221', date: '2026-12-12' } },
  { leafId: 'sbi-01-000106', bill: { id: '222', number: 'BILL-0222', date: '2026-12-11' } },
];

export function seed() {
  const banks = [
    { id: 'sbi', name: 'State Bank of India', account: 'Current account · •••• 2841', color: 'green', booksAccountId: '301', currency: 'INR' },
    { id: 'hdfc', name: 'HDFC Bank', account: 'Current account · •••• 6072', color: 'blue', booksAccountId: '302', currency: 'INR' },
  ];
  const templates = [
    template('sbi-standard', 'sbi', 'SBI · Starter layout'),
    template('sbi-alternate', 'sbi', 'SBI · Alternate layout', { payeeY: 30 }),
    template('hdfc-standard', 'hdfc', 'HDFC Bank · Starter layout'),
  ];
  const books = [
    { id: 'sbi-01', bankId: 'sbi', name: 'SBI-2026-01', start: '000101', end: '000110', templateId: 'sbi-standard' },
    { id: 'sbi-02', bankId: 'sbi', name: 'SBI-2026-02', start: '000111', end: '000120', templateId: 'sbi-alternate' },
    { id: 'hdfc-01', bankId: 'hdfc', name: 'HDFC-2026-01', start: '000301', end: '000310', templateId: 'hdfc-standard' },
  ];
  const leaves = books.flatMap(bookLeaves);
  const examples = [
    ['sbi-01-000101', 'Cleared', 'Kavya Print Studio', 1850000, '2026-12-09'],
    ['sbi-01-000102', 'Issued', 'Rajesh Roadlines', 4725000, '2026-12-10'],
    ['sbi-01-000103', 'Printed', 'Krishna Office Suppliers', 1234080, '2026-12-11'],
    ['sbi-01-000104', 'Reserved', 'Shree Packaging Pvt. Ltd.', 2460000, '2026-12-14'],
    ['sbi-01-000106', 'Voided', 'Anand Stationery', 625000, '2026-12-12'],
    ['hdfc-01-000301', 'Issued', 'Gujarat Paper Traders', 760000, '2026-12-11'],
  ];
  for (const [id, status, payee, paise, date] of examples) {
    const leaf = leaves.find(item => item.id === id);
    leaf.status = status;
    leaf.cheque = { ...sampleCheque, payee, paise, date, memo: '', sourceId: null };
    leaf.events = [{ label: status === 'Voided' ? 'Voided · spoiled leaf' : status, date: `${date}T10:00:00.000Z`, actor: 'Demo operator' }];
  }
  for (const { leafId, bill, payment } of sampleAssociations) {
    const leaf = leaves.find(item => item.id === leafId);
    for (const [record, kind, field] of [[bill, 'bills', 'booksSource'], [payment, 'payments', 'booksPayment']]) {
      if (!record) continue;
      const event = {
        label: kind === 'bills' ? 'Cheque number reserved' : 'Linked to recorded Books payment',
        date: `${kind === 'bills' ? record.date : leaf.cheque.date}T09:00:00.000Z`, actor: 'Demo operator',
      };
      leaf.events.push(event);
      leaf.cheque[field] = {
        id: record.id, reference: record.number, kind, organisationId: '1001',
        linkedAt: event.date, linkedBy: event.actor,
        snapshot: { ...record, currency: 'INR', payee: leaf.cheque.payee, amount: leaf.cheque.paise / 100 },
      };
    }
    leaf.events.sort((a, b) => b.date.localeCompare(a.date));
  }
  return { banks, books, templates, leaves, sources };
}
