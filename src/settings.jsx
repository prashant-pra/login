import React, { useEffect, useState } from 'react';
import { Building2, Cloud, RefreshCw, UserRound, Users } from 'lucide-react';
import { request } from './api.js';
import { Modal } from './modal.jsx';

const companyFields = [
  ['name', 'Organisation name', 100], ['businessEmail', 'Business email', 160, 'email'],
  ['phone', 'Business phone', 40, 'tel'], ['gstin', 'GSTIN', 15], ['address', 'Business address', 350],
];
const profileFields = [['name', 'Display name', 100], ['phone', 'Phone', 40, 'tel']];

export function Settings({ data, reload, initialTab, onProfile }) {
  const [tab, setTab] = useState(initialTab || 'organisation');
  const [settings, setSettings] = useState(null);
  const [users, setUsers] = useState(null);
  const [selection, setSelection] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState(() => new URLSearchParams(location.search).get('error') || '');
  const admin = ['owner', 'admin'].includes(settings?.role);
  const tabs = [
    ['organisation', 'Organisation', Building2], ['profile', 'My profile', UserRound],
    ...(admin ? [['users', 'Users', Users]] : []), ['integrations', 'Integrations', Cloud],
  ];

  const load = () => request('/api/settings').then(setSettings);
  const loadUsers = () => request('/api/settings/users').then(setUsers);
  const chooseOrganisation = () => request('/api/books/organisations').then(setSelection);
  useEffect(() => {
    load().then(result => {
      if (['owner', 'admin'].includes(result.role) && new URLSearchParams(location.search).get('connected') === 'select') {
        return chooseOrganisation();
      }
    }).catch(failure => setError(failure.message));
  }, []);
  useEffect(() => {
    if (tab === 'users' && admin) loadUsers().catch(failure => setError(failure.message));
  }, [tab, admin]);

  async function run(task, success) {
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const result = await task();
      setNotice(typeof success === 'function' ? success(result) : success || '');
      return result;
    } catch (failure) {
      setError(failure.message);
      throw failure;
    } finally { setBusy(false); }
  }

  function refresh(kind) {
    run(async () => {
      const result = await request(`/api/books/${kind}/sync`, 'POST');
      await load();
      if (kind === 'banks') await reload();
      return result;
    }, result => kind === 'users'
      ? `${result.added} users added as inactive. ${result.suspended} users suspended.`
      : `${result.added} bank accounts added. ${result.updated} updated.`).catch(() => {});
  }

  function connect() {
    run(async () => {
      const response = await request('/api/books/connect/start', 'POST');
      if (response.url) window.location.assign(response.url);
      else await chooseOrganisation();
    }).catch(() => {});
  }

  return <>
    <div className="page-title"><div><h1>Settings</h1><p>Manage your organisation, user access and Zoho Books connection.</p></div></div>
    <div className="settings-tabs" aria-label="Settings sections">
      {tabs.map(([id, label, Icon]) => <button type="button" key={id} className={`button ${tab === id ? 'primary' : ''}`} aria-pressed={tab === id} onClick={() => { setTab(id); setNotice(''); setError(''); }}><Icon size={16} /> {label}</button>)}
    </div>
    {notice && <p className="notice" role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {!settings && !error && <p className="empty">Loading settings…</p>}
    {tab === 'organisation' && settings && <DetailForm key="organisation" title="Organisation details" fields={companyFields}
      values={settings.organisation} readOnly={!admin} onSave={values => run(async () => {
        const organisation = await request('/api/settings/organisation', 'PUT', values);
        setSettings(current => ({ ...current, organisation }));
        onProfile({ organisation: organisation.name });
      }, 'Organisation details saved.')} />}
    {tab === 'profile' && settings && <DetailForm key="profile" title="My profile" fields={profileFields}
      values={settings.user} email={settings.user.email} onSave={values => run(async () => {
        const user = await request('/api/settings/profile', 'PUT', values);
        setSettings(current => ({ ...current, user }));
        onProfile({ name: user.name });
      }, 'Profile saved.')} />}
    {tab === 'users' && admin && <UserDirectory data={users} busy={busy} onAccess={(user, status, role) =>
      run(async () => {
        await request(`/api/settings/users/${user.id}`, 'PATCH', { status, role });
        await loadUsers();
      }, status === 'active' ? 'User access saved.' : 'User access deactivated.').catch(() => {})
    } />}
    {tab === 'integrations' && settings && <section className="panel settings-panel">
      <div className="settings-heading"><span className="tile blue"><Cloud size={20} /></span><div><h2>Zoho Books</h2>
        <p>{settings.integration.organisationId ? `${settings.integration.name} · Organisation ${settings.integration.organisationId} · Locked` : 'Connect a Books organisation to fetch banks, users, bills and vendor payments.'}</p></div></div>
      {admin && <div className="settings-actions">
        <button className="button primary" type="button" disabled={busy} onClick={connect}>{settings.integration.organisationId ? 'Reauthorise Zoho Books' : settings.demo ? 'Connect sample Zoho Books' : 'Connect to Zoho Books'}</button>
        {settings.integration.organisationId && <>
          <button className="button" type="button" disabled={busy} onClick={() => refresh('banks')}><RefreshCw size={16} /> Fetch banks from Zoho Books</button>
          <button className="button" type="button" disabled={busy} onClick={() => refresh('users')}><RefreshCw size={16} /> Fetch users from Zoho Books</button>
        </>}
      </div>}
      {settings.integration.organisationId && <div className="sync-status">
        <p>Bank accounts fetched {settings.integration.banks?.fetchedAt ? new Date(settings.integration.banks.fetchedAt).toLocaleString() : 'pending'}</p>
        <p>Users fetched {settings.integration.users?.fetchedAt ? new Date(settings.integration.users.fetchedAt).toLocaleString() : 'pending'}</p>
      </div>}
      {admin && settings.integration.organisationId && <BankMapping data={data} busy={busy} onLink={(id, localId) =>
        run(async () => {
          await request(`/api/books/banks/${id}/link`, 'POST', { localId });
          await reload();
        }, 'Books bank linked to the existing account.').catch(() => {})
      } />}
    </section>}
    {selection && <OrganisationChoice selection={selection} onClose={() => {
      setSelection(null);
      window.history.replaceState({}, '', location.pathname);
    }} onConfirm={async id => {
      const connected = await request('/api/books/organisations', 'POST', { id });
      setSelection(null);
      setTab('integrations');
      window.history.replaceState({}, '', location.pathname);
      await Promise.all([load(), reload()]);
      const issues = [connected.banks?.error && `Banks: ${connected.banks.error}`, connected.users?.error && `Users: ${connected.users.error}`].filter(Boolean);
      setNotice(`Connected to ${connected.name}.`);
      setError(issues.join(' '));
    }} />}
  </>;
}

function DetailForm({ title, fields, values, email, readOnly, onSave }) {
  const [busy, setBusy] = useState(false);
  return <form className="panel settings-panel" onSubmit={async event => {
    event.preventDefault();
    const input = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    try { await onSave(input); } catch { /* Settings shows the server error. */ }
    finally { setBusy(false); }
  }}>
    <h2>{title}</h2>
    <div className="form-grid">
      {fields.map(([id, label, limit, type]) => <label key={id} className={id === 'address' ? 'full' : ''}>{label}
        {id === 'address' ? <textarea name={id} defaultValue={values[id]} maxLength={limit} rows={3} readOnly={readOnly} />
          : <input name={id} type={type || 'text'} defaultValue={values[id]} maxLength={limit} required={id === 'name'} readOnly={readOnly} />}
      </label>)}
      {email && <label>Sign-in email<input readOnly value={email} /></label>}
    </div>
    {!readOnly && <button className="button primary" disabled={busy}>Save changes</button>}
  </form>;
}

function UserDirectory({ data, busy, onAccess }) {
  return <section className="panel settings-panel">
    <h2>Organisation users</h2>
    {!data ? <p>Loading users…</p> : <>
      <div className="settings-owner"><strong>{data.owner.name}</strong><span>{data.owner.email} · Owner</span></div>
      {data.users.length ? <div className="table-scroll"><table>
        <thead><tr><th>Name</th><th>Books access</th><th>Cheque Desk access</th><th>App role</th><th>Action</th></tr></thead>
        <tbody>{data.users.map(user => <UserRow key={user.id} user={user} busy={busy} onAccess={onAccess} />)}</tbody>
      </table></div> : <p>Fetch users from the Zoho Books integration to manage their access here.</p>}
    </>}
  </section>;
}

function UserRow({ user, busy, onAccess }) {
  const [role, setRole] = useState(user.role);
  const active = user.status === 'active';
  return <tr>
    <td><strong>{user.name}</strong><small>{user.email}</small></td>
    <td>{user.booksActive ? 'Active' : 'Unavailable'}</td>
    <td><span className={`status ${active ? 'status-cleared' : user.status === 'suspended' ? 'status-voided' : ''}`}>{user.status[0].toUpperCase() + user.status.slice(1)}</span></td>
    <td><label className="input-icon"><select aria-label={`Role for ${user.name}`} value={role} onChange={event => setRole(event.target.value)}>
      <option value="operator">Operator</option><option value="admin">Admin</option>
    </select></label></td>
    <td><div className="settings-actions">
      {active ? <>
        {role !== user.role && <button className="button" disabled={busy} onClick={() => onAccess(user, 'active', role)}>Save role</button>}
        <button className="button" disabled={busy} onClick={() => onAccess(user, 'inactive', user.role)}>Deactivate</button>
      </> : <button className="button primary" disabled={busy || !user.booksActive || !user.email} onClick={() => onAccess(user, 'active', role)}>Activate</button>}
    </div></td>
  </tr>;
}

function OrganisationChoice({ selection, onClose, onConfirm }) {
  const [id, setId] = useState(selection.organisations[0]?.id || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <Modal title="Select Zoho Books organisation" onClose={onClose}>
    <form onSubmit={async event => {
      event.preventDefault();
      setBusy(true);
      setError('');
      try { await onConfirm(id); } catch (failure) { setError(failure.message); setBusy(false); }
    }}>
      <div className="modal-body form-grid">
        <p className="hint full">Once confirmed, this Cheque Desk organisation is permanently linked to the selected Books organisation.</p>
        {selection.organisations.length ? <label className="full">Books organisation<select value={id} onChange={event => setId(event.target.value)} required>
          {selection.organisations.map(org => <option key={org.id} value={org.id}>{org.name} · {org.id}</option>)}
        </select></label> : <p className="error full">The authorised Zoho account has no access to {selection.lockedId ? 'the locked Books organisation' : 'an eligible Books organisation'}.</p>}
        {error && <p className="error full" role="alert">{error}</p>}
      </div>
      <div className="modal-footer"><button type="button" className="button" onClick={onClose}>Cancel</button><button className="button primary" disabled={busy || !id}>{selection.lockedId ? 'Restore connection' : 'Confirm and lock organisation'}</button></div>
    </form>
  </Modal>;
}

function BankMapping({ data, busy, onLink }) {
  const available = data.banks.filter(bank => !bank.booksAccountId);
  const imported = data.banks.filter(bank => bank.booksActive && !data.books.some(book => book.bankId === bank.id));
  if (!available.length || !imported.length) return null;
  return <form className="form-grid bank-mapping" onSubmit={event => {
    event.preventDefault();
    const selected = new FormData(event.currentTarget);
    onLink(selected.get('bank'), selected.get('local'));
  }}>
    <h3 className="full">Link an imported bank to an existing account</h3>
    <label>Books bank<select name="bank" required>{imported.map(bank => <option key={bank.id} value={bank.id}>{bank.account}</option>)}</select></label>
    <label>Existing account<select name="local" required>{available.map(bank => <option key={bank.id} value={bank.id}>{bank.name} · {bank.account}</option>)}</select></label>
    <div className="full"><button className="button" disabled={busy}>Link accounts</button></div>
  </form>;
}
