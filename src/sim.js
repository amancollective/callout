// The demo: a made-up house cleaning business with its customers, a week of jobs, quotes and
// the messages sent along the way. Used by the in-browser demo, the tests and the screenshots.
// Nothing is sent.

export const DEMO_NOW = Date.parse('2026-12-16T15:05:00Z'); // a Wednesday, 10:05 in New York
const T = (iso) => Date.parse(iso);

export async function demoSetup(c, clock) {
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
