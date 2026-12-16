import { fail } from './workspaces.js';
import { sampleAssociations, seed } from './seed.js';

export const demoGrant = {
  credentials: 'sample-books-connection',
  organisations: [{ id: '1001', name: 'Meera Trading (sample)' }, { id: '1002', name: 'Kavya Print Studio (sample)' }],
};

const banks = [
  { account_id: '301', account_type: 'bank', account_name: 'SBI Current Account', bank_name: 'State Bank of India', account_number: '2841', is_active: true, currency_code: 'INR', currency_id: '1' },
  { account_id: '302', account_type: 'bank', account_name: 'HDFC Current Account', bank_name: 'HDFC Bank', account_number: '6072', is_active: true, currency_code: 'INR', currency_id: '1' },
];

const users = [
  { user_id: '501', name: 'Meera Shah', email: 'meera@example.test', status: 'active', user_role: 'admin' },
  { user_id: '502', name: 'Aarav Patel', email: 'aarav@example.test', status: 'active', user_role: 'staff' },
];

const bills = [
  { bill_id: '218', bill_number: 'BILL-0218', vendor_name: 'Gujarat Packaging Pvt. Ltd.', date: '2026-12-10', due_date: '2026-12-31', status: 'open', currency_code: 'INR', total: 18320.75, balance: 18320.75, line_items: [{ name: 'Packaging supplies', quantity: 1, rate: 18320.75, item_total: 18320.75 }] },
  { bill_id: '219', bill_number: 'BILL-0219', vendor_name: 'Meera Office Supplies', date: '2026-12-11', due_date: '2026-12-31', status: 'partially_paid', currency_code: 'INR', total: 24500, balance: 14500 },
];

const payments = [
  { payment_id: '1042', payment_number: 'PMT-1042', payment_mode: 'Cheque', date: '2026-12-15', amount: 24500, currency_code: 'INR', vendor_name: 'Meera Office Supplies', paid_through_account_id: '301', paid_through_account_name: 'SBI Current Account', reference_number: 'Office supplies', check_details: { check_number: '000109' }, bills: [{ bill_number: 'BILL-0219', amount_applied: 10000 }] },
  { payment_id: '1043', payment_number: 'PMT-1043', payment_mode: 'Bank Transfer', date: '2026-12-14', amount: 8700, currency_code: 'INR', vendor_name: 'Aarav Logistics', paid_through_account_id: '302', paid_through_account_name: 'HDFC Current Account' },
];

const sampleRegister = seed();
for (const association of sampleAssociations) {
  const leaf = sampleRegister.leaves.find(item => item.id === association.leafId);
  const amount = leaf.cheque.paise / 100;
  if (association.bill) bills.push({
    bill_id: association.bill.id, bill_number: association.bill.number, date: association.bill.date,
    vendor_name: leaf.cheque.payee, currency_code: 'INR', total: amount,
    status: association.payment ? 'paid' : 'open', balance: association.payment ? 0 : amount,
    due_date: '2026-12-31',
  });
  if (association.payment) payments.push({
    payment_id: association.payment.id, payment_number: association.payment.number, payment_mode: 'Cheque',
    date: association.payment.date, vendor_name: leaf.cheque.payee, currency_code: 'INR', amount,
    paid_through_account_id: '301', paid_through_account_name: 'SBI Current Account',
    check_details: { check_number: leaf.number },
    bills: association.bill ? [{ bill_id: association.bill.id, bill_number: association.bill.number, amount_applied: amount }] : [],
  });
}

export const demoBooks = {
  region: 'in',
  async get(workspace, resource, query = {}) {
    if (!workspace.booksOrgId) fail(409, 'Connect to the sample Zoho Books organisation first.');
    const [group, id] = resource.split('/');
    const source = { bills, vendorpayments: payments, users, bankaccounts: banks }[group] ?? [];
    if (id) {
      const key = group === 'bills' ? 'bill_id' : 'payment_id';
      const row = source.find(record => record[key] === id);
      if (!row) fail(404, 'Sample Books record not found.');
      return { [group === 'bills' ? 'bill' : 'vendorpayment']: row };
    }
    const search = query.search_text?.toLowerCase();
    const filtered = search ? source.filter(row => [row.vendor_name, row.bill_number, row.reference_number].some(value => value?.toLowerCase().includes(search))) : source;
    return { [group]: filtered, page_context: { has_more_page: false } };
  },
};
