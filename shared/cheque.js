export const pointsPerMm = 72 / 25.4;

export const fields = {
  date: 'Cheque date',
  payee: 'Payee name',
  words: 'Amount in words',
  amount: 'Amount in figures',
  crossing: 'A/C payee marking',
  memo: 'Memo',
};

export const types = ['A/C payee', 'Bearer', 'Order'];
export const indianBanks = [
  'State Bank of India', 'HDFC Bank', 'ICICI Bank', 'Axis Bank', 'Kotak Mahindra Bank',
  'Bank of Baroda', 'Punjab National Bank', 'Canara Bank', 'Union Bank of India',
  'Indian Bank', 'IDBI Bank', 'IndusInd Bank', 'YES BANK', 'Federal Bank', 'IDFC FIRST Bank',
];
export const accountTypes = ['Current account', 'Savings account'];
export const dateBoxLabels = 'DDMMYYYY';
export const statuses = ['Available', 'Reserved', 'Printed', 'Issued', 'Cleared', 'Bounced', 'Voided'];
export const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

const small = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function numberWords(number) {
  if (number < 20) return small[number];
  const groups = [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand'], [100, 'Hundred']];
  for (const [value, label] of groups) {
    if (number >= value) {
      const remainder = number % value;
      return [numberWords(Math.floor(number / value)), label, remainder ? numberWords(remainder) : ''].filter(Boolean).join(' ');
    }
  }
  return [tens[Math.floor(number / 10)], number % 10 ? small[number % 10] : ''].filter(Boolean).join(' ');
}

export function amountWords(paise) {
  const fractional = paise % 100;
  return `Rupees ${numberWords(Math.floor(paise / 100))}${fractional ? ` and ${numberWords(fractional)} Paise` : ''} Only`;
}

export function chequeValues(cheque) {
  const [year, month, day] = cheque.date.split('-');
  return {
    date: day + month + year,
    payee: cheque.payee,
    words: amountWords(cheque.paise),
    amount: (cheque.paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    crossing: cheque.type === types[0] ? 'A/C PAYEE ONLY' : '',
    memo: cheque.memo || '',
  };
}

export const sampleCheque = {
  payee: 'Meera Office Supplies',
  date: '2026-12-15',
  paise: 2450000,
  memo: 'Office equipment',
  type: types[0],
};
