import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demo, at } from './helpers.js';

test('free times follow your hours, notice and crews, and a time can\'t be booked twice', async () => {
  const { c, services } = await demo();
  const t = c.freeTimes(services.standard.id);
  assert.ok(t.every((x) => x >= c.now() + 12 * 3600e3), 'at least 12 hours ahead');
  assert.ok(!t.includes(at('2026-12-17T14:00:00Z')), 'Rosa\'s Thursday 9 AM is taken');
  assert.ok(!t.includes(at('2026-12-20T14:00:00Z')), 'no Sundays');
  assert.ok(t.includes(at('2026-12-19T13:00:00Z')), 'Saturday 8 AM is free');
  assert.ok(!t.includes(at('2026-12-19T21:00:00Z')), 'a 2-hour clean can\'t start at 4 PM when the day ends at 5');
  const who = c.saveCustomer(null, { name: 'Ola Berg', email: 'ola@example.com' });
  await c.addJob({ customer: who.id, service: services.standard.id, at: at('2026-12-19T13:00:00Z') }, { source: 'Booking page' });
  await assert.rejects(c.addJob({ customer: who.id, service: services.standard.id, at: at('2026-12-19T14:00:00Z') }, { source: 'Booking page' }), /isn't free/);
  c.settings.hours.crews = 2;
  assert.ok(c.freeTimes(services.standard.id).includes(at('2026-12-19T14:00:00Z')), 'a second crew frees the time');
  c.settings.approveBookings = true;
  const j = await c.addJob({ customer: who.id, service: services.standard.id, at: at('2026-12-19T17:00:00Z') }, { source: 'Booking page' });
  assert.equal(j.status, 'requested');
  await c.confirmJob(j.id);
  assert.equal(c.store.job(j.id).status, 'booked');
});

test('texts only go to customers who agreed, and STOP ends them', async () => {
  const { c, sent, services, james, anita } = await demo();
  await c.addJob({ customer: anita.id, service: services.standard.id, at: at('2026-12-23T14:00:00Z') });
  assert.deepEqual(sent.map((m) => m.channel), ['email'], 'Anita has no mobile');
  sent.length = 0;
  await c.addJob({ customer: james.id, service: services.standard.id, at: at('2026-12-23T19:00:00Z') });
  assert.deepEqual(sent.map((m) => m.channel).sort(), ['email', 'text']);
  assert.match(sent.find((m) => m.channel === 'text').text, /you're booked with Brightwater Cleaning: standard clean on Wednesday December 23 at 2:00 PM\. To change it, call \(212\) 555-0148\./);
  c.incomingText('+1 (212) 555-0162', 'stop');
  assert.equal(c.store.customer(james.id).texts, false);
  sent.length = 0;
  await c.cancelJob(c.data.jobs.at(-1).id);
  assert.deepEqual(sent.map((m) => m.channel), ['email']);
  c.incomingText('+12125550162', 'START');
  assert.equal(c.store.customer(james.id).texts, true);
});

test('reminders: an email two days before, a text the evening before', async () => {
  const { c, clock, sent, services, james } = await demo();
  const j = await c.addJob({ customer: james.id, service: services.deep.id, at: at('2026-12-23T14:00:00Z'), confirm: false });
  const mine = () => sent.filter((m) => /Deep clean|deep clean/.test(m.subject ?? m.text) && (m.to === 'james.t@example.com' || m.to === '+12125550162'));
  clock.t = at('2026-12-21T13:00:00Z'); await c.tick();
  assert.equal(mine().length, 0);
  clock.t = at('2026-12-21T14:05:00Z'); await c.tick();
  assert.equal(mine().filter((m) => m.channel === 'email').length, 1);
  clock.t = at('2026-12-22T22:59:00Z'); await c.tick();
  assert.equal(mine().filter((m) => m.channel === 'text').length, 0, 'not before 6 PM');
  clock.t = at('2026-12-22T23:00:00Z'); await c.tick(); await c.tick();
  const texts = mine().filter((m) => m.channel === 'text');
  assert.equal(texts.length, 1, 'once');
  assert.match(texts[0].text, /your deep clean is tomorrow, Wednesday December 23 at 9:00 AM/);
  assert.equal(c.store.job(j.id).reminded.text.length > 0, true);
});

test('done: the review request goes out later in the day, once in a while, and repeat customers get their next visit', async () => {
  const { c, clock, sent, rosaThu } = await demo();
  clock.t = at('2026-12-17T19:00:00Z');
  const r = await c.doneJob(rosaThu.id);
  assert.equal(r.job.reviewAt, null, 'Rosa was asked on December 3, so not again yet');
  assert.ok(r.next, 'Rosa repeats every 2 weeks');
  assert.equal(c.when(r.next.at), 'Thu 9:00 AM');
  assert.equal(r.next.at, at('2026-12-31T14:00:00Z'));
  assert.equal(r.next.price, rosaThu.price);
  const tom = c.data.jobs.find((x) => x.customerName === undefined && c.store.customer(x.customer).name === 'Tom Walsh');
  clock.t = at('2026-12-19T00:30:00Z'); // Friday 7:30 PM
  await c.doneJob(tom.id);
  sent.length = 0;
  const reviews = () => sent.filter((m) => /review/.test(m.text));
  clock.t = at('2026-12-19T03:00:00Z'); await c.tick(); // 10 PM: too late
  assert.equal(reviews().length, 0);
  clock.t = at('2026-12-19T14:00:00Z'); await c.tick(); // 9 AM
  assert.equal(reviews().length, 1, 'by email only: Tom has no mobile');
  assert.match(reviews()[0].text, /would you leave us a quick review\? https:\/\/g\.page\//);
  await c.tick();
  assert.equal(reviews().length, 1, 'once');
});

test('a repeat visit keeps its time across the clock change', async () => {
  const { c, clock } = await demo({ setup: false, now: at('2026-10-20T12:00:00Z') });
  await c.saveSettings({ hours: { tz: 'America/New_York' } });
  c.useTrade('cleaning');
  const cu = c.saveCustomer(null, { name: 'Ana', email: 'ana@example.com', repeatWeeks: 2 });
  const j = await c.addJob({ customer: cu.id, service: c.data.services[0].id, at: at('2026-10-28T13:00:00Z') }); // 9 AM EDT
  clock.t = at('2026-10-28T16:00:00Z');
  const r = await c.doneJob(j.id);
  assert.equal(r.next.at, at('2026-11-11T14:00:00Z')); // 9 AM EST
});

test('quotes: tax, sending, accepting online and expiring', async () => {
  const { c, clock, sent, anita, james } = await demo();
  const q = c.saveQuote(null, { customer: anita.id, lines: [{ text: 'Move-out clean', amount: '320' }, { text: 'Windows', amount: '60.50' }] });
  assert.equal(q.subtotal, 38050);
  assert.equal(q.tax, Math.round(38050 * 0.08875));
  sent.length = 0;
  await c.sendQuote(q.id);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, new RegExp(`https://book\\.example/q/${q.key}`));
  await assert.rejects(c.answerQuote(q.key, { action: 'accept', name: '' }), /Write your name/);
  await c.answerQuote(q.key, { action: 'accept', name: 'Anita Patel' });
  assert.equal(q.status, 'accepted');
  assert.throws(() => c.saveQuote(q.id, { lines: [{ text: 'x', amount: 1 }] }), /answered already/);
  await assert.rejects(c.answerQuote(q.key, { action: 'decline' }), /accepted already/);
  const q2 = c.saveQuote(null, { customer: james.id, lines: [{ text: 'Deep clean', amount: 240 }] });
  await c.sendQuote(q2.id);
  clock.t += 15 * 864e5;
  await c.tick();
  assert.equal(q2.status, 'expired');
  const none = c.saveCustomer(null, { name: 'Walk-in', phone: '+12125550199' });
  const q3 = c.saveQuote(null, { customer: none.id, lines: [{ text: 'Standard clean', amount: 120 }] });
  await assert.rejects(c.sendQuote(q3.id), /nothing was sent/);
});

test('importing customers, without texting anyone who didn\'t agree', async () => {
  const { c } = await demo();
  const r = c.importCustomers('First name,Last name,Email,Phone,Address,Texts\nZoe,Kim,zoe@example.com,212 555 0190,1 Main St,yes\nYan,Li,,212-555-0191,,no\nDup,Rosa,rosa.m@example.com,,,\nNo,Contact,,,,\n');
  assert.equal(r.added, 2);
  assert.equal(r.skipped.length, 2);
  assert.equal(c.data.customers.find((x) => x.name === 'Zoe Kim').texts, true);
  assert.equal(c.data.customers.find((x) => x.name === 'Yan Li').texts, false);
});
