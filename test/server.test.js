import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createServer } from '../server.mjs';
import { NOW } from './helpers.js';

const TOKEN = 'twilio-auth-token';
const sign = (url, params) => crypto.createHmac('sha1', TOKEN).update(url + Object.keys(params).sort().map((k) => k + params[k]).join('')).digest('base64');

test('sign-in, the booking page, a quote accepted online, and STOP by text', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'callout-'));
  const sent = [];
  const sender = { email: async (s, m) => { sent.push({ channel: 'email', ...m }); }, text: async (s, m) => { sent.push({ channel: 'text', ...m }); } };
  const server = await createServer({ env: { CALLOUT_PASSWORD: 'correct horse', CALLOUT_PUBLIC_URL: 'https://book.example' }, dataDir: dir, log: () => {}, now: () => NOW, sender });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (method, p, body, headers = {}) => {
    const form = typeof body === 'string';
    const res = await fetch(base + p, { method, redirect: 'manual', headers: { 'X-Callout': '1', ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' } : {}), ...headers }, body: body ? (form ? body : JSON.stringify(body)) : undefined });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let data = text; try { data = JSON.parse(text); } catch { /* html */ }
    return { status: res.status, data, headers: res.headers };
  };
  try {
    assert.equal((await call('GET', '/api/state')).status, 401);
    assert.equal((await call('POST', '/api/login', { password: 'nope' })).status, 401);
    assert.equal((await call('POST', '/api/login', { password: 'correct horse' })).status, 200);
    await call('POST', '/api/settings', { business: 'Fern Cleaning', phone: '212 555 0100', hours: { tz: 'America/New_York' }, mail: { host: 'smtp.example', port: 587, user: 'u', pass: 'p', from: 'Fern <hi@fern.example>' }, twilio: { sid: 'AC' + 'a'.repeat(32), token: TOKEN, from: '+12125550199' } });
    const st = (await call('POST', '/api/trade', { trade: 'cleaning' })).data;
    const svc = st.services[0];
    // The booking page, without JavaScript.
    const list = await call('GET', '/book');
    assert.equal(list.status, 200);
    assert.match(list.data, /Standard clean/);
    assert.match(list.headers.get('content-security-policy'), /default-src 'none'/);
    const page = await call('GET', `/book?service=${svc.id}`);
    const first = /name="at" value="(\d+)"/.exec(page.data)[1];
    const form = new URLSearchParams({ service: svc.id, at: first, name: 'Ola Berg', phone: '212 555 0177', email: 'ola@example.com', address: '5 Elm St', texts: 'yes' }).toString();
    const booked = await call('POST', '/book', form);
    assert.equal(booked.status, 200);
    assert.match(booked.data, /You're booked/);
    assert.deepEqual(sent.map((m) => m.channel).sort(), ['email', 'text']);
    const again = await call('POST', '/book', form);
    assert.equal(again.status, 400);
    assert.match(again.data, /just taken/);
    const spam = await call('POST', '/book', new URLSearchParams({ service: svc.id, at: first, name: 'Bot', email: 'b@example.com', website: 'http://spam.example' }).toString());
    assert.equal(spam.status, 200);
    // A quote, accepted from its link.
    const state = (await call('GET', '/api/state')).data;
    const cust = state.customers[0].id;
    const q = (await call('POST', '/api/quotes', { customer: cust, lines: [{ text: 'Oven add-on', amount: 65 }], payLink: 'https://pay.example/fern/65' })).data.quote;
    assert.equal((await call('POST', `/api/quotes/${q}/send`, {})).status, 200);
    const key = /\/q\/([\w-]+)/.exec(sent.at(-1).text ?? sent.at(-1).body)[1];
    const qp = await call('GET', `/q/${key}`);
    assert.match(qp.data, /Quote #101/);
    assert.match(qp.data, /\$65/);
    assert.doesNotMatch(qp.data, /Pay online/);
    const acc = await call('POST', `/q/${key}`, 'action=accept&name=Ola%20Berg');
    assert.match(acc.data, /accepted/);
    assert.match(acc.data, /href="https:\/\/pay\.example\/fern\/65"/);
    assert.equal((await call('GET', '/q/not-a-real-quote-link-123')).status, 404);
    // STOP by text, signed by Twilio.
    const params = { From: '+12125550177', Body: 'STOP' };
    assert.equal((await call('POST', '/twilio/sms', new URLSearchParams(params).toString(), { 'X-Twilio-Signature': 'bad' })).status, 403);
    assert.equal((await call('POST', '/twilio/sms', new URLSearchParams(params).toString(), { 'X-Twilio-Signature': sign('https://book.example/twilio/sms', params) })).status, 200);
    assert.equal((await call('GET', '/api/state')).data.customers[0].texts, false);
    assert.equal((await call('POST', `/api/demo/quote/${q}`, { action: 'accept', name: 'x' })).status, 404, 'the demo\'s shortcut is off on a real server');
  } finally {
    server.close();
  }
});
