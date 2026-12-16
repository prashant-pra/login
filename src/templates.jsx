import React, { useRef, useState } from 'react';
import { Check, ChevronDown, Copy, Grip, Landmark, Plus, Ruler, Save } from 'lucide-react';
import { fields, sampleCheque, pointsPerMm } from '../shared/cheque.js';
import { ChequePreview } from './cheque-preview.jsx';
import { PhotoTools } from './photo-tools.jsx';
import { Modal } from './modal.jsx';
const round = value => Math.round(value * 10) / 10;
const bound = (value, min, max) => Math.max(min, Math.min(max, value));

export function Templates({ data, legacy, save, create }) {
  const [template, setTemplate] = useState(() => structuredClone(data.templates[0]));
  const [fieldKey, setFieldKey] = useState('payee');
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [photo, setPhoto] = useState(null);
  const [mode, setMode] = useState(null);
  const workspace = useRef(null);
  const drag = useRef(null);
  const field = template.fields[fieldKey];
  const parent = data.banks.find(bank => bank.id === template.bankId);
  const original = data.templates.find(item => item.id === template.id);
  const dirty = JSON.stringify(template) !== JSON.stringify(original);

  function choose(value) {
    setTemplate(structuredClone(value));
    setFieldKey('payee');
    setPhoto(null);
    setMessage(null);
  }

  function confirmSwitch() {
    return !dirty || window.confirm('Discard unsaved changes to this template?');
  }

  function setField(key, patch) {
    setTemplate(current => ({
      ...current,
      fields: { ...current.fields, [key]: { ...current.fields[key], ...patch } },
    }));
    setMessage(null);
  }

  function startDrag(event, key) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      key, x: event.clientX, y: event.clientY, field: { ...template.fields[key] },
      scale: workspace.current.getBoundingClientRect().width / template.width,
    };
    setFieldKey(key);
  }

  function moveDrag(event) {
    if (!drag.current) return;
    const { key, x, y, field: initialField, scale } = drag.current;
    setField(key, {
      x: round(bound(initialField.x + (event.clientX - x) / scale, 0, template.width - initialField.width)),
      y: round(bound(initialField.y + (event.clientY - y) / scale, 0, template.height - initialField.fontSize / pointsPerMm)),
    });
  }

  function dimension(key, raw) {
    const value = raw === '' ? '' : Number(raw);
    setTemplate(current => {
      const next = { ...current, [key]: value };
      if ((key === 'width' && value >= 80 && value <= 300) || (key === 'height' && value >= 50 && value <= 160)) {
        next.fields = Object.fromEntries(Object.entries(current.fields).map(([name, item]) => {
          if (key === 'width') {
            const width = Math.min(item.width, value);
            return [name, { ...item, width, x: Math.min(item.x, value - width) }];
          }
          return [name, { ...item, y: Math.min(item.y, value - item.fontSize / pointsPerMm) }];
        }));
      }
      return next;
    });
    setMessage(null);
  }

  async function persist() {
    setBusy(true);
    setMessage(null);
    try {
      setTemplate(await save(template));
      setMessage({ text: 'Template saved.', error: false });
    } catch (error) {
      setMessage({ text: error.message, error: true });
    } finally {
      setBusy(false);
    }
  }

  const editor = {
    fieldKey,
    handlers: key => ({
      onPointerDown: event => startDrag(event, key),
      onPointerMove: moveDrag,
      onPointerUp: () => { drag.current = null; },
      onPointerCancel: () => { drag.current = null; },
      onClick: () => setFieldKey(key),
    }),
  };

  return <>
    <div className="page-title"><div><h1>Cheque templates</h1><p>Align printable fields to your bank-issued cheque leaf.</p></div>
      <div className="template-actions">
        {!legacy && <>
          <button className="button" onClick={() => { if (confirmSwitch()) setMode('new'); }}><Plus size={17} /> New template</button>
          <button className="button" onClick={() => { if (confirmSwitch()) setMode('duplicate'); }}><Copy size={16} /> Duplicate</button>
        </>}
        <button className="button primary" disabled={!dirty || busy} onClick={persist}><Save size={18} /> Save template</button>
      </div>
    </div>
    {message && <p className={message.error ? 'error' : 'notice'} role={message.error ? 'alert' : 'status'}>{!message.error && <Check size={16} />}{message.text}</p>}
    <div className="editor-layout" inert={busy || undefined}>
      <div className="panel editor-preview">
        <div className="editor-header"><div><h2>Layout preview</h2><p>Check sample details over your cheque photo as you adjust the layout.</p></div><span className="measurement"><Ruler size={16} /> {template.width || '—'} × {template.height || '—'} mm</span></div>
        {!legacy && <PhotoTools key={template.id} template={template} onPhoto={setPhoto} onApply={suggestions => {
          setTemplate(current => ({ ...current, fields: { ...current.fields, ...suggestions } }));
        }} />}
        <ChequePreview template={template} bank={parent} cheque={sampleCheque} photo={photo} editor={editor} workspace={workspace} />
        <div className="preview-footer"><span><Grip size={17} /> Drag fields to align</span><span>Revision {template.revision}</span></div>
      </div>
      <aside className="panel editor-controls">
        <h2>Template settings</h2>
        <label>Bank layout<div className="input-icon select-wrap"><Landmark size={16} /><select value={template.id} onChange={event => {
          if (confirmSwitch()) choose(data.templates.find(item => item.id === event.target.value));
        }}>{data.banks.map(bank => <optgroup key={bank.id} label={bank.name}>{data.templates.filter(item => item.bankId === bank.id).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup>)}</select><ChevronDown size={14} /></div></label>
        <label>Template name<input maxLength={80} value={template.name} onChange={event => setTemplate(current => ({ ...current, name: event.target.value }))} /></label>
        <div className="form-grid">
          <Numeric label="Width (mm)" value={template.width} change={value => dimension('width', value)} />
          <Numeric label="Height (mm)" value={template.height} change={value => dimension('height', value)} />
        </div>
        <div className="field-settings">
          <h2>Field settings</h2>
          <label>Field<select value={fieldKey} onChange={event => setFieldKey(event.target.value)}>{Object.keys(template.fields).map(key => <option key={key} value={key}>{fields[key]}</option>)}</select></label>
          <div className="form-grid">
            <Numeric label="Left (mm)" value={field.x} change={value => setField(fieldKey, { x: value === '' ? 0 : Number(value) })} />
            <Numeric label="Top (mm)" value={field.y} change={value => setField(fieldKey, { y: value === '' ? 0 : Number(value) })} />
            <Numeric label="Field width (mm)" value={field.width} change={value => setField(fieldKey, { width: Number(value) })} />
            <Numeric label="Font size (pt)" value={field.fontSize} change={value => setField(fieldKey, { fontSize: Number(value) })} />
            <Numeric label={fieldKey === 'date' ? 'Digit spacing (mm)' : 'Letter spacing (mm)'} value={field.spacing} change={value => setField(fieldKey, { spacing: Number(value) })} />
          </div>
        </div>
      </aside>
    </div>
    {mode && <CreateTemplate mode={mode} source={original} banks={data.banks} onClose={() => setMode(null)} onCreate={async input => {
      choose(await create(input));
      setMode(null);
      setMessage({ text: 'Template created.', error: false });
    }} />}
  </>;
}

function Numeric({ label, value, change }) {
  return <label>{label}<input type="number" step="0.1" value={value} onChange={event => change(event.target.value)} /></label>;
}

function CreateTemplate({ mode, source, banks, onClose, onCreate }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const copy = mode === 'duplicate';

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try { await onCreate({ name: form.get('name'), bankId: form.get('bankId'), sourceId: copy ? source.id : undefined }); }
    catch (failure) { setError(failure.message); setBusy(false); }
  }

  return <Modal title={copy ? 'Duplicate cheque template' : 'New cheque template'} onClose={onClose}>
    <form onSubmit={submit}>
      <div className="modal-body form-grid">
        <label className="full">Template name<input name="name" required maxLength={80} defaultValue={copy ? `${source.name.slice(0, 73)} copy` : ''} /></label>
        <label className="full">Bank account<select name="bankId" defaultValue={source.bankId}>
          {banks.map(bank => <option key={bank.id} value={bank.id}>{bank.name} · {bank.account}</option>)}
        </select></label>
        {error && <p role="alert" className="error full">{error}</p>}
      </div>
      <div className="modal-footer"><button type="button" className="button" onClick={onClose}>Cancel</button><button className="button primary" disabled={busy}>{copy ? 'Duplicate template' : 'Create template'}</button></div>
    </form>
  </Modal>;
}
