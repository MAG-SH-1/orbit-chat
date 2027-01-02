// Compact QR Code encoder (Byte mode, Error Correction Level L, Versions 1-10) -> SVG string.
// Capacity up to 271 UTF-8 bytes, covering Orbit Chat invite links.
const GF_EXP = new Uint8Array(512), GF_LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  GF_EXP[i] = x; GF_LOG[x] = i;
  x = (x << 1) ^ (x & 128 ? 0x11d : 0);
}
for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
const gfMul = (a, b) => (a && b) ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0;

function rsGen(deg) {
  let g = [1];
  for (let i = 0; i < deg; i++) {
    const next = new Array(g.length + 1).fill(0);
    for (let j = 0; j < g.length; j++) {
      next[j] ^= g[j];
      next[j + 1] ^= gfMul(g[j], GF_EXP[i]);
    }
    g = next;
  }
  return g;
}
function rsRemainder(data, ecLen) {
  const gen = rsGen(ecLen);
  const rem = new Uint8Array(ecLen);
  for (const b of data) {
    const factor = b ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    for (let j = 0; j < ecLen; j++) rem[j] ^= gfMul(gen[j + 1], factor);
  }
  return rem;
}

// [version, totalDataCodewords, ecPerBlock, blocksG1, dataG1, blocksG2, dataG2, alignCoords]
const VERS = [
  [1, 19, 7, 1, 19, 0, 0, []],
  [2, 34, 10, 1, 34, 0, 0, [6, 18]],
  [3, 55, 15, 1, 55, 0, 0, [6, 22]],
  [4, 80, 20, 1, 80, 0, 0, [6, 26]],
  [5, 108, 26, 1, 108, 0, 0, [6, 30]],
  [6, 136, 18, 2, 68, 0, 0, [6, 34]],
  [7, 156, 20, 2, 78, 0, 0, [6, 22, 38]],
  [8, 194, 24, 2, 97, 0, 0, [6, 24, 42]],
  [9, 232, 30, 2, 116, 0, 0, [6, 26, 46]],
  [10, 274, 18, 2, 68, 2, 69, [6, 28, 50]],
];
const VER_BITS = { 7: 0x07C94, 8: 0x085BC, 9: 0x09A99, 10: 0x0A4D3 };

export function qrSvg(text, sizePx = 180) {
  const bytes = new TextEncoder().encode(text);
  const spec = VERS.find(v => bytes.length <= v[1] - (v[0] < 10 ? 2 : 3));
  if (!spec) return '';
  const [ver, totalData, ecLen, b1, d1, b2, d2, align] = spec;

  const bits = [];
  const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); };
  push(4, 4); // Byte mode
  push(bytes.length, ver < 10 ? 8 : 16);
  for (const b of bytes) push(b, 8);
  const capBits = totalData * 8;
  for (let i = 0; i < 4 && bits.length < capBits; i++) bits.push(0);
  while (bits.length % 8) bits.push(0);
  const data = new Uint8Array(totalData);
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
    data[i >> 3] = v;
  }
  for (let i = bits.length >> 3, p = 0; i < totalData; i++, p ^= 1) data[i] = p ? 0x11 : 0xEC;

  const blocks = [], ecs = [];
  let off = 0;
  for (let i = 0; i < b1; i++, off += d1) { const blk = data.slice(off, off + d1); blocks.push(blk); ecs.push(rsRemainder(blk, ecLen)); }
  for (let i = 0; i < b2; i++, off += d2) { const blk = data.slice(off, off + d2); blocks.push(blk); ecs.push(rsRemainder(blk, ecLen)); }

  const stream = [];
  const maxD = Math.max(d1, d2);
  for (let i = 0; i < maxD; i++) for (const blk of blocks) if (i < blk.length) stream.push(blk[i]);
  for (let i = 0; i < ecLen; i++) for (const ec of ecs) stream.push(ec[i]);

  const N = ver * 4 + 17;
  const grid = Array.from({ length: N }, () => new Int8Array(N).fill(-1));
  const set = (r, c, v) => { if (r >= 0 && c >= 0 && r < N && c < N) grid[r][c] = v; };
  const finder = (r0, c0) => {
    for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
      const dark = r >= 0 && r <= 6 && c >= 0 && c <= 6 &&
        (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
      set(r0 + r, c0 + c, dark ? 1 : 0);
    }
  };
  finder(0, 0); finder(0, N - 7); finder(N - 7, 0);
  for (let i = 8; i < N - 8; i++) { set(6, i, (i & 1) ^ 1); set(i, 6, (i & 1) ^ 1); }
  for (const r of align) for (const c of align) {
    if (grid[r][c] !== -1) continue;
    for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++)
      set(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1 ? 1 : 0);
  }
  set(N - 8, 8, 1);
  // Reserve format & version bits
  for (let i = 0; i < 9; i++) { if (grid[8][i] === -1) grid[8][i] = 0; if (grid[i][8] === -1) grid[i][8] = 0; }
  for (let i = N - 8; i < N; i++) { if (grid[8][i] === -1) grid[8][i] = 0; if (grid[i][8] === -1) grid[i][8] = 0; }
  if (ver >= 7) {
    const vb = VER_BITS[ver];
    for (let i = 0; i < 18; i++) {
      const bit = (vb >> i) & 1;
      set(Math.floor(i / 3), N - 11 + (i % 3), bit);
      set(N - 11 + (i % 3), Math.floor(i / 3), bit);
    }
  }

  // Place data bits with mask 0 ((r + c) % 2 === 0)
  let bi = 0;
  for (let col = N - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    const up = (((N - 1 - col) >> 1) & 1) === 0;
    for (let i = 0; i < N; i++) {
      const r = up ? N - 1 - i : i;
      for (const c of [col, col - 1]) {
        if (grid[r][c] !== -1) continue;
        const bit = bi < stream.length * 8 ? (stream[bi >> 3] >> (7 - (bi & 7))) & 1 : 0;
        bi++;
        grid[r][c] = bit ^ (((r + c) & 1) === 0 ? 1 : 0);
      }
    }
  }

  // Format bits for ECC-L (01) + mask 0 (000) = 01000 -> BCH+mask = 0x77C4
  const fmt = 0x77C4;
  const f1 = [[8,0],[8,1],[8,2],[8,3],[8,4],[8,5],[8,7],[8,8],[7,8],[5,8],[4,8],[3,8],[2,8],[1,8],[0,8]];
  const f2 = [[N-1,8],[N-2,8],[N-3,8],[N-4,8],[N-5,8],[N-6,8],[N-7,8],[8,N-8],[8,N-7],[8,N-6],[8,N-5],[8,N-4],[8,N-3],[8,N-2],[8,N-1]];
  for (let i = 0; i < 15; i++) {
    const bit = (fmt >> (14 - i)) & 1;
    grid[f1[i][0]][f1[i][1]] = bit;
    grid[f2[i][0]][f2[i][1]] = bit;
  }

  const q = 2;
  let d = '';
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++)
    if (grid[r][c] === 1) d += 'M' + (c + q) + ' ' + (r + q) + 'h1v1h-1z';
  const V = N + q * 2;
  return '<svg class="qr" viewBox="0 0 ' + V + ' ' + V + '" width="' + sizePx + '" height="' + sizePx + '" style="background:var(--qr-bg);border-radius:10px;display:block;margin:8px auto"><path style="fill:var(--qr-fg)" stroke="none" d="' + d + '"/></svg>';
}
