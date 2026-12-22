// Runs Callout.
//   /app/                        the dashboard: schedule, quotes, customers, services, messages
//   /book                        your booking page
//   /q/<link>                    a quote your customer accepts online
//   /twilio/sms                  where Twilio sends texts customers reply with (for STOP)
// Settings:
//   PORT, HOST                   where to listen (default 127.0.0.1:8080; set HOST=0.0.0.0 on a server)
//   CALLOUT_PASSWORD             the dashboard password (needed when not on your own computer)
//   CALLOUT_SECRET               seals your mail password and Twilio token, and signs sign-ins. Keep it safe.
//   CALLOUT_PUBLIC_URL           the https address of this server, for links in messages and for Twilio
//   CALLOUT_DATA_DIR             where everything is kept (default ./data)
//   CALLOUT_TRUST_PROXY          set to 1 behind a proxy such as Render's
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { fileStore, InputError } from './src/store.js';
import { Callout, dashboard, nicePhone } from './src/core.js';
import * as pages from './src/pages.js';
import * as send from './src/send.js';
import { local } from './src/when.js';
import { sameText, loadSecret, sessions, readCookie, sessionCookie, limiter, COOKIE } from './src/auth.js';
const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(here, 'site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const PUBLIC_CSP = "default-src 'none'; img-src 'self' data:; style-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const LOOPBACK = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

export function staticFile(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel.endsWith('/')) rel += 'index.html';
  const parts = rel.split('/').filter(Boolean);
  if (!parts.length || !['app', 'shared', 'fonts', 'logo.svg', 'favicon.svg', 'index.html', 'docs.css', 'public.css', 'example.png'].includes(parts[0])) return null;
  if (parts.some((p) => p === '..' || p.startsWith('.'))) return null;
  const file = path.join(SITE, ...parts);
  return file.startsWith(SITE + path.sep) ? file : null;
}

export async function createServer({ env = process.env, dataDir, log = console.log, now = () => Date.now(), fetch: f = globalThis.fetch, sender } = {}) {
  const dir = dataDir ?? env.CALLOUT_DATA_DIR ?? path.join(here, 'data');
  const store = await fileStore(dir, { now });
  const password = env.CALLOUT_PASSWORD || '';
  const trustProxy = env.CALLOUT_TRUST_PROXY === '1';
  const secret = loadSecret(env, dir);
  const auth = sessions(secret, { now });
  const version = crypto.createHash('sha256').update(password).digest('hex').slice(0, 12);
  const loginLimit = limiter({ max: 10, windowMs: 15 * 60e3, now });
  const formLimit = limiter({ max: 20, windowMs: 60 * 60e3, now });
  const publicUrl = String(env.CALLOUT_PUBLIC_URL || '').replace(/\/$/, '');
  const callout = await Callout.create({ store, secret: secret.toString('base64'), now, publicUrl, send: sender ?? { email: send.email, text: (cfg, m) => send.text(cfg, m, f) }, log: (level, text) => { if (level !== 'ok') log(text); } });

  const json = (res, status, data, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(JSON.stringify(data));
  };
  const html = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex', 'Content-Security-Policy': PUBLIC_CSP }); res.end(body); };
  const remoteOf = (req) => (trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress : req.socket.remoteAddress);
  const signedIn = (req) => {
    const ses = auth.read(readCookie(req.headers.cookie, COOKIE));
    if (ses?.who === 'owner' && password && ses.version === version) return true;
    return !password && LOOPBACK(remoteOf(req)) && !(req.headers['x-forwarded-for'] && !trustProxy);
  };
  async function readRaw(req, max) {
    const chunks = [];
    let total = 0;
    for await (const c of req) { total += c.length; if (total > max) throw new InputError('That\'s too big.', 413); chunks.push(c); }
    return Buffer.concat(chunks);
  }
  const readJson = async (req, max = 3e6) => { const t = (await readRaw(req, max)).toString('utf8'); try { return JSON.parse(t || '{}'); } catch { throw new InputError("The request isn't valid JSON."); } };
  const readForm = async (req) => Object.fromEntries(new URLSearchParams((await readRaw(req, 20000)).toString('utf8')));

  const bookView = () => ({ business: callout.settings.business, phone: nicePhone(callout.settings.phone), approve: callout.settings.approveBookings, services: callout.state().services.filter((s) => s.active) });
  const timesFor = (id) => callout.freeTimes(id).map((t) => { const l = local(t, callout.tz); return { at: t, date: l.date, day: new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: callout.tz }).format(new Date(t)), time: new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: callout.tz }).format(new Date(t)) }; });
  async function bookPage(req, res, url) {
    const v = bookView();
    if (req.method === 'GET' || req.method === 'HEAD') {
      const svc = v.services.find((s) => s.id === url.searchParams.get('service'));
      return html(res, 200, pages.bookPage(v, svc ? { service: svc, times: timesFor(svc.id) } : {}));
    }
    if (req.method !== 'POST') { res.writeHead(405, { Allow: 'GET, POST' }); return res.end(); }
    const form = await readForm(req);
    const svc = v.services.find((s) => s.id === form.service);
    if (!svc) return html(res, 400, pages.bookPage(v, { error: 'Choose a service.' }));
    const again = (status, error) => html(res, status, pages.bookPage(v, { service: svc, times: timesFor(svc.id), values: form, error }));
    if (!formLimit.take(remoteOf(req))) return again(429, 'Too many tries from here. Wait an hour, or call us.');
    if (String(form.website ?? '').trim()) return html(res, 200, pages.booked(v, { status: 'booked', serviceName: svc.name, whenLong: '' }));
    try {
      if (!String(form.name ?? '').trim()) throw new InputError('Write your name.');
      if (!form.phone && !form.email) throw new InputError('Add your mobile or your email, so we can confirm.');
      const t = Number(form.at);
      if (!callout.freeTimes(svc.id).includes(t)) throw new InputError('That time was just taken. Choose another.');
      const c = callout.saveCustomer(null, { name: form.name, phone: form.phone ?? '', email: form.email ?? '', address: form.address ?? '', texts: form.texts === 'yes' });
      const j = await callout.addJob({ customer: c.id, service: svc.id, at: t, notes: form.notes }, { source: 'Booking page' });
      return html(res, 200, pages.booked(v, callout.jobView(j)));
    } catch (e) {
      if (!(e instanceof InputError)) throw e;
      return again(400, e.message);
    }
  }
  async function quotePage(req, res, key) {
    let q;
    try { q = callout.quoteByKey(key); } catch { return html(res, 404, pages.notFound(callout.settings.business)); }
    if (req.method === 'GET' || req.method === 'HEAD') { if (q.status === 'sent' && Date.parse(q.validUntil) < callout.now()) { q.status = 'expired'; callout.store.save(); } return html(res, 200, pages.quotePage(callout.quoteView(q))); }
    if (req.method !== 'POST') { res.writeHead(405, { Allow: 'GET, POST' }); return res.end(); }
    if (!formLimit.take(remoteOf(req))) return html(res, 429, pages.quotePage(callout.quoteView(q), { error: 'Too many tries from here. Wait an hour, or call us.' }));
    const form = await readForm(req);
    try {
      await callout.answerQuote(key, form);
      return html(res, 200, pages.quotePage(callout.quoteView(q), { done: form.action === 'accept' ? 'Thank you! Your quote is accepted. We\'ll be in touch to book it.' : 'Thanks for letting us know.' }));
    } catch (e) {
      if (!(e instanceof InputError)) throw e;
      return html(res, 400, pages.quotePage(callout.quoteView(q), { error: e.message }));
    }
  }
  async function sms(req, res) {
    if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); return res.end(); }
    const p = await readForm(req);
    const token = await callout.secret(callout.settings.twilio.token).catch(() => '');
    if (!publicUrl || !send.validTwilio(token, `${publicUrl}/twilio/sms`, p, req.headers['x-twilio-signature'])) { log('Turned away a text that wasn\'t signed by your Twilio account. Check CALLOUT_PUBLIC_URL matches the address in Twilio.'); res.writeHead(403); return res.end(); }
    callout.incomingText(p.From, p.Body);
    res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
    return res.end('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
  }

  async function dash(req, res, url) {
    const method = req.method;
    const route = url.pathname.replace(/\/+$/, '');
    if (route === '/api/login' && method === 'POST') {
      if (req.headers['x-callout'] !== '1') return json(res, 403, { error: 'Sign in from the dashboard.' });
      if (!loginLimit.take(remoteOf(req))) return json(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.' });
      const b = await readJson(req, 10000);
      if (!password || !sameText(String(b.password ?? ''), password)) return json(res, 401, { error: password ? 'That password isn\'t right.' : 'Set CALLOUT_PASSWORD to sign in from another device.' });
      return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(auth.make('owner', version), { secure: trustProxy || req.socket.encrypted, days: 30 }) });
    }
    if (route === '/api/logout' && method === 'POST') return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', {}) });
    if (!signedIn(req)) return json(res, 401, { error: 'Please sign in.' });
    if (method !== 'GET' && req.headers['x-callout'] !== '1') return json(res, 403, { error: 'Changes must come from the dashboard.' });
    const body = method === 'GET' ? {} : await readJson(req);
    const r = await dashboard(callout, method, route, body);
    if (r) return json(res, r.status, r.data);
    return json(res, 404, { error: 'Not found.' });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let m;
    try {
      if (url.pathname === '/health') return json(res, 200, { ok: true });
      if (url.pathname.startsWith('/api/')) return await dash(req, res, url);
      if (url.pathname === '/book' || url.pathname === '/book/') return await bookPage(req, res, url);
      if ((m = url.pathname.match(/^\/q\/([A-Za-z0-9_-]{20,60})$/))) return await quotePage(req, res, m[1]);
      if (url.pathname === '/twilio/sms') return await sms(req, res);
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
      if (url.pathname === '/' || url.pathname === '/app') { res.writeHead(302, { Location: '/app/' }); return res.end(); }
      const file = staticFile(url.pathname);
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found.'); }
      const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
      if (file.endsWith('.html')) headers['Content-Security-Policy'] = CSP;
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      const status = e instanceof InputError ? e.status : 500;
      if (status === 500) log(e);
      if (res.headersSent) return res.end();
      json(res, status, { error: status === 500 ? 'Something went wrong.' : e.message });
    }
  });
  server.on('close', () => store.flush());
  Object.assign(server, { store, callout, password });
  const timer = setInterval(() => callout.tick().catch((e) => log(e)), 60e3);
  timer.unref();
  server.on('close', () => clearInterval(timer));
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  let server;
  try { server = await createServer(); } catch (e) { console.error(e.message); process.exit(1); }
  server.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`Callout is running at http://localhost:${port}/app/`);
    if (!server.password) console.log('  No CALLOUT_PASSWORD set, so the dashboard only works from this computer.');
    if (!process.env.CALLOUT_PUBLIC_URL) console.log('  No CALLOUT_PUBLIC_URL set, so links in messages won\'t work.');
  });
  const stop = () => { server.store.flush(); process.exit(0); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
