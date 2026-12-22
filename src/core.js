// Callout: services, the online booking page, jobs, quotes customers accept online, reminders
// before each job and a review request after it, customers and the messages sent to them.
// Also the dashboard's routes, shared by the server and the in-browser demo.
import { newId, newSecret, sealer } from './crypto.js';
import { InputError } from './store.js';
import { local, at, label, validZone, addDays } from './when.js';
import { cleanEmail, cleanPhone, firstName, parseCsv, fromRow } from './contacts.js';
import { TRADES } from './trades.js';

const clean = (s, max = 120) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanBlock = (s, max = 2000) => String(s ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
const HOUR = 3600e3, DAY = 864e5;
/** +12125550148 as (212) 555-0148; other countries as written. */
export const nicePhone = (p) => (/^\+1\d{10}$/.test(p ?? '') ? `(${p.slice(2, 5)}) ${p.slice(5, 8)}-${p.slice(8)}` : p ?? '');
const mins = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const hm = (n) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
/** Money is kept in cents. */
export const cents = (v) => { const n = Math.round(Number(String(v ?? '').replace(/[^\d.-]/g, '')) * 100); return Number.isFinite(n) ? n : NaN; };
export const STATUSES = { requested: 'Asked to book', booked: 'Booked', done: 'Done', canceled: 'Cancelled' };
export const QUOTE_STATUSES = { draft: 'Draft', sent: 'Sent', accepted: 'Accepted', declined: 'Declined', expired: 'Expired' };

export class Callout {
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
export async function dashboard(c, method, path, body = {}) {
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
