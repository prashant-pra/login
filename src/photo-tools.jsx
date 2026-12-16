import React, { useEffect, useId, useRef, useState } from 'react';
import { Crop, ImagePlus, RotateCw, ScanLine, X } from 'lucide-react';
import { PhotoCanvas } from './cheque-preview.jsx';
import { decodePhoto, findLeaf, rectifyPhoto, rotatePhoto } from './photo-canvas.js';
import { fullFrame, validCorners } from './photo-geometry.js';
import { fields } from '../shared/cheque.js';

const cornerNames = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];
const clamp = n => Math.max(0, Math.min(1, n));

export function PhotoTools({ template, onPhoto, onApply }) {
  const [source, setSource] = useState(null);
  const [crop, setCrop] = useState(fullFrame);
  const [adjusting, setAdjusting] = useState(false);
  const [rectified, setRectified] = useState(null);
  const [suggestions, setSuggestions] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const id = useId();
  const input = useRef(null);
  const scan = useRef(null);
  const appliedCrop = useRef(null);
  const importVersion = useRef(0);
  const dimensions = [template.width, template.height];
  const calibrated = dimensions.every(Number.isFinite) && template.width >= 80 && template.width <= 300
    && template.height >= 50 && template.height <= 160;
  const ratio = calibrated ? template.width / template.height : 203.2 / 93.13;
  const width = template.width;
  const height = template.height;

  useEffect(() => () => {
    importVersion.current++;
    scan.current?.abort();
  }, []);

  useEffect(() => {
    scan.current?.abort();
    setSuggestions(null);
    setBusy(false);
    if (!source || adjusting || !validCorners(crop)) return;
    const output = rectifyPhoto(source, crop, ratio);
    appliedCrop.current = crop;
    setRectified(output);
    onPhoto(output);
  }, [source, crop, adjusting, ratio, width, height, onPhoto]);

  function accept(image, orient = false) {
    let detected = findLeaf(image);
    if (orient && detected) {
      const distance = (a, b) => Math.hypot((a[0] - b[0]) * image.width, (a[1] - b[1]) * image.height);
      const [topLeft, topRight, bottomRight, bottomLeft] = detected;
      if (distance(topLeft, topRight) + distance(bottomLeft, bottomRight) <
          distance(topLeft, bottomLeft) + distance(topRight, bottomRight)) {
        image = rotatePhoto(image);
        detected = findLeaf(image);
      }
    }
    setSource(image);
    appliedCrop.current = null;
    setCrop(detected || fullFrame);
    setAdjusting(!detected);
    setRectified(null);
    onPhoto(null);
    setError('');
    setMessage(detected
      ? 'Cheque edges detected. Check the preview or adjust the corners.'
      : 'Check the four corners and drag them to the edge of the cheque.');
  }

  async function select(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const version = ++importVersion.current;
    setReading(true);
    setError('');
    try {
      const image = await decodePhoto(file);
      if (version === importVersion.current) accept(image, true);
    } catch (failure) {
      if (version === importVersion.current) setError(failure instanceof DOMException ? 'This photo could not be opened. Try another image.' : failure.message);
    } finally {
      if (version === importVersion.current) setReading(false);
    }
  }

  function remove() {
    importVersion.current++;
    scan.current?.abort();
    setSource(null);
    setRectified(null);
    setSuggestions(null);
    setMessage('');
    setError('');
    setReading(false);
    onPhoto(null);
  }

  async function suggest() {
    if (!rectified || busy || !calibrated) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      if (scan.current === controller) {
        setMessage('');
        setError('Field detection timed out. You can align the fields manually.');
      }
    }, 45000);
    scan.current = controller;
    setBusy(true);
    setError('');
    setSuggestions(null);
    setMessage('Checking photo for field positions…');
    try {
      const { recognisePhoto, photoSuggestions } = await import('./photo-ocr.js');
      if (controller.signal.aborted) return;
      const words = await recognisePhoto(rectified, progress => {
        if (!controller.signal.aborted && progress !== null) setMessage(`Detecting fields… ${progress}%`);
      }, controller.signal);
      if (controller.signal.aborted) return;
      const detected = photoSuggestions(rectified, words, template);
      setSuggestions(detected);
      setMessage(Object.keys(detected).length ? 'Review the suggested positions before applying them.' : 'No fields could be located reliably. You can still drag the fields over the photo.');
    } catch {
      if (scan.current === controller && !controller.signal.aborted) {
        setError('Field detection could not finish. You can align the fields manually.');
        setMessage('');
      }
    } finally {
      clearTimeout(timeout);
      if (scan.current === controller) setBusy(false);
    }
  }

  const suggestedNames = Object.keys(suggestions ?? {});
  return <section className="photo-tools" aria-label="Cheque photo alignment">
    <input id={id} ref={input} type="file" accept="image/jpeg,image/png,image/webp" onChange={select} hidden />
    <div className="photo-actions">
      <button className="button" type="button" onClick={() => input.current.click()} disabled={reading}><ImagePlus size={16} />{reading ? 'Opening photo…' : source ? 'Replace photo' : 'Add cheque photo'}</button>
      {source && <>
        <button className="button" type="button" onClick={() => { setAdjusting(value => !value); setMessage(''); }} disabled={adjusting}><Crop size={16} /> Adjust corners</button>
        <button className="button" type="button" onClick={() => accept(rotatePhoto(source))}><RotateCw size={16} /> Rotate</button>
        <button className="button" type="button" onClick={remove}><X size={16} /> Remove photo</button>
      </>}
    </div>
    {!source && <p>JPEG, PNG, or WebP. The photo is discarded when you leave this preview.</p>}
    {source && adjusting && <>
      <CornerEditor photo={source} corners={crop} onChange={setCrop} />
      <div className="photo-actions">
        <button className="button primary" type="button" disabled={!validCorners(crop)} onClick={() => {
          setAdjusting(false);
          setMessage('');
        }}>Use these corners</button>
        {rectified && <button className="button" type="button" onClick={() => {
          setCrop(appliedCrop.current ?? crop);
          setAdjusting(false);
        }}>Cancel corner changes</button>}
      </div>
    </>}
    {source && !adjusting && onApply && <>
      <p>Measure the physical leaf and enter its width and height in Template settings before detecting fields.</p>
      <button className="button" type="button" disabled={!calibrated || !rectified || busy} onClick={suggest}><ScanLine size={16} />{busy ? 'Detecting fields…' : 'Confirm size and detect fields'}</button>
    </>}
    {message && <p role="status">{message}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {suggestedNames.length > 0 && <div className="photo-result">
      <p><strong>Suggested</strong> {suggestedNames.map(key => fields[key]).join(', ')}</p>
      {suggestedNames.length < Object.keys(template.fields).length && <p><strong>Check manually</strong> {Object.keys(template.fields).filter(key => !suggestions[key]).map(key => fields[key]).join(', ')}</p>}
      <button className="button primary" type="button" onClick={() => {
        onApply(suggestions);
        setSuggestions(null);
        setMessage('Suggestions applied. Check the placement in the live preview before saving.');
      }}>Apply suggested positions</button>
    </div>}
  </section>;
}

function CornerEditor({ photo, corners, onChange }) {
  const frame = useRef(null);
  function move(index, x, y) {
    onChange(current => current.map((point, i) => i === index ? [clamp(x), clamp(y)] : point));
  }
  return <div className="corner-editor" ref={frame}>
    <PhotoCanvas photo={photo} className="corner-photo" label="Original photo with crop controls" />
    <svg className="crop-outline" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <polygon points={corners.map(([x, y]) => `${x * 100},${y * 100}`).join(' ')} />
    </svg>
    {corners.map(([x, y], index) => <button
      key={cornerNames[index]}
      type="button"
      className="corner-point"
      aria-label={`${cornerNames[index]} corner. Use arrow keys to adjust.`}
      style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
      onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const rect = frame.current.getBoundingClientRect();
        move(index, (event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
      }}
      onKeyDown={event => {
        const deltas = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
        const delta = deltas[event.key];
        if (!delta) return;
        event.preventDefault();
        const step = event.shiftKey ? 0.02 : 0.004;
        move(index, x + delta[0] * step, y + delta[1] * step);
      }}
    >{index + 1}</button>)}
  </div>;
}
