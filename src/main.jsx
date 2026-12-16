import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowDownToLine, ArrowLeft, ArrowRight, BookOpen, Check, ChevronDown, ChevronRight,
  ClipboardList, Cloud, FileSpreadsheet, FileText, Landmark, LayoutTemplate, Plus, Printer, RotateCcw, Search,
  SlidersHorizontal, Wallet, X, Settings as SettingsIcon,
} from 'lucide-react';
import { accountTypes, currency, indianBanks, statuses, types } from '../shared/cheque.js';
import { Templates } from './templates.jsx';
import { Modal } from './modal.jsx';
import { ChequePreview } from './cheque-preview.jsx';
import { PhotoTools } from './photo-tools.jsx';
import { request } from './api.js';
import { Settings } from './settings.jsx';
import { BooksRecords } from './books-records.jsx';
import { AssociationsReport } from './associations-report.jsx';
import './styles.css';

const localDate = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());
const displayDate = value => value ? new Date(`${value}T12:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const transitionLabels = { Issued: 'Mark as issued', Cleared: 'Mark as cleared', Bounced: 'Mark as bounced', Voided: 'Void cheque' };

function newerLocalDemo(data) {
  const url = new URL(window.location.href);
  if (data.booksIntegration || !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      !['4173', '4174', '4175'].includes(url.port)) return null;
  url.port = '4177';
  url.search = '';
  return url.href;
}

function Status({ value }) {
  return <span className={`status status-${value.toLowerCase()}`}><i />{value}</span>;
}

function App() {
  const [data, setData] = useState(null);
  const query = new URLSearchParams(location.search);
  const [session, setSession] = useState(null);
  const [page, setPage] = useState(['settings', 'reports'].includes(query.get('view')) ? query.get('view') : 'register');
  const [settingsTab, setSettingsTab] = useState(query.get('view') === 'settings' ? 'integrations' : 'organisation');
  const [localProfile, setLocalProfile] = useState({});
  const [bookId, setBookId] = useState(null);
  const [modal, setModal] = useState(null);
  const [notice, setNotice] = useState('');
  const [loadError, setLoadError] = useState('');
  const [resetVisible, setResetVisible] = useState(false);

  const reload = () => request('/api/state').then(setData);
  async function load() {
    setLoadError('');
    const current = await request('/api/session').catch(error => {
      if (error.status !== 404) throw error;
      return { signedIn: true, activeId: 'legacy', demo: true, identity: { name: 'Demo operator' }, workspaces: [] };
    });
    setSession(current);
    if (current.activeId) await reload();
    else setData(null);
  }
  useEffect(() => { load().catch(error => setLoadError(error.message)); }, []);

  function openSettings(tab = 'organisation') {
    setSettingsTab(tab);
    setPage('settings');
  }

  const update = (group, value) => {
    setData(current => ({
      ...current,
      [group]: current[group].some(item => item.id === value.id)
        ? current[group].map(item => item.id === value.id ? value : item)
        : [...current[group], value],
    }));
    return value;
  };
  const openNew = (source = null, leaf = null) => {
    setNotice('');
    setModal({ type: 'new', source, leaf });
  };
  const openLeaf = leaf => {
    if (leaf.status === 'Available') openNew(null, leaf);
    else setModal({ type: 'details', id: leaf.id });
  };
  const book = data?.books.find(item => item.id === bookId) ?? data?.books[0];
  const selectedLeaf = data?.leaves.find(item => item.id === modal?.id);
  const admin = !data?.role || ['owner', 'admin'].includes(data.role);
  const nav = [
    ['register', 'Cheque register', ClipboardList],
    ...(admin ? [['templates', 'Templates', LayoutTemplate]] : []),
    ['sources', 'Zoho Books', Cloud],
    ['reports', 'Reports', FileSpreadsheet],
    ['settings', 'Settings', SettingsIcon],
  ];

  async function reset() {
    try {
      setData(await request('/api/reset', 'POST'));
      setBookId(null);
      setPage('register');
      setModal(null);
      setResetVisible(false);
      setNotice('Sample data restored.');
    } catch (error) {
      setResetVisible(false);
      setNotice(error.message);
    }
  }

  if (session && (!session.signedIn || !session.activeId)) {
    return <WorkspaceGate session={session} onChange={load} error={loadError || query.get('error')} />;
  }
  if (!data) {
    return <main className="loading"><Wallet size={32} /><h1>Cheque Desk</h1><p>{loadError || 'Loading Cheque Desk…'}</p>{loadError && <button className="button" onClick={() => load().catch(error => setLoadError(error.message))}>Retry</button>}</main>;
  }

  const bank = data.banks.find(item => item.id === book?.bankId);
  const updatedDemo = newerLocalDemo(data);
  const title = nav.find(item => item[0] === page)?.[1] || 'Cheque register';
  const workspaceName = localProfile.organisation || session?.workspaces.find(item => item.id === session.activeId)?.name || 'Demo workspace';
  const userName = localProfile.name || session?.identity?.name || 'Demo operator';
  const initials = userName.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark"><Wallet size={21} strokeWidth={2.3} /></span><div>Cheque Desk<small>Finance workspace</small></div></div>
        <nav className="nav" aria-label="Workspace">
          <div className="nav-caption">WORKSPACE</div>
          {nav.map(([id, label, Icon]) => (
            <button className={page === id ? 'nav-item active' : 'nav-item'} aria-current={page === id ? 'page' : undefined} key={id} aria-label={label} onClick={() => { setPage(id); setNotice(''); }}>
              <Icon size={18} /><span>{label}</span>{page === id && <ChevronRight className="nav-arrow" size={15} />}
            </button>
          ))}
        </nav>
        <div className="sidebar-footer">
          {session?.demo
            ? <button className="reset" aria-label="Reset sample data" onClick={() => setResetVisible(true)}><RotateCcw size={16} /> Reset sample data</button>
            : <>
              {session?.workspaces.length > 1 && <button className="reset" onClick={() => {
                setSession(current => ({ ...current, activeId: null }));
                setLocalProfile({});
                setData(null);
                setModal(null);
              }}>Switch organisation</button>}
              <button className="reset" onClick={async () => {
                try { await request('/api/auth/logout', 'POST'); setData(null); setModal(null); setLocalProfile({}); await load(); }
                catch (error) { setNotice(error.message); }
              }}>Sign out</button>
            </>}
          <div className="profile"><span className="avatar">{initials}</span><div>{userName}<small>{workspaceName}</small></div></div>
        </div>
      </aside>
      <main className="main">
        <header className="topbar"><div>Workspace <ChevronRight size={14} /> <strong>{title}</strong></div>{session?.demo && <span className="mode"><i /> Demo mode</span>}</header>
        <div className="content" key={data.generation}>
          {updatedDemo && <div className="notice" role="status">This session contains your earlier demo activity. <a href={updatedDemo}>Open the updated demo</a> to use Books integration and user settings.</div>}
          {notice && <div className="notice" role="status">{notice}<button className="icon-btn" aria-label="Dismiss message" onClick={() => setNotice('')}><X size={16} /></button></div>}
          {page === 'register' && (book
            ? <Register data={data} book={book} bank={bank} admin={admin} setBookId={setBookId} onNew={() => openNew()} updatedDemo={updatedDemo} onNewBook={() => setModal({ type: 'book' })} onBookTemplate={() => setModal({ type: 'bookTemplate' })} onLeaf={openLeaf} />
            : <EmptyRegister admin={admin} onNewBook={() => setModal({ type: 'book' })} onSettings={() => openSettings('integrations')} />)}
          {page === 'templates' && admin && (data.templates.length ? <Templates data={data} legacy={Boolean(updatedDemo) && !data.templatePhotoAlignment}
            create={async newTemplate => update('templates', await request('/api/templates', 'POST', newTemplate))}
            save={async draft => update('templates', await request(`/api/templates/${draft.id}`, 'PUT', draft))}
          /> : <section className="panel settings-panel"><h2>Cheque templates</h2><p>Add a bank account or fetch accounts from Zoho Books to create its first template.</p><button className="button" onClick={() => openSettings('integrations')}>Open integrations</button></section>)}
          {page === 'sources' && (updatedDemo ? <a className="button primary" href={updatedDemo}>Open updated Zoho Books integration</a>
            : <BooksRecords data={data} onSettings={() => openSettings('integrations')} onPrepare={record => openNew(record)} onLink={async (record, leafId) => {
              const leaf = await request(`/api/books/payments/${record.id}/link`, 'POST', { leafId, confirmed: true });
              update('leaves', leaf);
              setNotice(`Books payment linked to cheque ${leaf.number}.`);
            }} />)}
          {page === 'reports' && (data.chequeReports ? <AssociationsReport data={data} />
            : <section className="panel settings-panel"><h2>Cheque associations</h2><a className="button" href="http://127.0.0.1:4177/?view=reports">Open the reports demo</a></section>)}
          {page === 'settings' && (updatedDemo ? <a className="button primary" href={updatedDemo}>Open updated Settings</a>
            : <Settings key={settingsTab} initialTab={settingsTab} data={data} reload={reload} onProfile={value => setLocalProfile(current => ({ ...current, ...value }))} />)}
        </div>
      </main>
      {modal?.type === 'bookTemplate' && <BookTemplate book={book} templates={data.templates.filter(item => item.bankId === book.bankId)} onClose={() => setModal(null)} onSave={async templateId => {
        update('books', await request(`/api/books/${book.id}`, 'PATCH', { templateId }));
        setModal(null);
        setNotice(`Print template updated for ${book.name}.`);
      }} />}
      {modal?.type === 'book' && <NewBook data={data} defaultBank={book?.bankId} onClose={() => setModal(null)} onSave={async form => {
        const created = await request('/api/books', 'POST', form);
        setData(current => ({
          ...current,
          banks: current.banks.some(item => item.id === created.bank.id) ? current.banks : [...current.banks, created.bank],
          templates: current.templates.some(item => item.id === created.template.id) ? current.templates : [...current.templates, created.template],
          books: [...current.books, created.book],
          leaves: [...current.leaves, ...created.leaves],
        }));
        setBookId(created.book.id);
        setModal(null);
        setNotice(`Cheque book ${created.book.name} added with ${created.leaves.length} available leaves.`);
      }} />}
      {modal?.type === 'new' && <NewCheque data={data} defaultBook={book?.id} source={modal.source} leaf={modal.leaf} onClose={() => setModal(null)} onSave={async form => {
        const leaf = await request('/api/cheques', 'POST', form);
        update('leaves', leaf);
        setBookId(leaf.bookId);
        setPage('register');
        setModal({ type: 'details', id: leaf.id });
      }} />}
      {modal?.type === 'details' && selectedLeaf && <ChequeDetails leaf={selectedLeaf} data={data} legacy={Boolean(updatedDemo) && !data.templatePhotoAlignment} onClose={() => setModal(null)} update={value => update('leaves', value)} />}
      {resetVisible && <Modal title="Reset sample data?" onClose={() => setResetVisible(false)}>
        <div className="modal-body">This restores the original sample cheque books, templates, and print history.</div>
        <div className="modal-footer"><button className="button" onClick={() => setResetVisible(false)}>Cancel</button><button className="button primary" onClick={reset}>Reset demo</button></div>
      </Modal>}
    </div>
  );
}

function Register({ data, book, bank, admin, setBookId, onNew, onNewBook, onBookTemplate, onLeaf, updatedDemo }) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('All statuses');
  const leaves = data.leaves.filter(item => item.bookId === book.id);
  const search = query.trim().toLowerCase();
  const filtered = leaves.filter(leaf => (
    (status === 'All statuses' || leaf.status === status) &&
    (!search || leaf.number.includes(search) || leaf.cheque?.payee.toLowerCase().includes(search))
  ));
  const counts = [
    ['Available leaves', leaves.filter(leaf => leaf.status === 'Available').length, BookOpen, 'green'],
    ['Reserved to print', leaves.filter(leaf => leaf.status === 'Reserved').length, Printer, 'gold'],
    ['Printed or issued', leaves.filter(leaf => ['Printed', 'Issued', 'Cleared', 'Bounced'].includes(leaf.status)).length, FileText, 'blue'],
    ['Voided leaves', leaves.filter(leaf => leaf.status === 'Voided').length, X, 'rose'],
  ];

  return <>
    <div className="page-title"><div><h1>Cheque register</h1><p>Manage cheque books, track each leaf, and prepare payments for print.</p></div><button className="button primary" disabled={bank.booksActive === false || (bank.currency && bank.currency !== 'INR')} onClick={onNew}><Plus size={19} /> New cheque</button></div>
    <section className="books" aria-label="Cheque books">
      <div className="section-label"><h2>Cheque books</h2><span>{data.books.length} books</span>
        {admin && (updatedDemo && !data.templatePhotoAlignment
          ? <a className="button add-book" href={updatedDemo}><Plus size={16} /> New cheque book</a>
          : <button className="button add-book" onClick={() => { setQuery(''); setStatus('All statuses'); onNewBook(); }}><Plus size={16} /> New cheque book</button>)}
      </div>
      <div className="book-grid">
        {data.books.map(item => {
          const owner = data.banks.find(candidate => candidate.id === item.bankId);
          return <button key={item.id} className={item.id === book.id ? 'book selected' : 'book'} onClick={() => { setBookId(item.id); setQuery(''); setStatus('All statuses'); }} aria-pressed={item.id === book.id}>
            <span className={`tile ${owner.color}`}><Landmark size={21} /></span><span className="book-label"><strong>{owner.name}</strong><small>{item.name} · {owner.account}</small></span><span className="book-check">{item.id === book.id && <Check size={13} />}</span>
          </button>;
        })}
      </div>
    </section>
    <section className="stats" aria-label="Selected book totals">
      {counts.map(([label, count, Icon, color]) => <div className="stat" key={label}><span className={`tile ${color}`}><Icon size={18} /></span><div><strong>{count}</strong><span>{label}</span></div></div>)}
    </section>
    <section className="table-panel">
      <div className="table-heading">
        <div><h2>{book.name} <span className="book-status">{counts[0][1] ? 'Active' : 'Exhausted'}</span></h2><p>{bank.name} · Leaves {book.start}–{book.end}</p>
          {admin && (!updatedDemo || data.templatePhotoAlignment) && <button className="template-link" onClick={onBookTemplate}><LayoutTemplate size={14} /> {data.templates.find(item => item.id === book.templateId)?.name} <span>Change</span></button>}
        </div>
        <div className="table-tools">
          <label className="input-icon"><Search size={17} /><input aria-label="Search cheque numbers or payees" placeholder="Search cheques…" value={query} onChange={event => setQuery(event.target.value)} /></label>
          <label className="input-icon select-wrap"><SlidersHorizontal size={16} /><select aria-label="Filter by status" value={status} onChange={event => setStatus(event.target.value)}>{['All statuses', ...statuses].map(value => <option key={value}>{value}</option>)}</select><ChevronDown size={14} /></label>
        </div>
      </div>
      <div className="table-scroll">
        <table>
          <thead><tr><th>Cheque no.</th><th>Payee</th><th>Cheque date</th><th className="number">Amount</th><th>Status</th><th aria-label="Open cheque" /></tr></thead>
          <tbody>{filtered.map(leaf => <tr key={leaf.id}>
            <td><button className="number-link" onClick={() => onLeaf(leaf)}>{leaf.number}</button></td>
            <td className="payee">{leaf.cheque?.payee || '—'}</td>
            <td>{displayDate(leaf.cheque?.date)}</td>
            <td className="number">{leaf.cheque ? currency.format(leaf.cheque.paise / 100) : '—'}</td>
            <td><Status value={leaf.status} /></td>
            <td><button className="icon-btn" aria-label={`Open cheque ${leaf.number}`} onClick={() => onLeaf(leaf)}><ChevronRight size={17} /></button></td>
          </tr>)}</tbody>
        </table>
        {!filtered.length && <p className="empty">No cheque leaves match your filters.</p>}
      </div>
      <div className="table-footer">Showing {filtered.length} of {leaves.length} cheque leaves</div>
    </section>
  </>;
}

function BookTemplate({ book, templates, onClose, onSave }) {
  const [value, setValue] = useState(book.templateId);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try { await onSave(value); }
    catch (failure) { setError(failure.message); setBusy(false); }
  }

  return <Modal title={`Print template for ${book.name}`} onClose={onClose}>
    <form onSubmit={submit}>
      <div className="modal-body form-grid">
        <label className="full">Cheque template<select value={value} onChange={event => setValue(event.target.value)}>
          {templates.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        {error && <p className="error full" role="alert">{error}</p>}
      </div>
      <div className="modal-footer"><button className="button" type="button" onClick={onClose}>Cancel</button><button className="button primary" disabled={busy || value === book.templateId}>Use template</button></div>
    </form>
  </Modal>;
}

function NewBook({ data, defaultBank, onClose, onSave }) {
  const availableBanks = data.banks.filter(bank => bank.booksActive !== false && (!bank.currency || bank.currency === 'INR'));
  const initialBank = availableBanks.find(bank => bank.id === defaultBank)?.id ?? availableBanks[0]?.id ?? '';
  const [bankId, setBankId] = useState(initialBank);
  const [templateId, setTemplateId] = useState(() => data.templates.find(item => item.bankId === initialBank)?.id || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const addingAccount = bankId === '';

  async function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      await onSave({
        bankId, templateId, name: fields.get('name'), start: fields.get('start'), end: fields.get('end'),
        newAccount: addingAccount ? {
          name: fields.get('bankName'), type: fields.get('accountType'), lastFour: fields.get('lastFour'),
        } : undefined,
      });
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  }

  return <Modal title="New cheque book" onClose={onClose}>
    <form onSubmit={submit}>
      <div className="modal-body form-grid">
        <label className="full">Bank account<select value={bankId} onChange={event => {
          const id = event.target.value;
          setBankId(id);
          setTemplateId(data.templates.find(item => item.bankId === id)?.id || '');
        }}>
          {availableBanks.map(bank => <option key={bank.id} value={bank.id}>{bank.name} · {bank.account}</option>)}
          <option value="">Add a bank account</option>
        </select></label>
        {addingAccount ? <>
          <label className="full">Bank name<input name="bankName" list="indian-banks" required maxLength={80} placeholder="Select or enter a bank name" />
            <datalist id="indian-banks">{indianBanks.map(name => <option key={name} value={name} />)}</datalist>
          </label>
          <label>Account type<select name="accountType">{accountTypes.map(type => <option key={type}>{type}</option>)}</select></label>
          <label>Last four account digits<input name="lastFour" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} required placeholder="1234" /></label>
          <p className="hint full">A starter template will be created for this account. Adjust it to match your bank-issued leaf.</p>
        </> : <label className="full">Cheque template<select required value={templateId} onChange={event => setTemplateId(event.target.value)}>
          {data.templates.filter(item => item.bankId === bankId).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>}
        <label className="full">Cheque book name<input name="name" required maxLength={50} placeholder="e.g. SBI-2026-03" /></label>
        <label>First cheque number<input name="start" inputMode="numeric" pattern="[0-9]{6}" title="Enter six digits, including leading zeroes" maxLength={6} required placeholder="000121" /></label>
        <label>Last cheque number<input name="end" inputMode="numeric" pattern="[0-9]{6}" title="Enter six digits, including leading zeroes" maxLength={6} required placeholder="000130" /></label>
        {error && <p className="error full" role="alert">{error}</p>}
      </div>
      <div className="modal-footer"><button className="button" type="button" onClick={onClose}>Cancel</button><button className="button primary" disabled={busy}><Plus size={16} /> Add cheque book</button></div>
    </form>
  </Modal>;
}

function WorkspaceGate({ session, onChange, error }) {
  const [name, setName] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  async function open(url, body) {
    setFailure('');
    setBusy(true);
    try { await request(url, 'POST', body); await onChange(); }
    catch (problem) { setFailure(problem.message); }
    finally { setBusy(false); }
  }
  return <main className="loading">
    <Wallet size={32} /><h1>Cheque Desk</h1>
    {error && <p className="error" role="alert">{error}</p>}
    {failure && <p className="error" role="alert">{failure}</p>}
    {!session.signedIn ? <a className="button primary" href="/api/auth/start">Sign in with Zoho</a> : <>
      {session.workspaces.length ? <>
        <p>Choose an organisation to open.</p>
        {session.workspaces.map(row => <button className="button" key={row.id} disabled={busy} onClick={() => open('/api/organisations/select', { id: row.id })}>{row.name}</button>)}
      </> : <p>Ask your organisation admin to activate your access, or create a new organisation.</p>}
      <form className="form-grid panel settings-panel workspace-form" onSubmit={event => {
        event.preventDefault();
        open('/api/organisations', { name });
      }}>
        <label className="full">New organisation name<input required maxLength={100} value={name} onChange={event => setName(event.target.value)} /></label>
        <div className="full"><button className="button primary" disabled={busy}>Create organisation</button></div>
      </form>
      <button className="button" disabled={busy} onClick={async () => {
        try { await request('/api/auth/logout', 'POST'); await onChange(); }
        catch (failure) { setFailure(failure.message); }
      }}>Sign out</button>
    </>}
  </main>;
}

function EmptyRegister({ admin, onNewBook, onSettings }) {
  return <>
    <div className="page-title"><div><h1>Cheque register</h1><p>Create your first cheque book to start reserving cheque numbers.</p></div></div>
    <section className="panel settings-panel">
      <h2>No cheque books yet</h2>
      {admin ? <div className="settings-actions"><button className="button primary" onClick={onNewBook}><Plus size={16} /> New cheque book</button><button className="button" onClick={onSettings}>Fetch Books banks</button></div>
        : <p>Ask your organisation admin to add a cheque book.</p>}
    </section>
  </>;
}

function NewCheque({ data, defaultBook, source, leaf, onClose, onSave }) {
  const books = data.books.filter(book => data.banks.some(bank => bank.id === book.bankId
    && bank.booksActive !== false && (!bank.currency || bank.currency === 'INR')));
  const [form, setForm] = useState({
    bookId: [leaf?.bookId, defaultBook].find(id => books.some(book => book.id === id)) || books[0]?.id || '', leafId: leaf?.id || '',
    payee: source?.payee || '', date: localDate(), type: types[0],
    amount: source ? Number(source.balance).toFixed(2) : '',
    memo: source?.number || '', booksBillId: source?.id || null,
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const formField = field => ({ value: form[field], onChange: event => setForm(current => ({ ...current, [field]: event.target.value })) });
  const available = data.leaves.filter(item => item.bookId === form.bookId && item.status === 'Available');
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try { await onSave(form); }
    catch (failure) { setError(failure.message); setBusy(false); }
  }
  return <Modal title="Prepare a cheque" onClose={onClose}>
    <form onSubmit={submit}>
      <div className="modal-body form-grid">
        {source && <p className="hint full"><Cloud size={16} /> Zoho Books bill {source.number}</p>}
        <label>Cheque book<select value={form.bookId} onChange={event => setForm(current => ({ ...current, bookId: event.target.value, leafId: '' }))}>
          {books.map(book => <option key={book.id} value={book.id}>{data.banks.find(bank => bank.id === book.bankId).name} · {book.name}</option>)}
        </select></label>
        <label>Cheque leaf<select {...formField('leafId')}><option value="">Next available leaf</option>{available.map(item => <option key={item.id} value={item.id}>{item.number}</option>)}</select></label>
        <label className="full">Payee<input required readOnly={Boolean(source)} maxLength={100} {...formField('payee')} placeholder="Enter payee name" /></label>
        <label>Amount (INR)<input required inputMode="decimal" placeholder="0.00" {...formField('amount')} /></label>
        <label>Cheque date<input required type="date" {...formField('date')} /></label>
        <label>Cheque type<select {...formField('type')}>{types.map(item => <option key={item}>{item}</option>)}</select></label>
        <label className="full">Memo <span className="muted">(optional)</span><input maxLength={120} {...formField('memo')} /></label>
        {error && <p role="alert" className="error full">{error}</p>}
      </div>
      <div className="modal-footer"><button type="button" className="button" onClick={onClose}>Cancel</button><button className="button primary" disabled={busy || !available.length}>Reserve cheque <ArrowRight size={16} /></button></div>
    </form>
  </Modal>;
}

function ChequeDetails({ leaf, data, legacy, onClose, update }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [preview, setPreview] = useState(null);
  const [photo, setPhoto] = useState(null);
  const cheque = leaf.cheque;
  const sample = data.demo !== false;
  const book = data.books.find(item => item.id === leaf.bookId);
  const source = data.sources.find(item => item.id === cheque.sourceId);
  const template = preview?.template ?? leaf.print?.template ?? data.templates.find(item => item.id === book.templateId);
  const bank = data.banks.find(item => item.id === book.bankId);
  const next = { Printed: ['Issued', 'Voided'], Issued: ['Cleared', 'Bounced'], Bounced: ['Voided'] }[leaf.status] || [];
  async function act(endpoint, body) {
    setBusy(true);
    setError('');
    try {
      const updated = await request(`/api/cheques/${leaf.id}/${endpoint}`, 'POST', body);
      update(updated);
      if (updated.print) setPreview({ template: updated.print.template, cheque: updated.print.cheque, issues: [] });
    }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  async function togglePreview() {
    setPhoto(null);
    setPreview(null);
    setShowPreview(!showPreview);
    if (showPreview) return;
    setBusy(true);
    setError('');
    try { setPreview(await request(`/api/cheques/${leaf.id}/preview`)); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  function preparePrint() {
    const expectedTemplate = showPreview && preview
      ? { id: preview.template.id, revision: preview.template.revision }
      : undefined;
    return act('print', expectedTemplate ? { expectedTemplate } : undefined);
  }

  return <Modal title={`Cheque ${leaf.number}`} onClose={onClose} wide={showPreview}>
    <div className="modal-body detail-body">
      <div className="detail-top"><div><small>{book.name}</small><h3>{cheque.payee}</h3><strong>{currency.format(cheque.paise / 100)}</strong></div><Status value={leaf.status} /></div>
      <dl className="detail-grid"><div><dt>Cheque date</dt><dd>{displayDate(cheque.date)}</dd></div><div><dt>Cheque type</dt><dd>{cheque.type}</dd></div>{cheque.memo && <div><dt>Memo</dt><dd>{cheque.memo}</dd></div>}{source && <div><dt>Sample source</dt><dd>{source.product} · {source.reference}</dd></div>}
      {cheque.booksSource && <div><dt>Zoho Books bill</dt><dd>{cheque.booksSource.reference}</dd></div>}
      {cheque.booksPayment && <div><dt>Zoho Books payment</dt><dd>{cheque.booksPayment.reference}</dd></div>}</dl>
      {leaf.status === 'Reserved' && <div className="print-box">
        <h3><Printer size={17} /> {sample ? 'Sample print' : 'Cheque print'}</h3>
        {template && !legacy && <button className="button preview-button" type="button" aria-expanded={showPreview} disabled={busy} onClick={togglePreview}>{showPreview ? 'Close preview' : 'Print preview'}</button>}
        {showPreview && template && <div className="draft-preview" aria-label="Print preview">
          <h3>{template.name} · Revision {template.revision}</h3>
          <PhotoTools template={template} onPhoto={setPhoto} />
          <ChequePreview template={template} bank={bank} cheque={preview?.cheque ?? cheque} photo={photo} sample={sample} />
          {preview?.issues.length > 0 && <ul className="preview-issues error" role="alert">{preview.issues.map(issue => <li key={issue}>{issue}</li>)}</ul>}
        </div>}
        {leaf.print ? <>
          <p>Open the PDF at actual size. Then record the print outcome below.</p>
          <a className="button" href={`/api/prints/${leaf.print.id}`} target="_blank" rel="noreferrer"><ArrowDownToLine size={16} /> {sample ? 'Open sample PDF' : 'Open cheque PDF'}</a>
          <div className="print-actions"><button disabled={busy} className="button primary" onClick={() => act('status', { status: 'Printed' })}><Check size={16} /> Confirm printed</button><button disabled={busy} className="button danger" onClick={() => act('status', { status: 'Voided' })}>Mark leaf as spoiled</button></div>
        </> : <><p>{sample ? 'Generate a marked PDF using this book’s saved template.' : 'Generate a PDF for your preprinted cheque leaf.'}</p><button disabled={busy || (showPreview && preview?.issues.length > 0)} className="button primary" onClick={preparePrint}><Printer size={16} /> {sample ? 'Prepare sample PDF' : 'Prepare cheque PDF'}</button></>}
      </div>}
      {next.length > 0 && <div className="print-actions">{next.map(status => <button key={status} disabled={busy} className={status === 'Voided' ? 'button danger' : 'button'} onClick={() => act('status', { status })}>{transitionLabels[status]}</button>)}</div>}
      {error && <p className="error" role="alert">{error}</p>}
      <section className="history"><h3>Activity</h3><ul>{leaf.events.map((event, index) => <li key={index}><i /><div>{event.label}<small>{event.actor} · {new Date(event.date).toLocaleString('en-IN')}</small></div></li>)}</ul></section>
    </div>
    <div className="modal-footer"><button className="button" onClick={onClose}><ArrowLeft size={16} /> Back to register</button></div>
  </Modal>;
}

createRoot(document.getElementById('root')).render(<App />);
