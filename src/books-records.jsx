import React, { useEffect, useState } from 'react';
import { ArrowRight, RefreshCw, Search } from 'lucide-react';
import { Modal } from './modal.jsx';
import { request } from './api.js';

export function amount(value, record) {
  if (value === undefined || value === null || !Number.isFinite(Number(value))) return '—';
  if (record.currency) {
    try { return new Intl.NumberFormat('en-IN', { style: 'currency', currency: record.currency }).format(Number(value)); }
    catch { /* Use the reported symbol when the ISO code is unavailable. */ }
  }
  return (record.symbol || '') + new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2 }).format(Number(value));
}

export function BooksRecords({ data, onSettings, onPrepare, onLink }) {
  const [kind, setKind] = useState('bills');
  const [page, setPage] = useState(1);
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(true);
  const [detail, setDetail] = useState(null);
  const bills = kind === 'bills';

  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setError(null);
    const search = new URLSearchParams({ page, q: query });
    request(`/api/books/records/${kind}?${search}`, 'GET', undefined, controller.signal)
      .then(setResult)
      .catch(failure => { if (!controller.signal.aborted) setError(failure); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [kind, page, query, refresh]);

  function switchList(value) {
    setKind(value);
    setPage(1);
    setResult(null);
    setText('');
    setQuery('');
  }

  return <>
    <div className="page-title"><div><h1>Zoho Books</h1><p>Review bills and vendor payments from your connected organisation.</p></div></div>
    <div className="settings-tabs" aria-label="Books record types">
      <button className={`button ${bills ? 'primary' : ''}`} onClick={() => { if (!bills) switchList('bills'); }} aria-pressed={bills}>Bills</button>
      <button className={`button ${bills ? '' : 'primary'}`} onClick={() => { if (bills) switchList('payments'); }} aria-pressed={!bills}>Vendor payments</button>
    </div>
    {error && <div className="error" role="alert">{error.message}{[401, 403, 409].includes(error.status) && <button className="button" onClick={onSettings}>Open integrations</button>}</div>}
    <section className="table-panel">
      <div className="table-heading"><div><h2>{bills ? 'Bills' : 'Vendor payments'}</h2>{result && <p>Last fetched {new Date(result.fetchedAt).toLocaleString()}</p>}</div>
        <div className="books-toolbar"><form className="table-tools" onSubmit={event => {
          event.preventDefault();
          setPage(1);
          setQuery(text.trim());
          setRefresh(value => value + 1);
        }}>
          <label className="input-icon"><Search size={16} /><input aria-label="Search Zoho Books records" value={text} onChange={event => setText(event.target.value)} placeholder="Search records…" maxLength={100} /></label>
          <button className="button" disabled={busy}>Search</button>
        </form><button className="button" disabled={busy} onClick={() => setRefresh(value => value + 1)}><RefreshCw size={15} /> Refresh</button></div>
      </div>
      {busy ? <p className="empty" role="status">Fetching records from Zoho Books…</p> : result && <>
        <div className="table-scroll"><table>
          <thead><tr><th>{bills ? 'Bill' : 'Payment'}</th><th>Vendor</th><th>Date</th><th>{bills ? 'Due date' : 'Paid through'}</th><th>{bills ? 'Status' : 'Mode'}</th><th className="number">Amount</th>{bills && <th className="number">Balance</th>}</tr></thead>
          <tbody>{result.records.map(record => <tr key={record.id}>
            <td><button className="number-link" onClick={() => setDetail({ kind, id: record.id })}>{record.number || record.reference || record.id}</button></td>
            <td>{record.payee}</td><td>{record.date || '—'}</td><td>{(bills ? record.dueDate : record.bank) || '—'}</td>
            <td>{(bills ? record.status : record.mode) || '—'}</td><td className="number">{amount(record.amount, record)}</td>
            {bills && <td className="number">{amount(record.balance, record)}</td>}
          </tr>)}</tbody>
        </table></div>
        {!result.records.length && <p className="empty">No records found.</p>}
        <div className="books-pagination"><span>Page {result.page}</span><button className="button" disabled={result.page <= 1} onClick={() => setPage(result.page - 1)}>Previous</button><button className="button" disabled={!result.more} onClick={() => setPage(result.page + 1)}>Next</button></div>
      </>}
    </section>
    {detail && <RecordDetails data={data} selection={detail} close={() => setDetail(null)}
      onPrepare={record => { setDetail(null); onPrepare(record); }}
      onLink={async (record, leafId) => { await onLink(record, leafId); setDetail(null); }} />}
  </>;
}

function RecordDetails({ data, selection, close, onPrepare, onLink }) {
  const [record, setRecord] = useState(null);
  const [error, setError] = useState('');
  const [linking, setLinking] = useState(false);
  const [busy, setBusy] = useState(false);
  const bills = selection.kind === 'bills';

  useEffect(() => {
    const controller = new AbortController();
    request(`/api/books/records/${selection.kind}/${selection.id}`, 'GET', undefined, controller.signal)
      .then(setRecord).catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [selection.kind, selection.id]);

  const rows = record ? [
    ['Vendor', record.payee], ['Reference', record.reference], ['Date', record.date], ['Amount', amount(record.amount, record)],
    ...(bills ? [['Status', record.status], ['Due date', record.dueDate], ['Balance', amount(record.balance, record)], ['Tax', amount(record.taxTotal, record)]]
      : [['Payment mode', record.mode], ['Paid through', record.bank], ['Cheque number', record.chequeNumbers?.join(', ')], ['Cheque status', record.chequeStatuses?.join(', ')]]),
  ] : [];
  const linked = data.leaves.find(leaf => leaf.cheque?.booksPayment?.id === record?.id);
  const matchingBanks = new Set(data.banks.filter(bank => bank.booksAccountId === record?.bankId).map(bank => bank.id));
  const matchingBooks = new Map(data.books.filter(book => matchingBanks.has(book.bankId)).map(book => [book.id, book.name]));
  const leaves = record && !bills ? data.leaves.filter(leaf =>
    matchingBooks.has(leaf.bookId) && ['Available', 'Printed', 'Issued', 'Cleared'].includes(leaf.status)
    && (!record.chequeNumbers.length || record.chequeNumbers.includes(leaf.number)) && !leaf.cheque?.booksPayment
  ) : [];
  const canPrepare = bills && record?.currency === 'INR' && Number(record.balance) > 0 && data.books.length > 0
    && !/^(draft|void|voided|paid|cancelled|canceled|pending[_ ]approval|rejected)$/i.test(record.status);
  return <Modal title={record ? `${bills ? 'Bill' : 'Payment'} ${record.number || record.id}` : 'Zoho Books record'} onClose={close} wide>
    <div className="modal-body detail-body">
      {!record && !error && <p role="status">Fetching details…</p>}
      {record && <>
        <dl className="detail-grid">{rows.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        <RecordLines title="Line items" rows={record.items?.map(item => [item.name, item.quantity, amount(item.total, record)])} />
        <RecordLines title="Taxes" rows={record.taxes?.map(tax => [tax.name, amount(tax.amount, record)])} />
        <RecordLines title={bills ? 'Payments' : 'Applied bills'} rows={record.applied?.map(row => [row.number, row.date, amount(row.amount, record)])} />
        <RecordLines title="Credits" rows={record.credits?.map(row => [row.number, row.date, amount(row.amount, record)])} />
        {linked && <p className="notice">Linked to cheque {linked.number}.</p>}
        {!bills && record.cheque && !linked && !leaves.length && <p className="hint">There is no matching leaf in the imported payment bank account.</p>}
        {linking && <form className="form-grid" onSubmit={async event => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          setBusy(true);
          setError('');
          try { await onLink(record, values.get('leafId')); }
          catch (failure) { setError(failure.message); setBusy(false); }
        }}>
          <label className="full">Cheque leaf<select name="leafId" required>{leaves.map(leaf => <option key={leaf.id} value={leaf.id}>{leaf.number} · {matchingBooks.get(leaf.bookId)} · {leaf.status}</option>)}</select></label>
          <label className="full check-field"><input type="checkbox" required /> I confirm this leaf belongs to the recorded payment.</label>
          <div className="full"><button className="button primary" disabled={busy}>Confirm link</button></div>
        </form>}
      </>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
    <div className="modal-footer">
      <button className="button" onClick={close}>Close</button>
      {canPrepare && <button className="button primary" onClick={() => onPrepare(record)}>Prepare cheque <ArrowRight size={16} /></button>}
      {!bills && record?.cheque && !linked && leaves.length > 0 && !linking && <button className="button primary" onClick={() => setLinking(true)}>Link to cheque</button>}
    </div>
  </Modal>;
}

export function RecordLines({ title, rows }) {
  if (!rows?.length) return null;
  return <section className="record-lines"><h3>{title}</h3>
    <ul>{rows.map((row, index) => <li key={index}>{row.filter(value => value !== null && value !== undefined && value !== '').join(' · ')}</li>)}</ul>
  </section>;
}
