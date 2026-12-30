import { fileURLToPath as _orbitFileURL } from 'node:url';
const _orbitPath = p => _orbitFileURL(new URL(p, import.meta.url));
import fs from 'node:fs';
import crypto from 'node:crypto';
import { compile } from 'hooks-compiler';

const files = {};
const hdir = _orbitPath('./hookapi');
for (const f of fs.readdirSync(hdir)) files[f] = fs.readFileSync(hdir + '/' + f, 'utf8');
files['orbit_msg.c'] = fs.readFileSync(_orbitPath('./orbit_msg.c'), 'utf8');

const r = await compile({ files, entry: 'orbit_msg.c', opt: '-O2' });
const wasm = r.wasm;
fs.writeFileSync(_orbitPath('./orbit_msg.wasm'), wasm);
const hookHash = crypto.createHash('sha512').update(wasm).digest('hex').slice(0, 64).toUpperCase();
console.log(JSON.stringify({ bytes: wasm.length, hookHash }));
