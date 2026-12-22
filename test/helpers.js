import { Store } from '../src/store.js';
import { Callout } from '../src/core.js';
import * as sim from '../src/sim.js';

export const NOW = sim.DEMO_NOW;
/** Callout with the demo business, and a sender that records what would have gone out. */
export async function demo({ setup = true, now = NOW } = {}) {
  const clock = { t: now };
  const sent = [];
  const send = { email: async (server, m) => { sent.push({ channel: 'email', to: m.to, subject: m.subject, text: m.text }); }, text: async (cfg, m) => { sent.push({ channel: 'text', to: m.to, text: m.body }); } };
  const c = await Callout.create({ store: new Store({ now: () => clock.t }), now: () => clock.t, secret: 'test', publicUrl: 'https://book.example', send, demo: true });
  let d = {};
  if (setup) d = await sim.demoSetup(c, clock);
  // From here on, messages go through the recording sender.
  c.demo = false;
  c.settings.mail = { host: 'smtp.example', port: 587, user: 'u', pass: await c.box.seal({ v: 'p' }), from: 'Brightwater <hello@brightwater.example>' };
  c.settings.twilio = { sid: 'AC' + '0'.repeat(32), token: await c.box.seal({ v: 't' }), from: '+12125550100' };
  return { c, clock, sent, ...d };
}
export const at = (iso) => Date.parse(iso);
