import { delegatedMains } from './chatbind.js';

const E = 946684800;
const cmp = (a, b) => (a[0] - b[0]) || (a[1] - b[1]);
const HASH = /^[0-9A-Fa-f]{64}$/;

export function pollId(hash) {
  let s = '';
  for (let i = 0; i < hash.length; i += 2) s += String.fromCharCode(parseInt(hash.slice(i, i + 2), 16));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const parsed = new Map();
export function parsePollMessage(m) {
  if (!m?.isGroup || m.unavailable || typeof m.text !== 'string' || !m.text.startsWith('{')) return null;
  if (parsed.has(m.text)) return parsed.get(m.text);
  let result = null;
  try {
    const o = JSON.parse(m.text);
    if (o && ['poll', 'vote', 'pclose'].includes(o._oc)) {
      result = { ...o, invalid: false };
      if (o._oc === 'poll') {
        result.invalid = typeof o.q !== 'string' || !o.q.trim() || o.q.length > 200 ||
          !Array.isArray(o.o) || o.o.length < 2 || o.o.length > 10 ||
          !o.o.every(x => typeof x === 'string' && x.trim() && x.length <= 100) ||
          new Set(o.o.map(x => x.trim().toLowerCase())).size !== o.o.length ||
          !Number.isSafeInteger(o.d) || o.d <= 0 || (o.m !== 0 && o.m !== 1);
      } else if (typeof o.p !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(o.p)) result.invalid = true;
      else if (o._oc === 'vote' && (!Array.isArray(o.c) || !o.c.length || o.c.length > 10 ||
        !o.c.every(x => Number.isInteger(x) && x >= 0 && x < 10) || new Set(o.c).size !== o.c.length)) result.invalid = true;
    }
  } catch {}
  if (parsed.size > 5000) parsed.clear();
  parsed.set(m.text, result);
  return result;
}

export function isPollControl(m) {
  const p = parsePollMessage(m);
  return !!p && (p._oc !== 'poll' || p.invalid);
}

export function pollEligible(grp, state, user) {
  if (!grp || !state || !user || state.banned.includes(user)) return false;
  const ids = [user, ...delegatedMains(user)];
  if (ids.some(u => state.banned.includes(u))) return false;
  return !!grp.isPublic || ids.some(u => state.admins.includes(u) || state.mods.includes(u) || state.members.includes(u));
}

export function currentPollState(grp) {
  return { admins: grp?.admins || [], mods: grp?.mods || [], members: grp?.members || [], banned: grp?.banned || [] };
}

function stateAt(grp, at) {
  const h = grp.pollHistory || [];
  if (!h.length) return currentPollState(grp);
  let lo = 0, hi = h.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cmp(h[mid].at, at) <= 0) { found = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  // A later invitee may not be able to read the earliest private group states.
  return found >= 0 ? h[found] : h[0];
}

const role = (s, u, at = null) => {
  if (!s) return '';
  const ids = [u, ...delegatedMains(u, at)];
  if (ids.some(x => s.banned.includes(x))) return '';
  return ids.some(x => s.admins.includes(x)) ? 'admin' : ids.some(x => s.mods.includes(x)) ? 'moderator' : '';
};

export function validChoices(poll, c) {
  return Array.isArray(c) && c.length > 0 && (poll.m ? c.length <= poll.o.length : c.length === 1) &&
    new Set(c).size === c.length && c.every(i => Number.isInteger(i) && i >= 0 && i < poll.o.length);
}

export function computePolls(grp, messages, now = Math.floor(Date.now() / 1000)) {
  const polls = new Map();
  if (!grp) return polls;
  const byId = new Map();
  const seen = new Set();
  const list = messages.filter(m => m.isGroup && m.peerAddr === grp.addr && m.txHash && HASH.test(m.txHash) && parsePollMessage(m));
  list.sort((a, b) => cmp([a.ledger || 0, a.index || 0], [b.ledger || 0, b.index || 0]));
  for (const m of list) {
    if (seen.has(m.txHash)) continue;
    seen.add(m.txHash);
    const p = parsePollMessage(m);
    if (p.invalid || !m.date) continue;
    const at = [m.ledger || 0, m.index || 0];
    const time = m.date + E;
    const s = stateAt(grp, at);
    if (s.closed) continue;
    if (p._oc === 'poll') {
      if (!['admin', 'moderator'].includes(role(s, m.from, at)) || time >= p.d) continue;
      const poll = { hash: m.txHash, id: pollId(m.txHash), q: p.q, o: p.o, d: p.d, m: p.m, from: m.from,
        votes: new Map(), closedEarly: false, endAt: null };
      polls.set(m.txHash, poll);
      byId.set(poll.id, poll);
      continue;
    }
    const poll = byId.get(p.p);
    if (!poll || poll.closedEarly || time >= poll.d) continue;
    if (p._oc === 'pclose') {
      if (role(s, m.from, at) === 'admin') {
        poll.closedEarly = true;
        poll.endAt = at;
        poll.closedBy = m.from;
      }
    } else if (p._oc === 'vote' && validChoices(poll, p.c) && pollEligible(grp, s, m.from)) {
      poll.votes.set(m.from, [...p.c].sort((a, b) => a - b));
    }
  }
  for (const poll of polls.values()) {
    let finalState = currentPollState(grp);
    const h = grp.pollHistory || [];
    if (poll.closedEarly) finalState = stateAt(grp, poll.endAt);
    else if (now >= poll.d && h.length) {
      finalState = h[0];
      for (const s of h) {
        if (s.time >= poll.d) break;
        finalState = s;
      }
    }
    poll.closed = poll.closedEarly || now >= poll.d || !!grp.closed;
    for (const user of poll.votes.keys()) {
      if (!pollEligible(grp, finalState, user)) poll.votes.delete(user);
    }
    poll.voters = [...poll.votes].map(([user, choices]) => ({ user, choices }));
    poll.total = poll.voters.length;
    poll.results = poll.o.map((label, i) => {
      const users = poll.voters.filter(v => v.choices.includes(i)).map(v => v.user);
      return { label, users, count: users.length, percent: poll.total ? Math.round(users.length * 100 / poll.total) : 0 };
    });
  }
  return polls;
}

const pinParsed = new Map();
export function parsePinMessage(m) {
  if (!m?.isGroup || m.unavailable || typeof m.text !== 'string' || !m.text.startsWith('{')) return null;
  if (pinParsed.has(m.text)) return pinParsed.get(m.text);
  let result = null;
  try {
    const o = JSON.parse(m.text);
    if (o && (o._oc === 'pin' || o._oc === 'unpin')) {
      result = { _oc: o._oc, h: typeof o.h === 'string' ? o.h.toUpperCase() : '', invalid: typeof o.h !== 'string' || !HASH.test(o.h) };
    }
  } catch {}
  if (pinParsed.size > 5000) pinParsed.clear();
  pinParsed.set(m.text, result);
  return result;
}

export function computePins(grp, messages) {
  if (!grp) return [];
  const all = new Map();
  const controls = [];
  for (const m of messages || []) {
    if (!m.isGroup || m.peerAddr !== grp.addr || !m.txHash) continue;
    all.set(m.txHash.toUpperCase(), m);
    if (parsePinMessage(m)) controls.push(m);
  }
  controls.sort((a, b) => cmp([a.ledger || 0, a.index || 0], [b.ledger || 0, b.index || 0]));
  const pins = new Map();
  const seen = new Set();
  for (const m of controls) {
    if (seen.has(m.txHash)) continue;
    seen.add(m.txHash);
    const p = parsePinMessage(m);
    if (p.invalid || !m.ledger) continue;
    const at = [m.ledger || 0, m.index || 0];
    const target = all.get(p.h);
    if (!target || cmp([target.ledger || 0, target.index || 0], at) >= 0) continue;
    const s = stateAt(grp, at);
    if (s.closed || !['admin', 'moderator'].includes(role(s, m.from, at))) continue;
    if (p._oc === 'pin') {
      if (target.unavailable || target.payment || parsePinMessage(target) || isPollControl(target)) continue;
      if (!pins.has(p.h)) pins.set(p.h, target);
    } else pins.delete(p.h);
  }
  return [...pins.values()].reverse();
}
