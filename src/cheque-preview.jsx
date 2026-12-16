import React, { useEffect, useRef, useState } from 'react';
import { Landmark } from 'lucide-react';
import { chequeValues, dateBoxLabels, fields, pointsPerMm } from '../shared/cheque.js';

export function PhotoCanvas({ photo, className, label }) {
  const frame = useRef(null);
  useEffect(() => {
    if (photo && frame.current) frame.current.getContext('2d').drawImage(photo, 0, 0);
  }, [photo]);
  return <canvas ref={frame} className={className} width={photo.width} height={photo.height} role="img" aria-label={label} />;
}

export function ChequePreview({ template, bank, cheque, photo, editor, workspace, sample = true }) {
  const [view, setView] = useState('overlay');
  const photoVisible = photo && view !== 'details';
  const detailsVisible = !photo || view !== 'photo';
  const previewWidth = Math.max(80, Math.min(300, template.width || 0));
  const previewHeight = Math.max(50, Math.min(160, template.height || 0));
  const values = chequeValues(cheque);
  return <>
    {photo && <label className="photo-view">Preview mode<select value={view} onChange={event => setView(event.target.value)}>
      <option value="overlay">Photo + {editor ? 'sample' : 'cheque'} details</option>
      <option value="photo">Photo only</option>
      <option value="details">Details only</option>
    </select></label>}
    <div className="canvas-workspace">
      <div className={`cheque-canvas ${photoVisible ? 'has-photo' : ''}`} ref={workspace} style={{ aspectRatio: `${previewWidth} / ${previewHeight}` }}>
        {photoVisible && <PhotoCanvas photo={photo} className="cheque-photo" label="Aligned cheque photo" />}
        {!photoVisible && <>
          <div className="cheque-preview-bank"><Landmark size={17} />{bank.name}</div>
          {sample && <><div className="cheque-watermark">SAMPLE</div>
            <div className="cheque-preview-note">DEMO ONLY · NOT FOR PAYMENT</div></>}
        </>}
        {detailsVisible && Object.entries(template.fields).map(([key, item]) => {
          const fontSize = `${item.fontSize / pointsPerMm / previewWidth * 100}cqw`;
          const spacing = item.spacing / previewWidth * 100;
          const Tag = editor ? 'button' : 'div';
          const interactive = editor ? {
            type: 'button',
            ...editor.handlers(key),
            'aria-pressed': editor.fieldKey === key,
            'aria-label': `Select ${fields[key]}`,
          } : {};
          return <Tag
            key={key}
            className={`cheque-field ${editor ? 'editable' : 'preview-value'} ${key === 'date' ? 'cheque-date' : ''} ${editor?.fieldKey === key ? 'selected-field' : ''}`}
            style={{ left: `${item.x / previewWidth * 100}%`, top: `${item.y / previewHeight * 100}%`, width: `${item.width / previewWidth * 100}%`, fontSize }}
            {...interactive}
          >
            {key === 'date' ? [...values.date].map((digit, index) => <span key={index} className="date-box" style={{ left: `${spacing * index}cqw`, width: `${spacing}cqw` }}>
              {!photoVisible && <small>{dateBoxLabels[index]}</small>}{digit}
            </span>) : <span style={{ letterSpacing: `${spacing}cqw` }}>{values[key]}</span>}
          </Tag>;
        })}
      </div>
    </div>
  </>;
}
