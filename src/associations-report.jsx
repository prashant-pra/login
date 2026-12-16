import React, { useEffect, useState } from 'react';
import { ArrowDownToLine, Printer, Search } from 'lucide-react';
import { currency, statuses } from '../shared/cheque.js';
import { request } from './api.js';
import { amount, RecordLines } from './books-records.jsx';
import { Modal } from './modal.jsx';

const reportUrl = '/api/reports/cheque-associations';
const emptyFilters = { q: '', bank: '', book: '', status: '', kind: '', from: '', to: '' };
const time = value => value ? new Date(value).toLocaleString('en-IN') : '';
const linkLabel = link => link ? link.reference || link.id : '—';
const money = row => currency.format(row.paise / 100);

export function AssociationsReport({ data }) {
  const [draft, setDraft] = useState(emptyFilters);
  const [filters, setFilters] = useState(emptyFilters);
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
  const availableBooks = data.books.filter(book => !draft.bank || book.bankId === draft.bank);

  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setError('');
    const search = new URLSearchParams({ ...filters, page });
    request(`${reportUrl}?${search}`, 'GET', undefined, controller.signal)
      .then(setResult)
      .catch(failure => {
        if (!controller.signal.aborted) {
          setResult(null);
          setError(failure.message);
        }
      })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [filters, page]);

  function setField(key, value) {
    setDraft(current => ({ ...current, [key]: value, ...(key === 'bank' ? { book: '' } : {}) }));
  }

  return <>
    <div className="page-title">
      <div><h1>Cheque associations</h1><p>See which cheque leaf belongs to each Zoho Books bill or vendor payment.</p></div>
      {result?.total > 0 && !busy && <a className="button primary" href={`${reportUrl}/export?${query}`}><ArrowDownToLine size={16} /> Download CSV</a>}
    </div>
    <section className="report-page" aria-label="Cheque associations report">
      <form className="panel settings-panel report-filters" onSubmit={event => {
        event.preventDefault();
        setPage(1);
        setFilters({ ...draft, q: draft.q.trim() });
      }}>
        <label className="report-search">Search<span className="input-icon"><Search size={16} /><input maxLength={120} value={draft.q} onChange={event => setField('q', event.target.value)} placeholder="Cheque number, payee, or Books reference" /></span></label>
        <label>Bank account<select value={draft.bank} onChange={event => setField('bank', event.target.value)}><option value="">All bank accounts</option>{data.banks.map(bank => <option key={bank.id} value={bank.id}>{bank.name} · {bank.account}</option>)}</select></label>
        <label>Cheque book<select value={draft.book} onChange={event => setField('book', event.target.value)}><option value="">All books</option>{availableBooks.map(book => <option key={book.id} value={book.id}>{book.name}</option>)}</select></label>
        <label>Cheque status<select value={draft.status} onChange={event => setField('status', event.target.value)}><option value="">All statuses</option>{statuses.filter(status => status !== 'Available').map(status => <option key={status}>{status}</option>)}</select></label>
        <label>Transaction type<select value={draft.kind} onChange={event => setField('kind', event.target.value)}>
          <option value="">All linked transactions</option><option value="bill">Has a bill</option><option value="payment">Has a vendor payment</option><option value="both">Has both</option>
        </select></label>
        <label>Cheque date from<input type="date" value={draft.from} max={draft.to || undefined} onChange={event => setField('from', event.target.value)} /></label>
        <label>Cheque date to<input type="date" value={draft.to} min={draft.from || undefined} onChange={event => setField('to', event.target.value)} /></label>
        <div className="report-filter-actions">
          <button className="button primary" disabled={busy}>Apply filters</button>
          <button type="button" className="button" onClick={() => { setDraft(emptyFilters); setFilters({ ...emptyFilters }); setPage(1); }}>Clear</button>
        </div>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="table-panel">
        <div className="table-heading"><div><h2>Linked cheque leaves</h2>
          {!busy && result && <p>{result.total} matching {result.total === 1 ? 'leaf' : 'leaves'}</p>}
        </div></div>
        {busy ? <p className="empty" role="status">Loading cheque associations…</p> : result?.rows.length > 0 ? <>
          <div className="table-scroll"><table>
            <thead><tr><th>Cheque number</th><th>Bank / book</th><th>Payee</th><th>Cheque date</th><th className="number">Amount</th><th>Status</th><th>Books bill</th><th>Books payment</th></tr></thead>
            <tbody>{result.rows.map(row => <tr key={row.id}>
              <td><button type="button" className="number-link" onClick={() => setSelected(row.id)} aria-label={`View association for cheque ${row.number} in ${row.book}`}>{row.number}</button></td>
              <td>{row.bank}<small>{row.book}</small></td><td>{row.payee}</td>
              <td>{row.date}</td><td className="number">{money(row)}</td>
              <td><span className={`status status-${row.status.toLowerCase()}`}><i />{row.status}</span></td>
              <td>{linkLabel(row.bill)}</td><td>{linkLabel(row.payment)}</td>
            </tr>)}</tbody>
          </table></div>
          <div className="books-pagination"><span>Page {result.page} of {result.pages}</span>
            <button type="button" className="button" disabled={result.page <= 1} onClick={() => setPage(result.page - 1)}>Previous</button>
            <button type="button" className="button" disabled={result.page >= result.pages} onClick={() => setPage(result.page + 1)}>Next</button>
          </div>
        </> : !error && <p className="empty">No linked cheque leaves match these filters.</p>}
      </div>
    </section>
    {selected && <AssociationDetails id={selected} onClose={() => setSelected(null)} />}
  </>;
}

function AssociationDetails({ id, onClose }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    request(`${reportUrl}/${encodeURIComponent(id)}`, 'GET', undefined, controller.signal)
      .then(setDetail).catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [id]);

  const values = detail && [
    ['Bank', detail.bank], ['Account', detail.account], ['Cheque book', detail.book], ['Payee', detail.payee],
    ['Cheque date', detail.date], ['Amount', money(detail)], ['Status', detail.status], ['Cheque type', detail.type],
    ['Memo', detail.memo], ['Print template', detail.print && `${detail.print.template} · Revision ${detail.print.revision}`],
  ];
  return <Modal title={detail ? `Cheque ${detail.number} · ${detail.book}` : 'Cheque association'} onClose={onClose} wide>
    <div className="modal-body detail-body">
      {error && <p className="error" role="alert">{error}</p>}
      {!detail && !error && <p role="status">Loading association and Books details…</p>}
      {detail && <>
        <DetailGrid values={values} />
        {detail.print && <div><a href={`/api/prints/${encodeURIComponent(detail.print.id)}`} className="button" target="_blank" rel="noreferrer"><Printer size={16} /> Open cheque PDF</a></div>}
        {detail.bill && <BooksAssociation link={detail.bill} bill />}
        {detail.payment && <BooksAssociation link={detail.payment} />}
        <section className="history"><h3>Cheque activity</h3>
          {detail.events.length ? <ul>{detail.events.map((event, index) => <li key={index}><i /><div>{event.label}<small>{[event.actor, time(event.date)].filter(Boolean).join(' · ')}</small></div></li>)}</ul>
            : <p>No activity recorded for this leaf.</p>}
        </section>
      </>}
    </div>
    <div className="modal-footer"><button className="button" type="button" onClick={onClose}>Close</button></div>
  </Modal>;
}

function DetailGrid({ values }) {
  return <dl className="detail-grid">{values.filter(([, value]) => value !== undefined && value !== null && value !== '').map(([label, value]) => (
    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
  ))}</dl>;
}

function BooksAssociation({ link, bill = false }) {
  const record = link.current ?? link.snapshot;
  const saved = link.snapshot;
  const summary = [
    ['Transaction ID', link.id], ['Books organisation ID', link.organisationId], ['Associated at', time(link.linkedAt)], ['Associated by', link.linkedBy],
    ['Vendor', record?.payee], ['Books reference', record?.reference], [bill ? 'Bill date' : 'Payment date', record?.date],
    [link.current ? (bill ? 'Current total' : 'Current payment amount') : (bill ? 'Saved total' : 'Saved payment amount'), record && record.amount != null ? amount(record.amount, record) : null],
    [bill ? 'Total at association' : 'Payment amount at association', link.current && saved?.amount != null ? amount(saved.amount, saved) : null],
    ...(!record ? [] : bill
      ? [['Due date', record.dueDate], ['Bill status', record.status],
        [link.current ? 'Current outstanding balance' : 'Saved outstanding balance', record.balance == null ? null : amount(record.balance, record)],
        ['Tax total', record.taxTotal == null ? null : amount(record.taxTotal, record)]]
      : [['Mode', record.mode], ['Paid-through account', record.bank], ['Books cheque number', record.chequeNumbers?.join(', ')], ['Books cheque status', record.chequeStatuses?.join(', ')]]),
  ];
  return <section className="association-detail">
    <div className="association-header"><h3>{bill ? 'Zoho Books bill' : 'Zoho Books vendor payment'} · {linkLabel(link)}</h3>
      <span className={`status ${link.current ? 'status-cleared' : ''}`}>{link.current ? 'Live details' : link.availability === 'sample' ? 'Sample record' : 'Saved details'}</span>
    </div>
    {link.availability === 'unavailable' && <p className="muted">Live Books details are unavailable. Showing the saved association.</p>}
    <DetailGrid values={summary} />
    {record && <>
      <RecordLines title="Line items" rows={record.items?.map(item => [item.name, item.quantity, amount(item.total, record)])} />
      <RecordLines title="Taxes" rows={record.taxes?.map(tax => [tax.name, amount(tax.amount, record)])} />
      <RecordLines title={bill ? 'Applied payments' : 'Applied bills'} rows={record.applied?.map(item => [item.number, item.date, amount(item.amount, record)])} />
      <RecordLines title="Applied credits" rows={record.credits?.map(item => [item.number, item.date, amount(item.amount, record)])} />
    </>}
  </section>;
}
