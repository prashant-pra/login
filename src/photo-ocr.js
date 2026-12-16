import { createWorker, PSM } from 'tesseract.js';
import { pointsPerMm } from '../shared/cheque.js';
import { dateGrid } from './photo-geometry.js';

export async function recognisePhoto(canvas, onProgress, signal) {
  const base = new URL('/ocr/', window.location.origin);
  const terminate = worker => worker.terminate().catch(() => {});
  let worker;
  let cancelled = false;
  const abort = () => {
    cancelled = true;
    if (worker) terminate(worker);
  };
  signal.addEventListener('abort', abort, { once: true });
  try {
    const work = new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      createWorker('eng', 1, {
        workerPath: new URL('worker.min.js', base).href,
        corePath: new URL('tesseract-core-lstm.wasm.js', base).href,
        langPath: new URL('lang', base).href,
        workerBlobURL: false,
        cacheMethod: 'none',
        logger: item => onProgress(item.status === 'recognizing text' ? Math.round(item.progress * 100) : null),
        errorHandler: reject,
      }).then(async instance => {
        if (cancelled || signal.aborted) return terminate(instance);
        worker = instance;
        await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
        const { data } = await worker.recognize(canvas, {}, { blocks: true });
        resolve((data.blocks ?? []).flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines)));
      }).catch(reject);
    });
    return await work;
  } finally {
    cancelled = true;
    signal.removeEventListener('abort', abort);
    if (worker) await terminate(worker);
  }
}

export function photoSuggestions(canvas, lines, template) {
  const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  return suggestFields(pixels, lines, template);
}

export function suggestFields(pixels, lines, template) {
  const { width, height } = pixels;
  const stepX = template.width / width;
  const stepY = template.height / height;
  const round = value => Math.round(value * 100) / 100;
  const suggestions = {};

  function place(key, box, afterLabel = false, endpoint = width * 0.96) {
    const current = template.fields[key];
    if (!current || !box) return;
    const x = round((afterLabel ? box.x1 + width * 0.014 : box.x0) * stepX);
    const y = round(box.y0 * stepY);
    const available = round(endpoint * stepX - x);
    if (available < 10 || y + current.fontSize / pointsPerMm > template.height) return;
    suggestions[key] = { ...current, x, y, width: available };
  }

  const reliable = lines.filter(line => line.confidence >= 45);
  const matchingWord = (cue, region) => reliable.flatMap(line => line.words ?? []).find(word => (
    word.confidence >= 55 && region(word.bbox) && cue.test(word.text.trim())
  ))?.bbox;
  const pay = matchingWord(/^pay[:.]?$/i, box => box.x0 < width * 0.25 && box.y0 > height * 0.12 && box.y0 < height * 0.55);
  const rupees = matchingWord(/^rupees[:.]?$/i, box => box.x0 < width * 0.3 && box.y0 > (pay?.y0 ?? height * 0.17) && box.y0 < height * 0.72);
  const amount = matchingWord(/^(?:₹|rs\.?|inr|amount)[:.]?$/i, box => box.x0 > width * 0.61 && box.y0 > height * 0.29 && box.y0 < height * 0.75);
  place('payee', pay, true, width * 0.85);
  place('words', rupees, true, amount ? amount.x0 - width * 0.02 : width * 0.71);
  place('amount', amount, true);
  place('memo', matchingWord(/^(?:memo|remarks)[:.]?$/i, box => box.x0 < width * 0.35 && box.y0 > height * 0.44), true, width * 0.66);
  place('crossing', reliable.find(line => /(?:a\s*[/\\]?\s*c|account)\s+payee/i.test(line.text) && line.bbox.y0 < height * 0.38)?.bbox, false, width * 0.34);

  const grid = dateGrid(pixels);
  const dateLabel = reliable.find(line => {
    const text = line.text.toUpperCase().replace(/[^DMY]/g, '');
    return text === 'DDMMYYYY' && line.bbox.x0 > width * 0.45 && line.bbox.y0 < height * 0.35;
  })?.bbox;
  const date = grid ?? (dateLabel && {
    x: dateLabel.x0, y: dateLabel.y1 + height * 0.007,
    width: dateLabel.x1 - dateLabel.x0, height: height * 0.05,
  });
  const dateField = template.fields.date;
  if (date && dateField) {
    const fieldWidth = round(date.width * stepX);
    const spacing = Math.floor(date.width * stepX * 100 / 8) / 100;
    const fontSize = Math.min(20, Math.floor(date.height * stepY * pointsPerMm * 0.76), Math.floor(spacing * pointsPerMm / 0.75));
    const x = round(date.x * stepX);
    const y = round(date.y * stepY);
    if (fontSize >= 6 && x + fieldWidth <= template.width && y + fontSize / pointsPerMm <= template.height) {
      suggestions.date = { ...dateField, x, y, width: fieldWidth, spacing, fontSize };
    }
  }
  return suggestions;
}
