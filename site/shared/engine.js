// Made from src/ by scripts/build.mjs. Don't edit this copy; run "npm run build".
(function () {
'use strict';
var mods = {};
mods["crypto"] = (function () {
// Random ids, hashes, and sealing the Meta access tokens, with WebCrypto, so the same
// code runs in Node and in the browser demo.
const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

const ABC = 'abcdefghijklmnopqrstuvwxyz0123456789';
/** A random id such as acc_k3j9x2m1q8w4. */
function newId(prefix, n = 12) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  return prefix + Array.from(a, (b) => ABC[b % 36]).join('');
}
/** A long random secret, as URL-safe base64. */
function newSecret(n = 32) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  let s = '';
  for (const b of a) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(text) { return hex(await subtle().digest('SHA-256', enc.encode(String(text)))); }

async function hmacHex(secret, text) {
  const key = await subtle().importKey('raw', enc.encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await subtle().sign('HMAC', key, enc.encode(String(text))));
}

const b64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Seals and opens account secrets (mail and Twilio passwords) with AES-256-GCM. */
async function sealer(secret) {
  const raw = await subtle().digest('SHA-256', enc.encode(`callout-tokens:${secret}`));
  const key = await subtle().importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  return {
    async seal(obj) {
      const iv = new Uint8Array(12);
      globalThis.crypto.getRandomValues(iv);
      const ct = await subtle().encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
      return `v1.${b64(iv)}.${b64(new Uint8Array(ct))}`;
    },
    async open(sealed) {
      const [v, iv, ct] = String(sealed ?? '').split('.');
      if (v !== 'v1') throw new Error('This token is in a format Callout doesn\'t know.');
      try {
        const pt = await subtle().decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ct));
        return JSON.parse(new TextDecoder().decode(pt));
      } catch { throw new Error('Callout couldn\'t open a saved token. Was CALLOUT_SECRET changed?'); }
    },
  };
}

return { newId, newSecret, sha256Hex, hmacHex, sealer };
})();
mods["http"] = (function () {
// JSON (or text) over HTTP for Twilio and your calendar: waits and tries again when a platform
// says to slow down, and turns errors into plain words.

class SourceError extends Error {
  constructor(message, { status = 502, code = 'SOURCE', retryable = false } = {}) { super(message); this.status = status; this.code = code; this.retryable = retryable; }
}

async function request(f, url, { method = 'GET', headers = {}, body, label = 'The platform', tries = 3, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), explain = () => '', raw = false } = {}) {
  for (let i = 0; ; i++) {
    let res;
    try { res = await f(url, { method, headers, body }); } catch (e) {
      if (i < tries - 1) { await sleep(1000 * (i + 1)); continue; }
      throw new SourceError(`Couldn't reach ${label}: ${e.message}`, { code: 'NETWORK', retryable: true });
    }
    if ((res.status === 429 || res.status === 503) && i < tries - 1) {
      await sleep(Math.min(Number(res.headers.get('retry-after')) || 2 ** i * 2, 60) * 1000);
      continue;
    }
    const text = await res.text();
    if (raw && res.ok) return text;
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (res.ok) return data;
    const err = Array.isArray(data) ? data[0]?.error : data?.error;
    const msg = (typeof err === 'string' ? err : err?.message) ?? data?.error_description ?? '';
    const own = explain(res.status, data, msg);
    if (own) throw new SourceError(own, { status: res.status === 401 ? 401 : 502, code: res.status === 401 ? 'AUTH' : 'SOURCE' });
    if (res.status === 401) throw new SourceError(`${label} didn't accept the sign-in. Connect it again under Connections.`, { status: 401, code: 'AUTH' });
    throw new SourceError(`${label} said: ${res.status}${msg ? ` ${msg}` : ''}`, { retryable: res.status >= 500 });
  }
}

return { SourceError, request };
})();
mods["store"] = (function () {
// Your business, services, customers, jobs, quotes and messages, kept in one JSON file (or in
// memory, for the demo).

class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const defaultSettings = () => ({
  business: 'Your business', trade: null, phone: '', replyTo: '', currency: 'USD',
  hours: { tz: 'America/New_York', days: [1, 2, 3, 4, 5], from: '08:00', to: '17:00', step: 60, crews: 1, noticeHours: 12, horizonDays: 21 },
  approveBookings: false,
  reminders: { text: true, textAt: '18:00', email: true, emailDays: 2 },
  review: { on: true, url: '', delayHours: 2, everyDays: 180 },
  quote: { validDays: 14, taxName: 'Tax', taxRate: 0, terms: '' },
  mail: { host: '', port: 587, user: '', pass: null, from: '' },
  twilio: { sid: '', token: null, from: '' },
});

class Store {
  constructor({ now = () => Date.now(), persist = null } = {}) {
    this.now = now;
    this.persist = persist;
    const saved = persist?.load() ?? null;
    this.data = { version: 1, settings: defaultSettings(), services: [], customers: [], jobs: [], quotes: [], messages: [], logs: [], quoteNumber: 100, ...(saved ?? {}) };
  }
  save() { this.persist?.save(this.data); }
  iso(ms = this.now()) { return new Date(ms).toISOString(); }
  get settings() { return this.data.settings; }
  find(kind, id, what) { const x = this.data[kind].find((y) => y.id === id); if (!x) throw new InputError(`That ${what} isn't here any more.`, 404); return x; }
  service(id) { return this.find('services', id, 'service'); }
  customer(id) { return this.find('customers', id, 'customer'); }
  job(id) { return this.find('jobs', id, 'job'); }
  quote(id) { return this.find('quotes', id, 'quote'); }
  log(level, text) {
    this.data.logs.unshift({ at: this.iso(), level, text: String(text).slice(0, 500) });
    if (this.data.logs.length > 500) this.data.logs.length = 500;
    this.save();
  }
}

/** Keeps the store in callout.json in a folder. Writes are gathered for a second. */
async function fileStore(dir, opts = {}) {
  const fs = await import('node:fs');
  const path = await import('node:path');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'callout.json');
  let timer = null, latest = null;
  const flush = () => { if (!latest) return; const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(latest), { mode: 0o600 }); fs.renameSync(tmp, file); latest = null; clearTimeout(timer); timer = null; };
  const store = new Store({ ...opts, persist: {
    load: () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
    save: (d) => { latest = d; if (!timer) { timer = setTimeout(flush, 1000); timer.unref?.(); } },
  } });
  store.flush = flush;
  return store;
}

return { InputError, defaultSettings, Store, fileStore };
})();
mods["when"] = (function () {
// Dates and times in a time zone: yours, or the person you're calling.

const fmts = new Map();
function fmt(tz) {
  if (!fmts.has(tz)) fmts.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }));
  return fmts.get(tz);
}
function validZone(tz) { try { fmt(tz); return true; } catch { return false; } }
/** The wall clock in a time zone. */
function local(ms, tz) {
  const p = Object.fromEntries(fmt(tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, hour: +p.hour, minute: +p.minute, weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}
/** The moment a wall-clock date and time happens in a time zone. */
function at(date, time, tz) {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const want = Date.UTC(y, mo - 1, d, h, mi);
  let guess = want;
  for (let i = 0; i < 3; i++) {
    const l = local(guess, tz);
    const [ly, lm, ld] = l.date.split('-').map(Number);
    const [lh, lmi] = l.time.split(':').map(Number);
    guess += want - Date.UTC(ly, lm - 1, ld, lh, lmi);
  }
  return guess;
}
const addDays = (date, n) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** The Monday of the week a date is in. */
function monday(date) { const wd = new Date(`${date}T12:00:00Z`).getUTCDay(); return addDays(date, wd === 0 ? -6 : 1 - wd); }
/** "Tue 8:00 AM" in a time zone. */
function label(ms, tz, { long = false } = {}) {
  const o = long ? { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz } : { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: tz };
  return new Intl.DateTimeFormat('en-US', o).format(new Date(ms)).replace(',', '');
}

return { validZone, local, at, addDays, monday, label };
})();
mods["contacts"] = (function () {
// Cleaning contact details, and reading a CSV of customers.

const cleanEmail = (s) => {
  const v = String(s ?? '').trim().toLowerCase();
  if (!v) return '';
  return /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[a-z]{2,}$/.test(v) && v.length <= 200 ? v : null;
};

/** Phone numbers as +15551234567. A number without a country code gets the default one. */
function cleanPhone(s, country = '1') {
  const raw = String(s ?? '').trim();
  if (!raw) return '';
  const digits = raw.replace(/[^\d]/g, '');
  if (raw.startsWith('+')) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (country === '1' && digits.length === 10) return `+1${digits}`;
  if (country === '1' && digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return digits.length >= 8 && digits.length <= 15 ? `+${country}${digits.replace(/^0/, '')}` : null;
}

const firstName = (name) => String(name ?? '').trim().split(/\s+/)[0] ?? '';

/** Rows from CSV text, as objects keyed by the header row (lower case). Handles quotes. */
function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  const s = String(text ?? '').replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',' || c === ';' || c === '\t') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const data = rows.filter((r) => r.some((x) => x.trim()));
  if (!data.length) return [];
  const head = data[0].map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  return data.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}

/** Pulls the usual columns out of a CSV row, whatever the export called them. */
function fromRow(r) {
  const pick = (...keys) => { for (const k of keys) if (r[k]) return r[k]; return ''; };
  const name = pick('name', 'full_name', 'contact', 'contact_name') || [pick('first_name', 'firstname', 'first'), pick('last_name', 'lastname', 'last')].filter(Boolean).join(' ');
  return { name, email: pick('email', 'email_address', 'e_mail'), phone: pick('phone', 'phone_number', 'mobile', 'cell'), company: pick('company', 'business', 'organization', 'organisation'), notes: pick('notes', 'note', 'message') };
}

return { cleanEmail, cleanPhone, firstName, parseCsv, fromRow };
})();
mods["trades"] = (function () {
// Ready-made setups for a few trades: the services and prices to start from, and words that fit.
// Prices are starting points to change, in whole currency units.

const TRADES = {
  cleaning: {
    name: 'House cleaning', job: 'clean', crew: 'we',
    services: [
      { name: 'Standard clean', minutes: 120, from: 120, description: 'Kitchen, bathrooms, dusting, floors.' },
      { name: 'Deep clean', minutes: 240, from: 240, description: 'Everything in a standard clean, plus inside cupboards, skirting boards and behind appliances.' },
      { name: 'Move-out clean', minutes: 300, from: 320, description: 'An empty home, ready for the next people.' },
    ],
    extras: ['Oven and fridge add-on', 'Inside windows', 'Laundry and ironing'],
    hours: { days: [1, 2, 3, 4, 5, 6], from: '08:00', to: '17:00', step: 60 },
  },
  plumbing: {
    name: 'Plumbing', job: 'visit', crew: 'our plumber',
    services: [
      { name: 'Call-out and diagnosis', minutes: 60, from: 95, description: 'We find the problem and quote the fix.' },
      { name: 'Drain unblocking', minutes: 90, from: 150, description: 'Sinks, showers, toilets and outside drains.' },
      { name: 'Water heater service', minutes: 120, from: 180, description: 'A yearly check and flush.' },
    ],
    extras: ['Parts', 'Extra hour of labour', 'Disposal of old fittings'],
    hours: { days: [1, 2, 3, 4, 5], from: '08:00', to: '18:00', step: 30 },
  },
  lawn: {
    name: 'Lawn care', job: 'visit', crew: 'our crew',
    services: [
      { name: 'Lawn mowing', minutes: 60, from: 45, description: 'Mow, edge and clear the clippings.' },
      { name: 'Hedge trimming', minutes: 120, from: 120, description: 'Shape and tidy, with the cuttings taken away.' },
      { name: 'Spring clean-up', minutes: 180, from: 220, description: 'Leaves, beds and a first mow.' },
    ],
    extras: ['Green waste removal', 'Fertiliser', 'Extra hour'],
    hours: { days: [1, 2, 3, 4, 5, 6], from: '08:00', to: '18:00', step: 60 },
  },
  handyman: {
    name: 'Handyman', job: 'job', crew: 'we',
    services: [
      { name: 'Small repairs, first hour', minutes: 60, from: 85, description: 'Doors, shelves, taps, flat-pack and odd jobs.' },
      { name: 'Half day', minutes: 240, from: 300, description: 'A list of jobs, done in one visit.' },
      { name: 'TV and shelf mounting', minutes: 90, from: 120, description: 'Fixed to the wall, cables tidied.' },
    ],
    extras: ['Materials', 'Extra hour', 'Rubbish removal'],
    hours: { days: [1, 2, 3, 4, 5], from: '08:00', to: '17:00', step: 60 },
  },
};

return { TRADES };
})();
mods["core"] = (function () {
// Callout: services, the online booking page, jobs, quotes customers accept online, reminders
// before each job and a review request after it, customers and the messages sent to them.
// Also the dashboard's routes, shared by the server and the in-browser demo.
const { newId, newSecret, sealer } = mods["crypto"];
const { InputError } = mods["store"];
const { local, at, label, validZone, addDays } = mods["when"];
const { cleanEmail, cleanPhone, firstName, parseCsv, fromRow } = mods["contacts"];
const { TRADES } = mods["trades"];

const clean = (s, max = 120) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanBlock = (s, max = 2000) => String(s ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
const HOUR = 3600e3, DAY = 864e5;
/** +12125550148 as (212) 555-0148; other countries as written. */
const nicePhone = (p) => (/^\+1\d{10}$/.test(p ?? '') ? `(${p.slice(2, 5)}) ${p.slice(5, 8)}-${p.slice(8)}` : p ?? '');
const mins = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const hm = (n) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
/** Money is kept in cents. */
const cents = (v) => { const n = Math.round(Number(String(v ?? '').replace(/[^\d.-]/g, '')) * 100); return Number.isFinite(n) ? n : NaN; };
const STATUSES = { requested: 'Asked to book', booked: 'Booked', done: 'Done', canceled: 'Cancelled' };
const QUOTE_STATUSES = { draft: 'Draft', sent: 'Sent', accepted: 'Accepted', declined: 'Declined', expired: 'Expired' };

class Callout {
  constructor({ store, now = () => Date.now(), log = () => {}, publicUrl = '', send = null, demo = false }) {
    Object.assign(this, { store, now, logger: log, publicUrl: publicUrl.replace(/\/$/, ''), sender: send, demo });
  }
  static async create(opts) { const c = new Callout(opts); c.box = await sealer(opts.secret); return c; }
  get settings() { return this.store.settings; }
  get data() { return this.store.data; }
  get tz() { return this.settings.hours.tz; }
  log(level, text) { this.store.log(level, text); this.logger(level, text); }
  async secret(sealed) { return sealed ? (await this.box.open(sealed)).v : null; }
  money(c) { return new Intl.NumberFormat('en-US', { style: 'currency', currency: this.settings.currency, minimumFractionDigits: c % 100 ? 2 : 0 }).format(c / 100); }
  when(ms, long = false) { return label(ms, this.tz, { long }); }

  /* ------------------------------------------------------------ setup and settings */
  /** Starts from a trade's services and hours. Only before you have jobs. */
  useTrade(key) {
    const t = TRADES[key];
    if (!t) throw new InputError('Choose one of the trades.');
    if (this.data.jobs.length) throw new InputError('Change your services instead: you have jobs already.');
    this.settings.trade = key;
    this.settings.hours = { ...this.settings.hours, ...t.hours };
    this.data.services = t.services.map((s) => ({ id: newId('sv_'), ...s, from: s.from * 100, active: true }));
    this.store.save();
  }
  async saveSettings(b) {
    const s = this.settings;
    if ('business' in b) s.business = clean(b.business, 80) || 'Your business';
    if ('phone' in b) { const p = cleanPhone(b.phone); if (p === null) throw new InputError('That phone number doesn\'t look right.'); s.phone = p; }
    if ('replyTo' in b) { const e = cleanEmail(b.replyTo); if (e === null) throw new InputError('That email address doesn\'t look right.'); s.replyTo = e; }
    if ('currency' in b) { if (!/^[A-Z]{3}$/.test(b.currency)) throw new InputError('Write the currency as a three-letter code, like USD.'); s.currency = b.currency; }
    if (b.hours) {
      const h = { ...s.hours, ...b.hours };
      if (!validZone(h.tz)) throw new InputError(`"${h.tz}" isn't a time zone. Use one like America/New_York or Europe/London.`);
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(h.from) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(h.to) || h.from >= h.to) throw new InputError('Choose working hours, with the start before the end.');
      h.days = [...new Set((h.days ?? []).map(Number))].filter((d) => d >= 0 && d <= 6).sort();
      if (!h.days.length) throw new InputError('Choose at least one working day.');
      for (const [k, lo, hi] of [['step', 15, 240], ['crews', 1, 20], ['noticeHours', 0, 168], ['horizonDays', 1, 90]]) { const n = Number(h[k]); if (!(n >= lo && n <= hi)) throw new InputError(`Choose a number from ${lo} to ${hi}.`); h[k] = n; }
      s.hours = h;
    }
    if ('approveBookings' in b) s.approveBookings = Boolean(b.approveBookings);
    if (b.reminders) {
      const r = { ...s.reminders, ...b.reminders };
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(r.textAt)) throw new InputError('Choose when the text reminder goes out.');
      r.emailDays = Math.max(1, Math.min(7, Math.round(Number(r.emailDays) || 2)));
      s.reminders = { text: Boolean(r.text), textAt: r.textAt, email: Boolean(r.email), emailDays: r.emailDays };
    }
    if (b.review) {
      const r = { ...s.review, ...b.review };
      const url = clean(r.url, 500);
      if (url && !/^https:\/\//.test(url)) throw new InputError('Paste your review link, starting with https://.');
      s.review = { on: Boolean(r.on), url, delayHours: Math.max(0, Math.min(72, Number(r.delayHours) || 0)), everyDays: Math.max(30, Math.min(730, Number(r.everyDays) || 180)) };
    }
    if (b.quote) {
      const q = { ...s.quote, ...b.quote };
      const rate = Number(q.taxRate);
      if (!(rate >= 0 && rate <= 30)) throw new InputError('Write the tax rate as a percentage from 0 to 30.');
      s.quote = { validDays: Math.max(1, Math.min(90, Math.round(Number(q.validDays) || 14))), taxName: clean(q.taxName, 30) || 'Tax', taxRate: rate, terms: cleanBlock(q.terms, 1000) };
    }
    if (b.mail) {
      const m = b.mail;
      const from = clean(m.from ?? s.mail.from, 200);
      if (from && !/^[^<>]*<?[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}>?$/i.test(from)) throw new InputError('Write the from address like "Brightwater Cleaning <hello@brightwater.example>".');
      const port = Number(m.port ?? s.mail.port);
      if (![25, 465, 587, 2525].includes(port)) throw new InputError('Use port 465 or 587 (or 25 or 2525 if your provider says so).');
      s.mail = { ...s.mail, host: clean(m.host ?? s.mail.host, 200), port, user: clean(m.user ?? s.mail.user, 200), from };
      if (m.pass) s.mail.pass = await this.box.seal({ v: String(m.pass) });
    }
    if (b.twilio) {
      const t = b.twilio;
      const sid = clean(t.sid ?? s.twilio.sid, 64);
      if (sid && !/^AC[0-9a-f]{32}$/i.test(sid)) throw new InputError('Your Twilio account SID starts with AC and has 34 characters.');
      const from = clean(t.from ?? s.twilio.from, 40);
      if (from && !/^(\+\d{8,15}|MG[0-9a-f]{32})$/i.test(from)) throw new InputError('Write the from number like +14165550100, or paste a messaging service SID (it starts with MG).');
      s.twilio = { ...s.twilio, sid, from };
      if (t.token) s.twilio.token = await this.box.seal({ v: String(t.token).trim() });
    }
    this.store.save();
  }
  mailReady() { const m = this.settings.mail; return this.demo || Boolean(m.host && m.from && m.user && m.pass); }
  textReady() { const t = this.settings.twilio; return this.demo || Boolean(t.sid && t.token && t.from); }
  saveService(id, b) {
    const s = id ? this.store.service(id) : { id: newId('sv_'), active: true };
    if ('name' in b || !id) { s.name = clean(b.name, 80); if (!s.name) throw new InputError('Give the service a name.'); }
    if ('minutes' in b || !id) { const m = Math.round(Number(b.minutes)); if (!(m >= 15 && m <= 720)) throw new InputError('Say how long it takes, from 15 minutes to 12 hours.'); s.minutes = m; }
    if ('from' in b || !id) { const c = b.from === '' || b.from == null ? 0 : cents(b.from); if (!(c >= 0)) throw new InputError('Write the starting price as a number, like 120.'); s.from = c; }
    if ('description' in b) s.description = cleanBlock(b.description, 400);
    if ('active' in b) s.active = Boolean(b.active);
    if (!id) this.data.services.push(s);
    this.store.save();
    return s;
  }

  /* ------------------------------------------------------------ customers */
  saveCustomer(id, b) {
    const c = id ? this.store.customer(id) : { id: newId('cu_'), texts: false, repeatWeeks: 0, createdAt: this.store.iso() };
    if ('name' in b || !id) { c.name = clean(b.name, 80); if (!c.name) throw new InputError('Write their name.'); }
    if ('phone' in b) { const p = cleanPhone(b.phone); if (p === null) throw new InputError('That phone number doesn\'t look right.'); c.phone = p; }
    if ('email' in b) { const e = cleanEmail(b.email); if (e === null) throw new InputError('That email address doesn\'t look right.'); c.email = e; }
    if ('address' in b) c.address = clean(b.address, 200);
    if ('notes' in b) c.notes = cleanBlock(b.notes, 2000);
    if ('texts' in b) c.texts = Boolean(b.texts) && Boolean(c.phone);
    if ('repeatWeeks' in b) { const w = Math.round(Number(b.repeatWeeks) || 0); if (!(w >= 0 && w <= 26)) throw new InputError('Repeat every 1 to 26 weeks, or 0 for no repeat.'); c.repeatWeeks = w; }
    if (!c.phone && !c.email) throw new InputError('Add a phone number or an email address, so you can reach them.');
    if (!id) this.data.customers.push(c);
    this.store.save();
    return c;
  }
  /** Customers from a CSV. Nobody is texted unless the file says they agreed. */
  importCustomers(text) {
    const rows = parseCsv(text);
    if (!rows.length) throw new InputError('The file has no rows under its header.');
    const r = { added: 0, skipped: [] };
    rows.forEach((row, i) => {
      const x = fromRow(row);
      const phone = cleanPhone(x.phone), email = cleanEmail(x.email);
      if (phone && this.data.customers.some((c) => c.phone === phone)) { r.skipped.push(`Row ${i + 2}: ${x.name || phone} is here already.`); return; }
      if (email && this.data.customers.some((c) => c.email === email)) { r.skipped.push(`Row ${i + 2}: ${x.name || email} is here already.`); return; }
      try {
        const agreed = /^(yes|y|true|1)$/i.test(String(row.texts ?? row.sms_consent ?? row.text_ok ?? '').trim());
        this.saveCustomer(null, { name: x.name, phone: phone ?? '', email: email ?? '', address: row.address ?? '', notes: x.notes, texts: agreed });
        r.added++;
      } catch (e) { r.skipped.push(`Row ${i + 2}: ${e.message}`); }
    });
    this.log('ok', `Imported ${r.added} customers${r.skipped.length ? `, skipped ${r.skipped.length}` : ''}.`);
    return r;
  }

  /* ------------------------------------------------------------ times and jobs */
  /** Free start times for a service, from your hours, the jobs you have and how many crews. */
  freeTimes(serviceId, { from = this.now(), days = this.settings.hours.horizonDays, except = null } = {}) {
    const h = this.settings.hours, svc = this.store.service(serviceId);
    const jobs = this.data.jobs.filter((j) => ['booked', 'requested'].includes(j.status) && j.id !== except);
    const earliest = from + h.noticeHours * HOUR, out = [];
    const today = local(from, h.tz).date;
    for (let i = 0; i <= days; i++) {
      const date = addDays(today, i);
      if (!h.days.includes(new Date(`${date}T12:00:00Z`).getUTCDay())) continue;
      for (let m = mins(h.from); m + svc.minutes <= mins(h.to); m += h.step) {
        const start = at(date, hm(m), h.tz), end = start + svc.minutes * 60e3;
        if (start < earliest) continue;
        if (jobs.filter((j) => start < j.at + j.minutes * 60e3 && end > j.at).length >= h.crews) continue;
        out.push(start);
      }
    }
    return out;
  }
  /** Whether a job can start then: a working day, inside your hours, with a crew free. */
  isFree(serviceId, ms, except = null, { notice = true } = {}) {
    const h = this.settings.hours, svc = this.store.service(serviceId), l = local(ms, h.tz);
    if (!h.days.includes(l.weekday) || mins(l.time) < mins(h.from) || mins(l.time) + svc.minutes > mins(h.to)) return false;
    if (notice ? ms < this.now() + h.noticeHours * HOUR : ms < this.now()) return false;
    const end = ms + svc.minutes * 60e3;
    return this.data.jobs.filter((j) => ['booked', 'requested'].includes(j.status) && j.id !== except && ms < j.at + j.minutes * 60e3 && end > j.at).length < h.crews;
  }
  /** A job, from the booking page, a quote or the dashboard. */
  async addJob(b, { source = 'You', check = true } = {}) {
    const c = this.store.customer(b.customer);
    const svc = this.store.service(b.service);
    const t = Number(b.at);
    if (!Number.isFinite(t)) throw new InputError('Choose a time.');
    if (check && !this.isFree(svc.id, t, null, { notice: source === 'Booking page' })) throw new InputError('That time isn\'t free any more. Choose another.', 409);
    const price = Number.isInteger(b.priceCents) ? b.priceCents : b.price === undefined || b.price === '' ? svc.from : cents(b.price);
    if (!(price >= 0)) throw new InputError('Write the price as a number.');
    const j = { id: newId('jb_'), customer: c.id, service: svc.id, at: t, minutes: Math.round(Number(b.minutes) || svc.minutes), price, status: source === 'Booking page' && this.settings.approveBookings ? 'requested' : 'booked', notes: cleanBlock(b.notes, 2000), source, quote: b.quote ?? null, reminded: {}, reviewAt: null, reviewSent: false, reviewLeft: false, createdAt: this.store.iso() };
    this.data.jobs.push(j);
    this.store.save();
    this.log('ok', `${c.name}: ${svc.name}, ${this.when(t)} (${STATUSES[j.status].toLowerCase()}, from ${source.toLowerCase()}).`);
    if (b.confirm !== false) await this.notify(c, 'booking', j);
    return j;
  }
  async confirmJob(id) {
    const j = this.store.job(id);
    if (j.status !== 'requested') throw new InputError('This job isn\'t waiting for your yes.');
    j.status = 'booked';
    this.store.save();
    await this.notify(this.store.customer(j.customer), 'booking', j);
  }
  async moveJob(id, b) {
    const j = this.store.job(id);
    if (!['booked', 'requested'].includes(j.status)) throw new InputError('Only a job that\'s coming up can be moved.');
    const t = Number(b.at);
    if (!this.isFree(j.service, t, j.id, { notice: false }) && !b.force) throw new InputError('That time isn\'t free. Choose another.', 409);
    j.at = t; j.reminded = {};
    this.store.save();
    if (b.tell !== false) await this.notify(this.store.customer(j.customer), 'moved', j);
  }
  async cancelJob(id, { tell = true } = {}) {
    const j = this.store.job(id);
    if (!['booked', 'requested'].includes(j.status)) throw new InputError('Only a job that\'s coming up can be cancelled.');
    j.status = 'canceled';
    this.store.save();
    if (tell) await this.notify(this.store.customer(j.customer), 'canceled', j);
  }
  /** The job is done: the review request is set, and a repeat customer gets their next job. */
  async doneJob(id, b = {}) {
    const j = this.store.job(id);
    if (j.status !== 'booked') throw new InputError('Only a booked job can be marked done.');
    const c = this.store.customer(j.customer);
    j.status = 'done'; j.doneAt = this.store.iso();
    if (b.price !== undefined && b.price !== '') { const p = cents(b.price); if (!(p >= 0)) throw new InputError('Write the price as a number.'); j.price = p; }
    const r = this.settings.review;
    const lastAsked = Math.max(0, ...this.data.jobs.filter((x) => x.customer === c.id && x.reviewSent).map((x) => Date.parse(x.reviewSentAt)));
    if (r.on && r.url && b.review !== false && this.now() - lastAsked > r.everyDays * DAY) j.reviewAt = this.now() + r.delayHours * HOUR;
    this.store.save();
    let next = null;
    if (c.repeatWeeks && !this.data.jobs.some((x) => x.customer === c.id && x.status === 'booked' && x.at > j.at)) {
      let t = j.at + c.repeatWeeks * 7 * DAY;
      // Keep the same time of day in your time zone, across clock changes.
      const l = local(j.at, this.tz);
      t = at(local(t, this.tz).date, l.time, this.tz);
      if (this.isFree(j.service, t, null, { notice: false })) next = await this.addJob({ customer: c.id, service: j.service, at: t, priceCents: j.price, minutes: j.minutes }, { source: 'Repeat', check: false });
      else this.log('warn', `${c.name}'s next ${this.store.service(j.service).name.toLowerCase()} on ${this.when(t)} clashes with another job, so it wasn't booked. Book it by hand.`);
    }
    this.log('ok', `${c.name}: ${this.store.service(j.service).name} done.`);
    return { job: j, next };
  }

  /* ------------------------------------------------------------ quotes */
  saveQuote(id, b) {
    const q = id ? this.store.quote(id) : { id: newId('qt_'), number: ++this.data.quoteNumber, key: newSecret(20), status: 'draft', createdAt: this.store.iso() };
    if (id && !['draft', 'sent'].includes(q.status)) throw new InputError('This quote was answered already. Make a new one.');
    if ('customer' in b || !id) q.customer = this.store.customer(b.customer).id;
    if ('lines' in b || !id) {
      q.lines = (b.lines ?? []).map((l) => ({ text: clean(l.text, 200), amount: cents(l.amount) })).filter((l) => l.text || l.amount);
      if (!q.lines.length) throw new InputError('Add at least one line, with what it\'s for and the price.');
      if (q.lines.some((l) => !l.text || !Number.isFinite(l.amount))) throw new InputError('Each line needs what it\'s for and a price.');
    }
    if ('service' in b) q.service = b.service ? this.store.service(b.service).id : null;
    if ('note' in b) q.note = cleanBlock(b.note, 1000);
    if ('payLink' in b) { const u = clean(b.payLink, 500); if (u && !/^https:\/\//.test(u)) throw new InputError('The payment link must start with https://.'); q.payLink = u; }
    const s = this.settings.quote;
    q.subtotal = q.lines.reduce((a, l) => a + l.amount, 0);
    q.taxRate = s.taxRate; q.taxName = s.taxName;
    q.tax = Math.round((q.subtotal * s.taxRate) / 100);
    q.total = q.subtotal + q.tax;
    if (!id) this.data.quotes.push(q);
    this.store.save();
    return q;
  }
  async sendQuote(id) {
    const q = this.store.quote(id);
    if (!['draft', 'sent'].includes(q.status)) throw new InputError('This quote was answered already.');
    q.status = 'sent'; q.sentAt = this.store.iso(); q.validUntil = this.store.iso(this.now() + this.settings.quote.validDays * DAY);
    this.store.save();
    const n = await this.notify(this.store.customer(q.customer), 'quote', null, q);
    if (!n) throw new InputError('The quote is ready, but nothing was sent: this customer has no email address, or hasn\'t agreed to texts. Copy the link and send it yourself.', 409);
    return q;
  }
  quoteByKey(key) { const q = this.data.quotes.find((x) => x.key === key && x.status !== 'draft'); if (!key || !q) throw new InputError('This quote link isn\'t working. Ask for a new one.', 404); return q; }
  /** What the customer does on the quote page. */
  async answerQuote(key, b) {
    const q = this.quoteByKey(key);
    if (q.status !== 'sent') throw new InputError(`This quote was ${QUOTE_STATUSES[q.status].toLowerCase()} already.`, 409);
    if (Date.parse(q.validUntil) < this.now()) { q.status = 'expired'; this.store.save(); throw new InputError('This quote has expired. Ask for a new one.', 409); }
    const c = this.store.customer(q.customer);
    const who = clean(b.name, 80);
    if (b.action === 'accept') {
      if (!who) throw new InputError('Write your name to accept.');
      Object.assign(q, { status: 'accepted', answeredAt: this.store.iso(), answeredBy: who });
      this.log('ok', `${c.name} accepted quote #${q.number} for ${this.money(q.total)}.`);
    } else if (b.action === 'decline') {
      Object.assign(q, { status: 'declined', answeredAt: this.store.iso(), answeredBy: who || c.name, reason: cleanBlock(b.reason, 500) });
      this.log('ok', `${c.name} declined quote #${q.number}.`);
    } else throw new InputError('Accept the quote, or decline it.');
    this.store.save();
    return q;
  }
  quoteView(q) { const c = this.store.customer(q.customer); return { ...q, customerName: c.name, business: this.settings.business, phone: nicePhone(this.settings.phone), terms: this.settings.quote.terms, lines: q.lines.map((l) => ({ ...l, money: this.money(l.amount) })), subtotalMoney: this.money(q.subtotal), taxMoney: this.money(q.tax), totalMoney: this.money(q.total), validLabel: q.validUntil ? label(Date.parse(q.validUntil), this.tz, { long: true }).replace(/ \d+:\d+ [AP]M$/, '') : '', url: `${this.publicUrl}/q/${q.key}` }; }

  /* ------------------------------------------------------------ messages */
  words(kind, c, j, q) {
    const s = this.settings, svc = j ? this.store.service(j.service) : null, first = firstName(c.name), phone = nicePhone(s.phone);
    const call = phone ? ` To change it, call ${phone}.` : '';
    switch (kind) {
      case 'booking': return { subject: `${j.status === 'requested' ? 'We got your booking request' : 'You\'re booked'}: ${svc.name}, ${this.when(j.at)}`, text: j.status === 'requested' ? `Hi ${first}, thanks for asking to book ${svc.name.toLowerCase()} on ${this.when(j.at, true)} with ${s.business}. We'll confirm it shortly.${call}` : `Hi ${first}, you're booked with ${s.business}: ${svc.name.toLowerCase()} on ${this.when(j.at, true)}.${call}` };
      case 'moved': return { subject: `Moved: ${svc.name}, ${this.when(j.at)}`, text: `Hi ${first}, your ${svc.name.toLowerCase()} with ${s.business} is now on ${this.when(j.at, true)}.${call}` };
      case 'canceled': return { subject: `Cancelled: ${svc.name}, ${this.when(j.at)}`, text: `Hi ${first}, your ${svc.name.toLowerCase()} with ${s.business} on ${this.when(j.at, true)} is cancelled.${phone ? ` Questions? Call ${phone}.` : ''}` };
      case 'reminder': return { subject: `Reminder: ${svc.name}, ${this.when(j.at)}`, text: `Hi ${first}, a reminder from ${s.business}: your ${svc.name.toLowerCase()} is ${local(j.at, this.tz).date === local(this.now() + DAY, this.tz).date ? 'tomorrow, ' : 'on '}${this.when(j.at, true)}.${call}` };
      case 'review': return { subject: `Thanks from ${s.business}`, text: `Hi ${first}, thanks for choosing ${s.business}! If you have a minute, would you leave us a quick review? ${s.review.url}` };
      case 'quote': return { subject: `Your quote from ${s.business}: ${this.money(q.total)}`, text: `Hi ${first}, here's your quote from ${s.business} for ${this.money(q.total)}. You can accept it online: ${this.publicUrl}/q/${q.key}` };
      default: throw new Error(`No words for ${kind}`);
    }
  }
  /** Sends a message by email and, where they agreed, by text. Returns how many went. */
  async notify(c, kind, j, q, { email = true, text = true } = {}) {
    const w = this.words(kind, c, j, q);
    let n = 0;
    const record = (channel, status, error) => {
      this.data.messages.unshift({ id: newId('ms_'), at: this.store.iso(), customer: c.id, job: j?.id ?? null, quote: q?.id ?? null, kind, channel, to: channel === 'email' ? c.email : c.phone, subject: channel === 'email' ? w.subject : '', body: w.text, status, error: error ?? null });
      if (this.data.messages.length > 5000) this.data.messages.length = 5000;
    };
    if (email && c.email && this.mailReady()) {
      try {
        if (!this.demo) { const m = this.settings.mail; await this.sender.email({ host: m.host, port: m.port, user: m.user, pass: await this.secret(m.pass) }, { from: m.from, to: c.email, replyTo: this.settings.replyTo, subject: w.subject, text: w.text, id: newId('m_') }); }
        record('email', 'sent'); n++;
      } catch (e) { record('email', 'failed', e.message); this.log('warn', `Couldn't email ${c.name}: ${e.message}`); }
    }
    if (text && c.phone && c.texts && this.textReady()) {
      try {
        if (!this.demo) { const t = this.settings.twilio; await this.sender.text({ sid: t.sid, token: await this.secret(t.token), from: t.from }, { to: c.phone, body: w.text }); }
        record('text', 'sent'); n++;
      } catch (e) { record('text', 'failed', e.message); this.log('warn', `Couldn't text ${c.name}: ${e.message}`); }
    }
    this.store.save();
    return n;
  }
  /** A text came in: STOP ends texts, START brings them back. Anything else is shown to you. */
  incomingText(from, body) {
    const p = cleanPhone(from);
    const c = this.data.customers.find((x) => x.phone === p);
    const word = String(body ?? '').trim().toUpperCase();
    if (!c) { this.log('warn', `A text came from ${p || 'an unknown number'} that isn't a customer: "${clean(body, 160)}"`); return; }
    if (/^(STOP|STOPALL|UNSUBSCRIBE|CANCEL|END|QUIT|OPTOUT|REVOKE)$/.test(word)) { c.texts = false; this.log('ok', `${c.name} replied ${word}, so Callout won't text them.`); }
    else if (/^(START|UNSTOP)$/.test(word)) { c.texts = true; this.log('ok', `${c.name} replied START, so texts are back on.`); }
    this.data.messages.unshift({ id: newId('ms_'), at: this.store.iso(), customer: c.id, kind: 'reply', channel: 'text', to: 'you', body: cleanBlock(body, 1000), status: 'received', dir: 'in' });
    this.store.save();
  }

  /** Every minute: reminders before jobs, review requests after them, expired quotes. */
  async tick() {
    const r = { reminders: 0, reviews: 0 };
    const s = this.settings, t = this.now();
    for (const j of this.data.jobs.filter((x) => x.status === 'booked' && x.at > t)) {
      const c = this.store.customer(j.customer);
      if (s.reminders.email && !j.reminded.email && j.at - t <= s.reminders.emailDays * DAY && j.at - t > 3 * HOUR) {
        j.reminded.email = this.store.iso(); r.reminders += await this.notify(c, 'reminder', j, null, { text: false });
      }
      // The text goes the day before, at your time. A job booked after that time gets no text reminder.
      const dayBefore = at(addDays(local(j.at, this.tz).date, -1), s.reminders.textAt, this.tz);
      if (s.reminders.text && !j.reminded.text && t >= dayBefore && j.at - t > 2 * HOUR && Date.parse(j.createdAt) < dayBefore) {
        j.reminded.text = this.store.iso(); r.reminders += await this.notify(c, 'reminder', j, null, { email: false });
      }
    }
    for (const j of this.data.jobs.filter((x) => x.status === 'done' && x.reviewAt && !x.reviewSent && x.reviewAt <= t)) {
      const hourLocal = local(t, this.tz).hour;
      if (hourLocal < 9 || hourLocal >= 20) continue;
      j.reviewSent = true; j.reviewSentAt = this.store.iso();
      r.reviews += await this.notify(this.store.customer(j.customer), 'review', j);
    }
    for (const q of this.data.quotes.filter((x) => x.status === 'sent' && Date.parse(x.validUntil) < t)) q.status = 'expired';
    this.store.save();
    return r;
  }

  /* ------------------------------------------------------------ views */
  jobView(j) { const c = this.data.customers.find((x) => x.id === j.customer), svc = this.data.services.find((x) => x.id === j.service); return { ...j, customerName: c?.name ?? '', address: c?.address ?? '', serviceName: svc?.name ?? '', when: this.when(j.at), whenLong: this.when(j.at, true), date: local(j.at, this.tz).date, time: local(j.at, this.tz).time, priceMoney: this.money(j.price), end: j.at + j.minutes * 60e3 }; }
  state() {
    const s = this.settings, t = this.now();
    const today = local(t, this.tz).date;
    const weekAgo = t - 7 * DAY;
    return {
      demo: this.demo, now: t, today, statuses: STATUSES, quoteStatuses: QUOTE_STATUSES, trades: Object.fromEntries(Object.entries(TRADES).map(([k, v]) => [k, v.name])), extras: s.trade ? TRADES[s.trade].extras : [],
      settings: { ...s, mail: { host: s.mail.host, port: s.mail.port, user: s.mail.user, from: s.mail.from, passSet: Boolean(s.mail.pass) }, twilio: { sid: s.twilio.sid, from: s.twilio.from, tokenSet: Boolean(s.twilio.token) } },
      mailReady: this.mailReady(), textReady: this.textReady(), publicUrl: this.publicUrl, bookingUrl: `${this.publicUrl}/book`,
      services: this.data.services.map((x) => ({ ...x, fromMoney: this.money(x.from) })),
      customers: this.data.customers.map((c) => { const js = this.data.jobs.filter((j) => j.customer === c.id); const next = js.filter((j) => j.status === 'booked' && j.at > t).sort((a, b) => a.at - b.at)[0]; const last = js.filter((j) => j.status === 'done').sort((a, b) => b.at - a.at)[0]; return { ...c, next: next ? this.when(next.at) : null, last: last ? local(last.at, this.tz).date : null, jobs: js.length, openQuote: this.data.quotes.some((q) => q.customer === c.id && q.status === 'sent') }; }),
      jobs: this.data.jobs.filter((j) => j.at > t - 45 * DAY || j.status !== 'done').sort((a, b) => a.at - b.at).map((j) => this.jobView(j)),
      quotes: this.data.quotes.slice().reverse().map((q) => this.quoteView(q)),
      messages: this.data.messages.slice(0, 300).map((m) => ({ ...m, customerName: this.data.customers.find((c) => c.id === m.customer)?.name ?? '' })),
      week: { booked: this.data.jobs.filter((j) => j.status === 'booked' && local(j.at, this.tz).date >= today && j.at < t + 7 * DAY).length, done: this.data.jobs.filter((j) => j.status === 'done' && Date.parse(j.doneAt) >= weekAgo).length, quotesOpen: this.data.quotes.filter((q) => q.status === 'sent').length, reviewsAsked: this.data.jobs.filter((j) => j.reviewSent && Date.parse(j.reviewSentAt) >= weekAgo).length, earned: this.money(this.data.jobs.filter((j) => j.status === 'done' && Date.parse(j.doneAt) >= weekAgo).reduce((a, j) => a + j.price, 0)) },
      logs: this.data.logs.slice(0, 200),
    };
  }
}

/** The dashboard's routes. */
async function dashboard(c, method, path, body = {}) {
  let m;
  const ok = (data, status = 200) => ({ status, data });
  const st = (extra = {}) => ok({ ...c.state(), ...extra });
  // A date and time typed in the dashboard are in your time zone.
  if (body && body.date && body.time && !Number.isFinite(Number(body.at ?? NaN))) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(body.date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(body.time)) return { status: 400, data: { error: 'Choose a date and a time.' } };
    body.at = at(body.date, body.time, c.tz);
  }
  try {
    if (path === '/api/state' && method === 'GET') return st();
    if (path === '/api/settings' && method === 'POST') { await c.saveSettings(body); return st({ message: 'Saved.' }); }
    if (path === '/api/trade' && method === 'POST') { c.useTrade(body.trade); return st({ message: 'Set up. Check your services and prices.' }); }
    if (path === '/api/services' && method === 'POST') { c.saveService(null, body); return st({ message: 'Added.' }); }
    if ((m = path.match(/^\/api\/services\/(sv_[a-z0-9]+)$/)) && method === 'POST') { c.saveService(m[1], body); return st({ message: 'Saved.' }); }
    if (path === '/api/customers' && method === 'POST') { const x = c.saveCustomer(null, body); return st({ customer: x.id, message: `Added ${x.name}.` }); }
    if (path === '/api/customers/import' && method === 'POST') { const r = c.importCustomers(body.csv); return st({ message: `Added ${r.added} customers.${r.skipped.length ? ` Skipped ${r.skipped.length}: ${r.skipped.slice(0, 2).join(' ')}` : ''}` }); }
    if ((m = path.match(/^\/api\/customers\/(cu_[a-z0-9]+)$/)) && method === 'POST') { c.saveCustomer(m[1], body); return st({ message: 'Saved.' }); }
    if (path === '/api/times' && method === 'POST') { const t = c.freeTimes(body.service, { except: body.except ?? null }).slice(0, 120); return ok({ times: t.map((x) => ({ at: x, date: local(x, c.tz).date, label: c.when(x) })) }); }
    if (path === '/api/jobs' && method === 'POST') { const j = await c.addJob(body, { source: body.quote ? 'Quote' : 'You', check: !body.force }); return st({ job: j.id, message: 'Booked. They\'ve been sent the details.' }); }
    if ((m = path.match(/^\/api\/jobs\/(jb_[a-z0-9]+)\/(confirm|move|cancel|done|reviewed)$/)) && method === 'POST') {
      if (m[2] === 'confirm') { await c.confirmJob(m[1]); return st({ message: 'Confirmed. They\'ve been told.' }); }
      if (m[2] === 'move') { await c.moveJob(m[1], body); return st({ message: 'Moved. They\'ve been told the new time.' }); }
      if (m[2] === 'cancel') { await c.cancelJob(m[1], { tell: body.tell !== false }); return st({ message: body.tell === false ? 'Cancelled.' : 'Cancelled. They\'ve been told.' }); }
      if (m[2] === 'done') { const r = await c.doneJob(m[1], body); return st({ message: `Done.${r.job.reviewAt ? ' The review request goes out later today.' : ''}${r.next ? ` Next visit booked: ${c.when(r.next.at)}.` : ''}` }); }
      const j = c.store.job(m[1]); j.reviewLeft = Boolean(body.left); c.store.save(); return st({ message: 'Noted.' });
    }
    if (path === '/api/quotes' && method === 'POST') { const q = c.saveQuote(null, body); return st({ quote: q.id, message: `Quote #${q.number} saved.` }); }
    if ((m = path.match(/^\/api\/quotes\/(qt_[a-z0-9]+)(\/send)?$/)) && method === 'POST') {
      if (m[2]) { const q = await c.sendQuote(m[1]); return st({ message: `Quote #${q.number} sent.` }); }
      c.saveQuote(m[1], body); return st({ message: 'Saved.' });
    }
    if ((m = path.match(/^\/api\/demo\/quote\/(qt_[a-z0-9]+)$/)) && c.demo && method === 'POST') { const q = c.store.quote(m[1]); await c.answerQuote(q.key, body); return st({ message: body.action === 'accept' ? 'Accepted.' : 'Declined.' }); }
    if (path === '/api/tick' && method === 'POST') { const r = await c.tick(); return st({ message: `${r.reminders} reminders and ${r.reviews} review requests sent.` }); }
    return null;
  } catch (e) {
    if (e instanceof InputError) return { status: e.status ?? 400, data: { error: e.message } };
    throw e;
  }
}

return { nicePhone, cents, STATUSES, QUOTE_STATUSES, Callout, dashboard };
})();
mods["sim"] = (function () {
// The demo: a made-up house cleaning business with its customers, a week of jobs, quotes and
// the messages sent along the way. Used by the in-browser demo, the tests and the screenshots.
// Nothing is sent.

const DEMO_NOW = Date.parse('2026-12-16T15:05:00Z'); // a Wednesday, 10:05 in New York
const T = (iso) => Date.parse(iso);

async function demoSetup(c, clock) {
  const start = clock.t;
  clock.t = T('2026-11-02T14:00:00Z');
  await c.saveSettings({ business: 'Brightwater Cleaning', phone: '+1 212 555 0148', replyTo: 'hello@brightwater.example', currency: 'USD', hours: { tz: 'America/New_York' }, review: { on: true, url: 'https://g.page/r/brightwater-cleaning-demo/review', delayHours: 2 }, quote: { validDays: 14, taxName: 'Sales tax', taxRate: 8.875, terms: 'Prices include supplies. Cancel up to a day before at no charge.' } });
  c.useTrade('cleaning');
  const [standard, deep, moveOut] = c.data.services;
  const cu = (name, phone, email, address, more = {}) => c.saveCustomer(null, { name, phone, email, address, ...more });
  const rosa = cu('Rosa Martinez', '+1 212 555 0161', 'rosa.m@example.com', '41 Grove St', { texts: true, repeatWeeks: 2, notes: 'Key under the blue pot. Cat called Miso, keep the bedroom door shut.' });
  const james = cu('James Tran', '+1 212 555 0162', 'james.t@example.com', '9 Leroy St', { texts: true });
  const anita = cu('Anita Patel', '', 'anita.p@example.com', '220 W 10th St');
  const more = [
    cu('Dev Kapoor', '+1 212 555 0164', 'dev.k@example.com', '15 Bank St', { texts: true, repeatWeeks: 1 }),
    cu('Hannah Berg', '+1 212 555 0165', '', '78 Perry St', { texts: true }),
    cu('Luis Mendez', '+1 212 555 0166', 'luis.m@example.com', '3 Charles St', { repeatWeeks: 4 }),
    cu('Mei Wong', '+1 212 555 0167', 'mei.w@example.com', '102 Christopher St', { texts: true }),
    cu('Tom Walsh', '', 'tom.w@example.com', '60 Jane St'),
  ];
  const job = (cust, svc, iso, more2 = {}) => c.addJob({ customer: cust.id, service: svc.id, at: T(iso), ...more2 }, { source: more2.source ?? 'You', check: false });
  // Past weeks: done, with review requests.
  clock.t = T('2026-11-20T14:00:00Z');
  const past = [[rosa, standard, '2026-12-03T14:00:00Z'], [more[0], standard, '2026-12-08T19:00:00Z'], [more[2], deep, '2026-12-09T14:00:00Z'], [james, moveOut, '2026-12-10T13:00:00Z'], [more[3], standard, '2026-12-11T16:00:00Z'], [more[0], standard, '2026-12-15T19:00:00Z']];
  const done = [];
  for (const [cust, svc, iso] of past) done.push(await job(cust, svc, iso));
  for (const j of done) {
    clock.t = j.at - 26 * 3600e3; await c.tick();
    clock.t = j.at - 22 * 3600e3; await c.tick();
    clock.t = j.at + j.minutes * 60e3 + 600e3;
    if (j.customer === rosa.id) { c.data.customers.find((x) => x.id === rosa.id).repeatWeeks = 0; }
    await c.doneJob(j.id, {});
    clock.t += 3 * 3600e3; await c.tick();
  }
  c.store.customer(rosa.id).repeatWeeks = 2;
  done[0].reviewLeft = true; done[3].reviewLeft = true;
  // Rosa's next clean was booked for this week by the repeat; she then asked for the oven and fridge too.
  clock.t = T('2026-12-07T15:00:00Z');
  const rosaThu = await job(rosa, deep, '2026-12-17T14:00:00Z', { price: 240 });
  const q1 = c.saveQuote(null, { customer: rosa.id, service: deep.id, lines: [{ text: 'Oven and fridge add-on', amount: 65 }], note: 'Added to Thursday\'s deep clean.' });
  await c.sendQuote(q1.id);
  clock.t = T('2026-12-07T16:10:00Z');
  await c.answerQuote(q1.key, { action: 'accept', name: 'Rosa Martinez' });
  c.store.job(rosaThu.id).price += 6500;
  // Bookings from the booking page and by phone, this week and next.
  clock.t = T('2026-12-12T01:30:00Z');
  await job(more[1], standard, '2026-12-16T19:00:00Z', { source: 'Booking page' });
  clock.t = T('2026-12-14T13:00:00Z');
  await job(more[4], deep, '2026-12-18T15:00:00Z', { source: 'Booking page', notes: 'Two bathrooms, one with a big tub.' });
  await job(james, standard, '2026-12-21T14:00:00Z');
  // Anita's move-out clean: quoted, waiting for her answer.
  clock.t = T('2026-12-15T17:00:00Z');
  const q2 = c.saveQuote(null, { customer: anita.id, service: moveOut.id, lines: [{ text: 'Move-out clean, 2-bed apartment', amount: 320 }, { text: 'Inside windows', amount: 60 }, { text: 'Oven and fridge add-on', amount: 65 }] });
  await c.sendQuote(q2.id);
  c.saveQuote(null, { customer: more[2].id, service: deep.id, lines: [{ text: 'Deep clean before the holidays', amount: 240 }, { text: 'Laundry and ironing', amount: 45 }] });
  clock.t = start;
  await c.tick();
  c.log('ok', 'Demo set up: Brightwater Cleaning.');
  return { rosa, james, anita, services: { standard, deep, moveOut }, rosaThu };
}

return { DEMO_NOW, demoSetup };
})();
window.CalloutEngine = mods;
})();
