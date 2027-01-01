// Minimal zero-dependency QR Code SVG generator (ISO/IEC 18004, Byte mode, ECC Level L, Versions 1–6).
// Produces crisp scannable inline SVGs for storefronts, digital receipts, and offer posters.

const VERSION_SPECS = [
  null,
  { size: 21, total: 26, data: 19, ec: 7, align: [] },
  { size: 25, total: 44, data: 34, ec: 10, align: [6, 18] },
  { size: 29, total: 70, data: 55, ec: 15, align: [6, 22] },
  { size: 33, total: 100, data: 80, ec: 20, align: [6, 26] },
  { size: 37, total: 134, data: 108, ec: 26, align: [6, 30] },
  { size: 41, total: 172, data: 136, ec: 18, align: [6, 34], blocks: 2 },
];

// GF(256) log/exp tables with primitive polynomial 0x11D
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
}

function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsCompute(data, ecLen) {
  const gen = rsGenerator(ecLen);
  const res = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) res[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return res;
}

function pickVersion(byteLen) {
  for (let v = 1; v < VERSION_SPECS.length; v++) {
    const spec = VERSION_SPECS[v];
    if (!spec) continue;
    const cap = spec.data - 2; // 4-bit mode + 8-bit length + 4-bit terminator
    if (byteLen <= cap) return v;
  }
  return -1;
}

function encodeData(bytes, spec) {
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  const maxBits = spec.data * 8;
  const term = Math.min(4, maxBits - bits.length);
  pushBits(0, term);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let cw = 0;
    for (let j = 0; j < 8; j++) cw = (cw << 1) | bits[i + j];
    codewords.push(cw);
  }
  const pads = [0xec, 0x11];
  let pi = 0;
  while (codewords.length < spec.data) {
    codewords.push(pads[pi++ % 2]);
  }

  if (spec.blocks === 2) {
    const half = spec.data / 2;
    const b1 = codewords.slice(0, half);
    const b2 = codewords.slice(half);
    const e1 = rsCompute(b1, spec.ec);
    const e2 = rsCompute(b2, spec.ec);
    const out = [];
    for (let i = 0; i < half; i++) { out.push(b1[i], b2[i]); }
    for (let i = 0; i < spec.ec; i++) { out.push(e1[i], e2[i]); }
    return out;
  }
  const ec = rsCompute(codewords, spec.ec);
  return [...codewords, ...ec];
}

function placeFinder(grid, reserved, r0, c0) {
  for (let r = -1; r <= 7; r++) {
    for (let c = -1; c <= 7; c++) {
      const rr = r0 + r;
      const cc = c0 + c;
      if (rr < 0 || rr >= grid.length || cc < 0 || cc >= grid.length) continue;
      const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
      const border = r === 0 || r === 6 || c === 0 || c === 6;
      const center = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      grid[rr][cc] = inOuter && (border || center) ? 1 : 0;
      reserved[rr][cc] = 1;
    }
  }
}

function placeAlignment(grid, reserved, r0, c0) {
  for (let r = -2; r <= 2; r++) {
    for (let c = -2; c <= 2; c++) {
      const rr = r0 + r;
      const cc = c0 + c;
      if (reserved[rr][cc]) continue;
      const dark = Math.abs(r) === 2 || Math.abs(c) === 2 || (r === 0 && c === 0);
      grid[rr][cc] = dark ? 1 : 0;
      reserved[rr][cc] = 1;
    }
  }
}

function formatBits(mask) {
  // ECC Level L (01) + 3-bit mask -> BCH(15, 5) with generator 0x537, XOR 0x5412
  const data = (0b01 << 3) | mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function applyFormat(grid, mask) {
  const n = grid.length;
  const bits = formatBits(mask);
  const bit = (i) => (bits >>> i) & 1;

  for (let i = 0; i < 6; i++) grid[8][i] = bit(14 - i);
  grid[8][7] = bit(8);
  grid[8][8] = bit(7);
  grid[7][8] = bit(6);
  for (let i = 9; i < 15; i++) grid[14 - i][8] = bit(14 - i);

  for (let i = 0; i < 8; i++) grid[n - 1 - i][8] = bit(14 - i);
  for (let i = 0; i < 7; i++) grid[8][n - 7 + i] = bit(6 - i);
  grid[n - 8][8] = 1; // dark module
}

export function buildQrMatrix(text) {
  const raw = new TextEncoder().encode(String(text || '').trim());
  if (!raw.length) return null;
  const ver = pickVersion(raw.length);
  if (ver < 0) return null;
  const spec = VERSION_SPECS[ver];
  if (!spec) return null;
  const n = spec.size;

  const grid = Array.from({ length: n }, () => new Uint8Array(n));
  const reserved = Array.from({ length: n }, () => new Uint8Array(n));

  placeFinder(grid, reserved, 0, 0);
  placeFinder(grid, reserved, 0, n - 7);
  placeFinder(grid, reserved, n - 7, 0);

  if (spec.align.length >= 2) {
    for (const ar of spec.align) {
      for (const ac of spec.align) {
        if ((ar === 6 && ac === 6) || (ar === 6 && ac === n - 7) || (ar === n - 7 && ac === 6)) continue;
        placeAlignment(grid, reserved, ar, ac);
      }
    }
  }

  for (let i = 8; i < n - 8; i++) {
    grid[6][i] = i % 2 === 0 ? 1 : 0;
    grid[i][6] = i % 2 === 0 ? 1 : 0;
    reserved[6][i] = 1;
    reserved[i][6] = 1;
  }

  // Reserve format info & dark module
  for (let i = 0; i <= 8; i++) {
    reserved[8][i] = 1;
    reserved[i][8] = 1;
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][n - 1 - i] = 1;
    reserved[n - 1 - i][8] = 1;
  }
  grid[n - 8][8] = 1;
  reserved[n - 8][8] = 1;

  const codewords = encodeData(raw, spec);
  const stream = [];
  for (const cw of codewords) {
    for (let i = 7; i >= 0; i--) stream.push((cw >>> i) & 1);
  }

  let idx = 0;
  let up = true;
  for (let c = n - 1; c > 0; c -= 2) {
    if (c === 6) c--;
    for (let step = 0; step < n; step++) {
      const r = up ? n - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const cc = c - dc;
        if (reserved[r][cc]) continue;
        const b = idx < stream.length ? stream[idx++] : 0;
        // Mask 0: (r + cc) % 2 === 0
        grid[r][cc] = (r + cc) % 2 === 0 ? b ^ 1 : b;
      }
    }
    up = !up;
  }

  applyFormat(grid, 0);
  return grid;
}

export function qrSvg(text, { size = 180, dark = '#132220', light = '#ffffff', margin = 3 } = {}) {
  const mat = buildQrMatrix(text);
  if (!mat) return null;
  const n = mat.length;
  const view = n + margin * 2;
  let paths = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (mat[r][c]) paths += `M${c + margin},${r + margin}h1v1h-1z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${view} ${view}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="QR Code"><rect width="${view}" height="${view}" fill="${light}"/><path d="${paths}" fill="${dark}"/></svg>`;
}
