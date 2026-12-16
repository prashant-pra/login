export const fullFrame = [[0, 0], [1, 0], [1, 1], [0, 1]];

function cross(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

export function validCorners(corners) {
  return corners.length === 4
    && corners.every(([x, y], index) => (
      Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x <= 1 && y <= 1
      && cross(corners[index], corners[(index + 1) % 4], corners[(index + 2) % 4]) > 0.005
    ));
}

export function perspective([topLeft, topRight, bottomRight, bottomLeft]) {
  const [x0, y0] = topLeft;
  const [x1, y1] = topRight;
  const [x2, y2] = bottomRight;
  const [x3, y3] = bottomLeft;
  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const dx3 = x0 - x1 + x2 - x3;
  const dy3 = y0 - y1 + y2 - y3;
  const determinant = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / determinant;
  const h = (dx1 * dy3 - dx3 * dy1) / determinant;
  const a = x1 - x0 + g * x1;
  const b = x3 - x0 + h * x3;
  const d = y1 - y0 + g * y1;
  const e = y3 - y0 + h * y3;
  return (u, v) => {
    const scale = 1 + g * u + h * v;
    return [(a * u + b * v + x0) / scale, (d * u + e * v + y0) / scale];
  };
}

function luminance(data, index) {
  return Math.round((data[index] * 77 + data[index + 1] * 150 + data[index + 2] * 29) / 256);
}

export function detectCorners({ data, width, height }) {
  const pixels = width * height;
  const greys = new Uint8Array(pixels);
  const histogram = new Uint32Array(256);
  for (let i = 0; i < pixels; i++) histogram[greys[i] = luminance(data, i * 4)]++;
  const samples = [0.15, 0.85].map(part => {
    let total = 0;
    return histogram.findIndex(count => (total += count) >= pixels * part);
  });
  if (samples[1] - samples[0] < 30) return null;
  const threshold = (samples[1] + samples[0]) / 2;
  const queue = new Int32Array(pixels);
  const seen = new Uint8Array(pixels);
  let best = null;
  let bestSize = pixels * 0.12;

  for (let start = 0; start < pixels; start++) {
    if (seen[start] || greys[start] < threshold) continue;
    let size = 1;
    queue[0] = start;
    seen[start] = 1;
    const extremes = [Infinity, -Infinity, -Infinity, Infinity];
    const corners = [...fullFrame];
    const push = n => {
      if (!seen[n] && greys[n] >= threshold) {
        seen[n] = 1;
        queue[size++] = n;
      }
    };
    for (let head = 0; head < size; head++) {
      const i = queue[head];
      const x = i % width;
      const y = Math.floor(i / width);
      const positions = [x + y, x - y, x + y, x - y];
      positions.forEach((score, corner) => {
        if (corner === 0 || corner === 3 ? score < extremes[corner] : score > extremes[corner]) {
          extremes[corner] = score;
          corners[corner] = [x / (width - 1), y / (height - 1)];
        }
      });
      if (x > 0) push(i - 1);
      if (x < width - 1) push(i + 1);
      if (y > 0) push(i - width);
      if (y < height - 1) push(i + width);
    }
    if (size > bestSize && size < pixels * 0.94 && validCorners(corners)) {
      const hits = corners.filter(([x, y]) => x < 0.015 || y < 0.015 || x > 0.985 || y > 0.985);
      if (hits.length >= 3) continue;
      best = corners;
      bestSize = size;
    }
  }
  return best;
}

export function dateGrid({ data, width, height }) {
  const minRun = width * 0.12;
  const dark = (x, y) => luminance(data, (y * width + x) * 4) < 153;
  const rows = [];
  for (let y = Math.floor(height * 0.025); y < height * 0.39; y++) {
    let start = -1;
    let gap = 0;
    for (let x = Math.floor(width * 0.46); x < width; x++) {
      if (dark(x, y)) {
        if (start < 0) start = x;
        gap = 0;
      } else if (start >= 0 && (++gap > 3 || x === width - 1)) {
        const end = x - gap + 1;
        if (end - start >= minRun && end - start < width * 0.39) rows.push({ y, start, end });
        start = -1;
      }
    }
  }
  for (const top of rows) {
    const span = top.end - top.start;
    const spacing = span / 8;
    const bottom = rows.find(row => row.y - top.y >= spacing * 0.55 && row.y - top.y < spacing * 1.85
      && Math.abs(row.start - top.start) <= 4 && Math.abs(row.end - top.end) <= 4);
    if (!bottom) continue;
    const samples = 7;
    const dividers = Array.from({ length: 9 }, (_, index) => {
      const x = Math.round(top.start + spacing * index);
      let matches = 0;
      for (let i = 1; i <= samples; i++) {
        const y = Math.round(top.y + (bottom.y - top.y) * i / (samples + 1));
        if ([-2, -1, 0, 1, 2].some(offset => dark(x + offset, y))) matches++;
      }
      return matches >= 5;
    });
    if (dividers.filter(Boolean).length >= 8) {
      return { x: top.start, y: top.y, width: span, height: bottom.y - top.y };
    }
  }
  return null;
}
