// Compact RIPEMD-160, equivalent to the previous implementation.
const tables = "0123456789abcdef74d1a6f3c0952eb83ae49f812706db5c19ba08c4d37fe56240597c2ae138b6fd,5e7092b4d6f81a3c6b370d5aef8c4912f5137e69b8c2a04d86413bf05c2d97aecfa4158762de039b,befc5879bdef6798768db97f7cf9b7dcbd67e9dfe8d65c75bcefef989e56865c9f5b68dc5cdeb856,899bdff5778beec69df7c89b77c76fdb97fb866ecd5edd75f58bee6e69c9c5f885c9c5e68d65fdbb".split(",").map(s => Array.from(s, c => parseInt(c, 36)));
const [r, rr, s, ss] = tables;
const K = [0, 0x5a827999, 0x6ed9eba1, 0x8f1bbcdc, 0xa953fd4e];
const KK = [0x50a28be6, 0x5c4dd124, 0x6d703ef3, 0x7a6d76e9, 0];
const rol = (x, n) => (x << n) | (x >>> (32 - n));
function f(j, x, y, z) {
  switch (j >> 4) {
    case 0: return x ^ y ^ z;
    case 1: return (x & y) | (~x & z);
    case 2: return (x | ~y) ^ z;
    case 3: return (x & z) | (y & ~z);
    default: return x ^ (y | ~z);
  }
}
export function ripemd160(input) {
  const len = Math.ceil((input.length + 9) / 64) * 64;
  const data = new Uint8Array(len);
  data.set(input);
  data[input.length] = 128;
  const v = new DataView(data.buffer);
  v.setUint32(len - 8, (input.length * 8) >>> 0, true);
  v.setUint32(len - 4, Math.floor(input.length / 0x20000000), true);
  const h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  for (let off = 0; off < len; off += 64) {
    const a = h.slice(), b = h.slice();
    const step = (q, j, idx, shift, k) => {
      const t = (rol((q[0] + f(j, q[1], q[2], q[3]) + v.getUint32(off + idx * 4, true) + k) | 0, shift) + q[4]) | 0;
      q[0] = q[4]; q[4] = q[3]; q[3] = rol(q[2], 10); q[2] = q[1]; q[1] = t;
    };
    for (let j = 0; j < 80; j++) {
      step(a, j, r[j], s[j], K[j >> 4]);
      step(b, 79 - j, rr[j], ss[j], KK[j >> 4]);
    }
    let t = (h[1] + a[2] + b[3]) | 0;
    h[1] = (h[2] + a[3] + b[4]) | 0;
    h[2] = (h[3] + a[4] + b[0]) | 0;
    h[3] = (h[4] + a[0] + b[1]) | 0;
    h[4] = (h[0] + a[1] + b[2]) | 0;
    h[0] = t;
  }
  const out = new Uint8Array(20), view = new DataView(out.buffer);
  h.forEach((x, i) => view.setUint32(i * 4, x >>> 0, true));
  return out;
}
