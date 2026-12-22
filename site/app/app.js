/* Callout's dashboard: the schedule, quotes, customers, services, messages and settings. On
   GitHub Pages (or with #demo) it runs a demo: the same code, with a made-up cleaning business,
   kept in this tab. Nothing is sent to anyone. */
(function () {
  'use strict';
  var E = window.CalloutEngine;
  if (location.hash.indexOf('#demo') === 0) { try { sessionStorage.setItem('callout-demo', '1'); } catch (e) { /* private mode */ } history.replaceState(null, '', location.pathname + '#/'); }
  var DEMO = location.hostname.endsWith('github.io') || location.protocol === 'file:' || (function () { try { return sessionStorage.getItem('callout-demo') === '1'; } catch (e) { return false; } })();
  var S = null, D = null, CLOCK = null;
  var ui = { busy: false, draftKey: null, draft: null, times: null, sees: null };
  var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'text') n.textContent = v; else if (k === 'class') n.className = v; else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v; else if (k === 'checked' || k === 'disabled' || k === 'selected') n[k] = Boolean(v); else n.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined && c !== false) n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c); });
    return n;
  }
  function toast(t) { var x = $('toast'); x.textContent = t; x.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { x.hidden = true; }, 6500); }
  function head(title, acts) { return el('div', { class: 'head' }, [el('h1', { text: title }), el('div', { class: 'acts' }, acts || [])]); }
  function field(label, input, hint) { return el('label', {}, [label, hint ? el('span', { class: 'hint', text: hint }) : null, input]); }
  function check(label, input) { return el('label', { class: 'check' }, [input, label]); }
  function ago(iso) { if (!iso) return 'never'; var s = Math.round((S.now - Date.parse(iso)) / 1000); if (s < 60) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago'; if (s < 86400) return Math.round(s / 3600) + ' h ago'; return Math.round(s / 86400) + ' d ago'; }
  function find(list, id) { return S[list].find(function (x) { return x.id === id; }); }
  function money(c) { return new Intl.NumberFormat('en-US', { style: 'currency', currency: S.settings.currency, minimumFractionDigits: c % 100 ? 2 : 0 }).format(c / 100); }
  function units(c) { return (c / 100).toFixed(c % 100 ? 2 : 0); }
  function clock12(hm) { var h = Number(hm.slice(0, 2)), m = hm.slice(3); return (h % 12 || 12) + ':' + m + (h < 12 ? ' AM' : ' PM'); }
  function dayLabel(d) { var t = new Date(d + 'T12:00:00Z'); return d === S.today ? 'Today' : t.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }); }
  function pill(status, names) { return el('span', { class: 'st ' + status, text: (names || S.statuses)[status] }); }
  function copy(text) { navigator.clipboard.writeText(text).then(function () { toast('Copied.'); }, function () { toast('Your browser didn\'t allow copying. Select it instead.'); }); }

  async function call(method, path, body) {
    var r;
    if (DEMO) {
      r = await E.core.dashboard(D, method, path, body || {});
      if (!r) r = { status: 404, data: { error: 'Not found.' } };
      r = JSON.parse(JSON.stringify(r));
    } else {
      var res = await fetch(path, { method: method, credentials: 'same-origin', headers: Object.assign({ 'X-Callout': '1' }, body !== undefined ? { 'Content-Type': 'application/json' } : {}), body: body === undefined ? undefined : JSON.stringify(body) });
      var data = {};
      try { data = await res.json(); } catch (e) { /* not JSON */ }
      if (res.status === 401) { showLogin(); throw new Error(data.error || 'Please sign in.'); }
      r = { status: res.status, data: data };
    }
    if (r.data.jobs && r.data.customers) S = r.data;
    if (r.status >= 400) throw new Error(r.data.error || 'Something went wrong. Try again.');
    return r.data;
  }
  async function act(method, path, body, done) {
    if (ui.busy) return null;
    ui.busy = true;
    try { var r = await call(method, path, body); var msg = typeof done === 'function' ? done(r) : done || r.message; if (msg) toast(msg); return r; } catch (e) { toast(e.message); return null; } finally { ui.busy = false; render(); }
  }
  async function demoSetup() {
    CLOCK = { t: E.sim.DEMO_NOW };
    D = await E.core.Callout.create({ store: new E.store.Store({ now: function () { return CLOCK.t; } }), now: function () { return CLOCK.t; }, secret: 'demo-secret', publicUrl: 'https://book.brightwater.example', demo: true });
    await E.sim.demoSetup(D, CLOCK);
    S = D.state();
  }

  function route() { var h = location.hash.replace(/^#\/?/, ''); var q = h.split('?'); return { parts: (q[0] || 'schedule').split('/'), query: new URLSearchParams(q[1] || '') }; }
  function render() {
    if (!S) return;
    $('shell').hidden = false;
    $('demo-bar').hidden = !DEMO;
    var r = route(), v = r.parts;
    var nav = { job: 'schedule', 'new-job': 'schedule', quote: 'quotes', customer: 'customers' }[v[0]] || v[0];
    document.querySelectorAll('[data-nav]').forEach(function (a) { a.classList.toggle('on', a.getAttribute('data-nav') === nav); });
    var main = $('main');
    var keep = document.activeElement && main.contains(document.activeElement) ? document.activeElement.id : null;
    main.textContent = '';
    var page;
    if (!S.services.length && v[0] !== 'settings' && v[0] !== 'logs') page = tradePage();
    else if (v[0] === 'job' && find('jobs', v[1])) page = jobPage(find('jobs', v[1]));
    else if (v[0] === 'new-job') page = newJobPage(r.query);
    else if (v[0] === 'quotes') page = quotesPage();
    else if (v[0] === 'quote') page = quotePage(v[1] === 'new' ? null : find('quotes', v[1]), r.query);
    else if (v[0] === 'customers') page = customersPage();
    else if (v[0] === 'customer' && find('customers', v[1])) page = customerPage(find('customers', v[1]));
    else if (v[0] === 'services') page = servicesPage();
    else if (v[0] === 'messages') page = messagesPage();
    else if (v[0] === 'settings') page = settingsPage();
    else if (v[0] === 'logs') page = logsPage();
    else page = schedulePage();
    main.appendChild(page);
    if (keep && $(keep)) $(keep).focus();
  }

  /* ------------------------------------------------------------ schedule and jobs */
  function jobRow(j) {
    var acts = [];
    if (j.status === 'requested') acts.push(el('button', { class: 'btn small primary', type: 'button', text: 'Confirm', onclick: function () { act('POST', '/api/jobs/' + j.id + '/confirm', {}); } }));
    if (j.status === 'booked' && j.at <= S.now + 12 * 3600e3) acts.push(el('button', { class: 'btn small primary', type: 'button', text: 'Done', onclick: function () { act('POST', '/api/jobs/' + j.id + '/done', {}); } }));
    if (j.status === 'done' && j.reviewSent) acts.push(el('label', { class: 'check meta' }, [el('input', { type: 'checkbox', checked: j.reviewLeft, onchange: function (e) { act('POST', '/api/jobs/' + j.id + '/reviewed', { left: e.target.checked }); } }), 'Left a review']));
    return el('div', { class: 'job ' + j.status }, [
      el('span', { class: 't', text: clock12(j.time) + ' to ' + clock12(new Date(j.end).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: S.settings.hours.tz })) }),
      el('div', {}, [el('a', { href: '#/job/' + j.id }, [el('b', { text: j.customerName }), ' · ' + j.serviceName]), el('div', { class: 'meta', text: [j.address, j.priceMoney, j.source !== 'You' ? 'from ' + j.source.toLowerCase() : null, j.status === 'done' ? (j.reviewSent ? 'review asked' : j.reviewAt ? 'review request waiting' : null) : null].filter(Boolean).join(' · ') })]),
      el('div', { class: 'acts' }, [pill(j.status)].concat(acts)),
    ]);
  }
  function schedulePage() {
    var w = S.week;
    var requested = S.jobs.filter(function (j) { return j.status === 'requested'; });
    var toBook = S.quotes.filter(function (q) { return q.status === 'accepted' && !S.jobs.some(function (j) { return j.quote === q.id; }) && !q.booked; });
    var upcoming = S.jobs.filter(function (j) { return ['booked', 'requested'].indexOf(j.status) >= 0 && j.date >= S.today; });
    var days = [];
    upcoming.forEach(function (j) { var d = days.find(function (x) { return x.date === j.date; }); if (d) d.jobs.push(j); else days.push({ date: j.date, jobs: [j] }); });
    var recent = S.jobs.filter(function (j) { return j.status === 'done' && S.now - j.at < 7 * 864e5; }).reverse();
    return el('div', {}, [head('Schedule', [el('a', { class: 'btn', href: '#/quote/new', text: 'New quote' }), el('a', { class: 'btn primary', href: '#/new-job', text: 'New job' })]),
      el('div', { class: 'big-figs' }, [el('div', {}, [el('b', { text: w.booked }), el('span', { text: 'jobs in the next 7 days' })]), el('div', {}, [el('b', { text: w.done }), el('span', { text: 'done in the last 7 days' })]), el('div', {}, [el('b', { text: w.earned }), el('span', { text: 'from those jobs' })]), el('div', {}, [el('b', { text: w.quotesOpen }), el('span', { text: 'quotes waiting for an answer' })])]),
      requested.length || toBook.length ? el('div', { class: 'attn' }, requested.map(function (j) { return el('div', { class: 'row' }, [el('span', {}, [el('b', { text: j.customerName }), ' asked to book ' + j.serviceName.toLowerCase() + ', ' + j.whenLong + '.']), el('div', { class: 'acts' }, [el('button', { class: 'btn small primary', type: 'button', text: 'Confirm', onclick: function () { act('POST', '/api/jobs/' + j.id + '/confirm', {}); } }), el('a', { class: 'btn small', href: '#/job/' + j.id, text: 'Move or cancel' })])]); })
        .concat(toBook.map(function (q) { return el('div', { class: 'row' }, [el('span', {}, [el('b', { text: q.customerName }), ' accepted quote #' + q.number + ' for ' + q.totalMoney + '.']), el('a', { class: 'btn small primary', href: '#/new-job?quote=' + q.id, text: 'Book it' })]); }))) : null,
      el('div', { class: 'days' }, days.length ? days.slice(0, 14).map(function (d) { return el('section', { class: 'day' }, [el('h2', { text: dayLabel(d.date) })].concat(d.jobs.map(jobRow))); }) : [el('p', { class: 'card', text: 'Nothing booked yet. Share your booking page, or add a job.' })]),
      recent.length ? el('section', { class: 'day' }, [el('h2', { text: 'Done in the last 7 days' })].concat(recent.map(jobRow))) : null,
      el('div', { class: 'card linkbox' }, [el('span', { text: 'Your booking page:' }), el('code', { text: S.bookingUrl }), el('button', { class: 'btn small', type: 'button', text: 'Copy', onclick: function () { copy(S.bookingUrl); } })]),
    ]);
  }
  function timePicker(serviceId, except, d) {
    var box = el('div', { class: 'stack' });
    var key = serviceId + ':' + (except || '');
    if (!ui.times || ui.times.key !== key) { ui.times = { key: key, list: null }; call('POST', '/api/times', { service: serviceId, except: except }).then(function (r) { ui.times.list = r.times; render(); }, function (e) { toast(e.message); }); }
    if (!ui.times.list) { box.appendChild(el('p', { class: 'meta', text: 'Finding free times…' })); return box; }
    if (d.any) {
      var date = el('input', { type: 'date', id: 'job-date', value: d.date || S.today, onchange: function () { d.date = date.value; } }), time = el('input', { type: 'time', id: 'job-time', value: d.time || '09:00', onchange: function () { d.time = time.value; } });
      box.appendChild(el('div', { class: 'two-col' }, [field('Date', date), field('Time', time, S.settings.hours.tz)]));
      box.appendChild(el('button', { class: 'link', type: 'button', text: 'Choose from free times instead', onclick: function () { d.any = false; render(); } }));
      return box;
    }
    var sel = el('select', { id: 'job-at', onchange: function () { d.at = Number(sel.value); } }, [el('option', { value: '', text: 'Choose a free time' })].concat(ui.times.list.map(function (t) { return el('option', { value: String(t.at), selected: d.at === t.at, text: dayLabel(t.date) + ', ' + t.label.replace(/^\w+ /, '') }); })));
    box.appendChild(field('Time', sel, 'Free times inside your hours, with a crew free'));
    box.appendChild(el('button', { class: 'link', type: 'button', text: 'Choose any date and time', onclick: function () { d.any = true; render(); } }));
    return box;
  }
  function chosenAt(d) { return d.any ? undefined : d.at; }
  function newJobPage(q) {
    var key = 'new:' + q.toString();
    var quote = q.get('quote') ? find('quotes', q.get('quote')) : null;
    if (ui.draftKey !== key) { ui.draftKey = key; ui.times = null; ui.draft = { customer: quote ? quote.customer : q.get('customer') || '', service: (quote && quote.service) || q.get('service') || S.services[0].id, at: null, any: false, price: quote ? units(quote.total) : '', notes: quote ? 'From quote #' + quote.number : '' }; }
    var d = ui.draft;
    var cust = el('select', { id: 'job-customer', onchange: function () { d.customer = cust.value; } }, [el('option', { value: '', text: 'Choose a customer' })].concat(S.customers.map(function (c) { return el('option', { value: c.id, selected: c.id === d.customer, text: c.name }); })));
    var svc = el('select', { id: 'job-service', onchange: function () { d.service = svc.value; d.at = null; render(); } }, S.services.filter(function (s) { return s.active; }).map(function (s) { return el('option', { value: s.id, selected: s.id === d.service, text: s.name + ' (' + s.minutes / 60 + ' h, from ' + s.fromMoney + ')' }); }));
    var price = el('input', { id: 'job-price', value: d.price, placeholder: units(find('services', d.service).from), oninput: function () { d.price = price.value; } });
    var notes = el('textarea', { id: 'job-notes', rows: 3, value: d.notes, oninput: function () { d.notes = notes.value; } });
    return el('div', {}, [head(quote ? 'Book quote #' + quote.number : 'New job', [el('a', { class: 'btn', href: '#/', text: 'Back to the schedule' })]),
      el('form', { class: 'card stack', onsubmit: function (e) {
        e.preventDefault();
        var t = chosenAt(d);
        var body = { customer: d.customer, service: d.service, at: t, date: d.any ? d.date || S.today : undefined, time: d.any ? d.time || '09:00' : undefined, price: d.price, notes: d.notes, quote: quote ? quote.id : undefined, force: d.any || undefined };
        act('POST', '/api/jobs', body).then(function (r) { if (r) { ui.draftKey = null; location.hash = '#/job/' + r.job; } });
      } }, [field('Customer', cust, S.customers.length ? null : 'Add customers first, under Customers'), el('div', { class: 'two-col' }, [field('Service', svc), field('Price', price, S.settings.currency + '. Empty for the starting price')]), timePicker(d.service, null, d), field('Notes', notes, 'Only you see these'),
        el('p', { class: 'meta', text: 'They\'re sent the booking by email, and by text if they agreed to texts.' }),
        el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: 'Book' })])])]);
  }
  function jobPage(j) {
    var key = 'job:' + j.id;
    if (ui.draftKey !== key) { ui.draftKey = key; ui.times = null; ui.draft = { at: null, any: false, price: units(j.price) }; }
    var d = ui.draft, c = find('customers', j.customer);
    var msgs = S.messages.filter(function (m) { return m.job === j.id; });
    var price = el('input', { id: 'done-price', value: d.price, oninput: function () { d.price = price.value; } });
    var open = ['booked', 'requested'].indexOf(j.status) >= 0;
    return el('div', {}, [head(j.customerName + ', ' + j.serviceName, [pill(j.status), el('a', { class: 'btn', href: '#/', text: 'Back to the schedule' })]),
      el('div', { class: 'card stack' }, [el('p', {}, [el('b', { text: j.whenLong }), ' · ' + j.minutes / 60 + ' hours · ' + j.priceMoney]), el('p', { class: 'meta', text: [c && c.address, c && c.phone, c && c.email].filter(Boolean).join(' · ') }), j.notes ? el('p', { class: 'msg', text: j.notes }) : null, c && c.notes ? el('p', { class: 'note', text: c.notes }) : null, el('a', { href: '#/customer/' + j.customer, text: 'Open ' + j.customerName })]),
      j.status === 'requested' ? el('div', { class: 'card acts' }, [el('button', { class: 'btn primary', type: 'button', text: 'Confirm the booking', onclick: function () { act('POST', '/api/jobs/' + j.id + '/confirm', {}); } })]) : null,
      j.status === 'booked' ? el('div', { class: 'card stack' }, [el('h2', { text: 'Done?' }), field('Final price', price, 'Change it if the job grew'), el('div', {}, [el('button', { class: 'btn primary', type: 'button', text: 'Mark as done', onclick: function () { act('POST', '/api/jobs/' + j.id + '/done', { price: d.price }); } })]), el('p', { class: 'meta', text: S.settings.review.on && S.settings.review.url ? 'They\'re asked for a review ' + S.settings.review.delayHours + ' hours later (during the day), unless you asked them in the last ' + S.settings.review.everyDays + ' days.' : 'Review requests are off. Turn them on under Settings.' })]) : null,
      open ? el('form', { class: 'card stack', onsubmit: function (e) { e.preventDefault(); var t = chosenAt(d); act('POST', '/api/jobs/' + j.id + '/move', { at: t, force: d.any || undefined, date: d.any ? d.date || S.today : undefined, time: d.any ? d.time || '09:00' : undefined }).then(function (r) { if (r) ui.draftKey = null; }); } }, [el('h2', { text: 'Move it' }), timePicker(j.service, j.id, d), el('div', {}, [el('button', { class: 'btn', type: 'submit', text: 'Move and tell them' })])]) : null,
      open ? el('div', { class: 'card acts' }, [el('button', { class: 'btn danger', type: 'button', text: 'Cancel and tell them', onclick: function () { if (confirm('Cancel this job? They\'ll get a message saying so.')) act('POST', '/api/jobs/' + j.id + '/cancel', {}); } }), el('button', { class: 'btn', type: 'button', text: 'Cancel without a message', onclick: function () { if (confirm('Cancel without telling them?')) act('POST', '/api/jobs/' + j.id + '/cancel', { tell: false }); } })]) : null,
      el('div', { class: 'card' }, [el('h2', { text: 'Messages about this job' }), msgs.length ? el('ul', { class: 'plain' }, msgs.map(msgLine)) : el('p', { class: 'meta', text: 'None yet.' })]),
    ]);
  }
  function msgLine(m) { return el('li', {}, [el('span', { class: 'st ' + (m.status === 'failed' ? 'failed' : 'booked'), text: m.dir === 'in' ? 'Reply' : (m.channel === 'text' ? 'Text' : 'Email') + (m.status === 'failed' ? ' failed' : '') }), ' ', el('span', { class: 'meta', text: ago(m.at) + (m.customerName ? ' · ' + m.customerName : '') }), el('p', { class: 'msg', text: m.body }), m.error ? el('p', { class: 'bad-text', text: m.error }) : null]); }

  /* ------------------------------------------------------------ quotes */
  function quotesPage() {
    return el('div', {}, [head('Quotes', [el('a', { class: 'btn primary', href: '#/quote/new', text: 'New quote' })]),
      el('div', { class: 'card table-wrap' }, [S.quotes.length ? el('table', {}, [el('thead', {}, [el('tr', {}, [el('th', { text: 'Quote' }), el('th', { text: 'Customer' }), el('th', { class: 'num', text: 'Total' }), el('th', { text: 'Status' })])]), el('tbody', {}, S.quotes.map(function (q) {
        return el('tr', {}, [el('td', {}, [el('a', { href: '#/quote/' + q.id, text: '#' + q.number })]), el('td', { text: q.customerName }), el('td', { class: 'num', text: q.totalMoney }), el('td', {}, [pill(q.status, S.quoteStatuses), q.sentAt && q.status === 'sent' ? el('span', { class: 'meta', text: ' sent ' + ago(q.sentAt) }) : null])]);
      }))]) : el('p', { class: 'meta', text: 'No quotes yet.' })])]);
  }
  function quotePage(q, query) {
    var key = 'quote:' + (q ? q.id : 'new:' + query.toString());
    if (ui.draftKey !== key) { ui.draftKey = key; ui.draft = q ? { customer: q.customer, service: q.service || '', lines: q.lines.map(function (l) { return { text: l.text, amount: units(l.amount) }; }), note: q.note || '', payLink: q.payLink || '' } : { customer: query.get('customer') || '', service: '', lines: [{ text: '', amount: '' }], note: '', payLink: '' }; }
    var d = ui.draft, editable = !q || ['draft', 'sent'].indexOf(q.status) >= 0;
    var cust = el('select', { id: 'q-customer', disabled: !editable, onchange: function () { d.customer = cust.value; } }, [el('option', { value: '', text: 'Choose a customer' })].concat(S.customers.map(function (c) { return el('option', { value: c.id, selected: c.id === d.customer, text: c.name }); })));
    var svc = el('select', { id: 'q-service', disabled: !editable, onchange: function () { d.service = svc.value; } }, [el('option', { value: '', text: 'None' })].concat(S.services.map(function (s) { return el('option', { value: s.id, selected: s.id === d.service, text: s.name }); })));
    var lines = el('div', { class: 'lines-ed' }, d.lines.map(function (l, i) {
      var t = el('input', { value: l.text, 'aria-label': 'What it\'s for', placeholder: 'What it\'s for', disabled: !editable, oninput: function () { l.text = t.value; totals(); } }), a = el('input', { value: l.amount, 'aria-label': 'Price', placeholder: '0', disabled: !editable, oninput: function () { l.amount = a.value; totals(); } });
      return el('div', { class: 'ln' }, [t, a, editable && d.lines.length > 1 ? el('button', { class: 'btn small danger', type: 'button', text: 'Remove', onclick: function () { d.lines.splice(i, 1); render(); } }) : el('span')]);
    }));
    var totBox = el('div', { class: 'totals', 'aria-live': 'polite' });
    function totals() {
      var sub = d.lines.reduce(function (a, l) { var n = Math.round(Number(String(l.amount).replace(/[^\d.]/g, '')) * 100); return a + (Number.isFinite(n) ? n : 0); }, 0);
      var tax = Math.round(sub * S.settings.quote.taxRate / 100);
      totBox.textContent = '';
      if (tax) { totBox.appendChild(el('span', { text: 'Subtotal ' + money(sub) })); totBox.appendChild(el('span', { text: S.settings.quote.taxName + ' (' + S.settings.quote.taxRate + '%) ' + money(tax) })); }
      totBox.appendChild(el('b', { text: 'Total ' + money(sub + tax) }));
    }
    totals();
    var note = el('textarea', { id: 'q-note', rows: 2, value: d.note, disabled: !editable, oninput: function () { d.note = note.value; } }), pay = el('input', { id: 'q-pay', value: d.payLink, disabled: !editable, placeholder: 'https://', oninput: function () { d.payLink = pay.value; } });
    var body = function () { return { customer: d.customer, service: d.service || null, lines: d.lines, note: d.note, payLink: d.payLink }; };
    var save = function (then) { return act('POST', q ? '/api/quotes/' + q.id : '/api/quotes', body(), then); };
    var page = el('div', {}, [head(q ? 'Quote #' + q.number : 'New quote', [q ? pill(q.status, S.quoteStatuses) : null, el('a', { class: 'btn', href: '#/quotes', text: 'All quotes' })]),
      el('form', { class: 'card stack wide', onsubmit: function (e) { e.preventDefault(); save().then(function (r) { if (r && !q) { ui.draftKey = null; location.hash = '#/quote/' + r.quote; } }); } }, [
        el('div', { class: 'two-col' }, [field('Customer', cust), field('For a service', svc, 'Optional')]),
        el('div', {}, [el('b', { class: 'lbl', text: 'Lines' }), lines]),
        editable ? el('div', { class: 'inline' }, [el('button', { class: 'btn small', type: 'button', text: 'Add a line', onclick: function () { d.lines.push({ text: '', amount: '' }); render(); } })].concat(S.extras.map(function (x) { return el('button', { class: 'btn small', type: 'button', text: '+ ' + x, onclick: function () { d.lines.push({ text: x, amount: '' }); render(); } }); }))) : null,
        totBox, field('Note to them', note, 'Optional'), field('Payment link', pay, 'Optional. A Stripe, Square or PayPal link of your own, shown once they accept'),
        editable ? el('div', { class: 'acts' }, [el('button', { class: 'btn', type: 'submit', text: 'Save' }), el('button', { class: 'btn primary', type: 'button', text: q && q.status === 'sent' ? 'Save and send again' : 'Save and send', onclick: async function () { var r = await save(function () { return ''; }); if (!r) return; var id = q ? q.id : r.quote; ui.draftKey = null; location.hash = '#/quote/' + id; act('POST', '/api/quotes/' + id + '/send', {}); } })]) : null,
      ]),
    ]);
    if (q && q.status !== 'draft') page.appendChild(el('div', { class: 'card stack' }, [el('div', { class: 'linkbox' }, [el('span', { text: 'Their link:' }), el('code', { text: q.url }), el('button', { class: 'btn small', type: 'button', text: 'Copy', onclick: function () { copy(q.url); } })]),
      q.status === 'accepted' ? el('p', {}, ['Accepted by ' + q.answeredBy + ' ' + ago(q.answeredAt) + '. ', el('a', { href: '#/new-job?quote=' + q.id, text: 'Book it' })]) : q.status === 'declined' ? el('p', { text: 'Declined ' + ago(q.answeredAt) + (q.reason ? ': ' + q.reason : '.') }) : null,
      DEMO && q.status === 'sent' ? el('button', { class: 'btn', type: 'button', text: ui.sees === q.id ? 'Hide what ' + q.customerName.split(' ')[0] + ' sees' : 'See what ' + q.customerName.split(' ')[0] + ' sees', onclick: function () { ui.sees = ui.sees === q.id ? null : q.id; render(); } }) : null,
      DEMO && ui.sees === q.id && q.status === 'sent' ? sees(q) : null]));
    return page;
  }
  // In the demo: the quote page your customer opens from their link. It works, so you can try it.
  function sees(q) {
    var name = el('input', { 'aria-label': 'Your name', value: q.customerName });
    return el('div', { class: 'sees' }, [el('p', { class: 'meta', text: 'This is the page ' + q.customerName + ' opens from the link. Try it.' }), el('h2', { text: 'Quote #' + q.number + ' from ' + q.business }), el('table', {}, [el('tbody', {}, q.lines.map(function (l) { return el('tr', {}, [el('td', { text: l.text }), el('td', { class: 'num', text: l.money })]); }).concat(q.tax ? [el('tr', {}, [el('td', { text: q.taxName + ' (' + q.taxRate + '%)' }), el('td', { class: 'num', text: q.taxMoney })])] : []).concat([el('tr', {}, [el('td', {}, [el('b', { text: 'Total' })]), el('td', { class: 'num' }, [el('b', { text: q.totalMoney })])])]))]),
      field('Your name', name), el('div', { class: 'acts' }, [el('button', { class: 'btn primary', type: 'button', text: 'Accept quote', onclick: function () { act('POST', '/api/demo/quote/' + q.id, { action: 'accept', name: name.value }); } }), el('button', { class: 'btn', type: 'button', text: 'Decline quote', onclick: function () { act('POST', '/api/demo/quote/' + q.id, { action: 'decline', name: name.value }); } })])]);
  }

  /* ------------------------------------------------------------ customers and services */
  function customerForm(c) {
    var f = { name: el('input', { id: 'cu-name', value: c ? c.name : '' }), phone: el('input', { id: 'cu-phone', value: c ? c.phone : '', type: 'tel' }), email: el('input', { id: 'cu-email', value: c ? c.email : '', type: 'email' }), address: el('input', { id: 'cu-address', value: c ? c.address : '' }), notes: el('textarea', { id: 'cu-notes', rows: 2, value: c ? c.notes : '' }), texts: el('input', { type: 'checkbox', id: 'cu-texts', checked: c ? c.texts : false }), repeat: el('select', { id: 'cu-repeat' }, [0, 1, 2, 3, 4, 6, 8].map(function (n) { return el('option', { value: String(n), selected: c && c.repeatWeeks === n, text: n ? 'Every ' + (n === 1 ? 'week' : n + ' weeks') : 'No' }); })) };
    return el('form', { class: 'card stack wide', onsubmit: function (e) { e.preventDefault(); act('POST', c ? '/api/customers/' + c.id : '/api/customers', { name: f.name.value, phone: f.phone.value, email: f.email.value, address: f.address.value, notes: f.notes.value, texts: f.texts.checked, repeatWeeks: Number(f.repeat.value) }).then(function (r) { if (r && !c) location.hash = '#/customer/' + r.customer; }); } }, [
      c ? null : el('h2', { text: 'Add a customer' }), el('div', { class: 'two-col' }, [field('Name', f.name), field('Address', f.address)]), el('div', { class: 'two-col' }, [field('Mobile', f.phone), field('Email', f.email)]),
      check('They agreed to get texts from you about their bookings', f.texts), field('Repeat visits', f.repeat, 'When a job is done, the next one is booked for the same time'), field('Notes', f.notes, 'Keys, pets, parking. Only you see these'),
      el('div', {}, [el('button', { class: 'btn ' + (c ? '' : 'primary'), type: 'submit', text: c ? 'Save' : 'Add customer' })])]);
  }
  function customersPage() {
    var csv = el('textarea', { id: 'cu-csv', rows: 4, placeholder: 'name,phone,email,address,texts\nRosa Martinez,+1 212 555 0161,rosa@example.com,41 Grove St,yes' });
    var file = el('input', { type: 'file', accept: '.csv,text/csv', onchange: function () { var f = file.files[0]; if (f) f.text().then(function (t) { csv.value = t; }); } });
    return el('div', {}, [head('Customers'),
      el('div', { class: 'card table-wrap' }, [S.customers.length ? el('table', {}, [el('thead', {}, [el('tr', {}, [el('th', { text: 'Name' }), el('th', { text: 'Next job' }), el('th', { text: 'Last done' }), el('th', { text: 'Texts' })])]), el('tbody', {}, S.customers.map(function (c) {
        return el('tr', {}, [el('td', {}, [el('a', { href: '#/customer/' + c.id, text: c.name }), c.repeatWeeks ? el('span', { class: 'meta', text: ' · every ' + (c.repeatWeeks === 1 ? 'week' : c.repeatWeeks + ' weeks') }) : null, c.openQuote ? el('span', { class: 'meta', text: ' · quote open' }) : null]), el('td', { text: c.next || '' }), el('td', { text: c.last || '' }), el('td', { text: c.texts ? 'Yes' : 'No' })]);
      }))]) : el('p', { class: 'meta', text: 'No customers yet.' })]),
      customerForm(null),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Import customers' }), el('p', { class: 'meta', text: 'A CSV from your phone, spreadsheet or old software, with name, phone, email and address. Add a texts column with yes only for customers who agreed to texts.' }), file, csv, el('div', {}, [el('button', { class: 'btn', type: 'button', text: 'Import', onclick: function () { act('POST', '/api/customers/import', { csv: csv.value }); } })])]),
    ]);
  }
  function customerPage(c) {
    var jobs = S.jobs.filter(function (j) { return j.customer === c.id; }).slice().reverse(), quotes = S.quotes.filter(function (q) { return q.customer === c.id; }), msgs = S.messages.filter(function (m) { return m.customer === c.id; });
    return el('div', {}, [head(c.name, [el('a', { class: 'btn', href: '#/quote/new?customer=' + c.id, text: 'New quote' }), el('a', { class: 'btn primary', href: '#/new-job?customer=' + c.id, text: 'New job' })]),
      customerForm(c),
      el('div', { class: 'card' }, [el('h2', { text: 'Jobs' }), jobs.length ? el('div', {}, jobs.map(jobRow)) : el('p', { class: 'meta', text: 'None yet.' })]),
      quotes.length ? el('div', { class: 'card' }, [el('h2', { text: 'Quotes' }), el('ul', { class: 'plain' }, quotes.map(function (q) { return el('li', {}, [el('a', { href: '#/quote/' + q.id, text: '#' + q.number }), ' ' + q.totalMoney + ' ', pill(q.status, S.quoteStatuses)]); }))]) : null,
      el('div', { class: 'card' }, [el('h2', { text: 'Messages' }), msgs.length ? el('ul', { class: 'plain' }, msgs.slice(0, 30).map(msgLine)) : el('p', { class: 'meta', text: 'None yet.' })]),
    ]);
  }
  function tradePage() {
    return el('div', {}, [head('Set up Callout'), el('div', { class: 'card stack' }, [el('p', { text: 'Choose your trade to start with its usual services, prices and hours. You can change all of it.' }), el('div', { class: 'acts' }, Object.keys(S.trades).map(function (k) { return el('button', { class: 'btn', type: 'button', text: S.trades[k], onclick: function () { act('POST', '/api/trade', { trade: k }).then(function (r) { if (r) location.hash = '#/services'; }); } }); }))])]);
  }
  function servicesPage() {
    var add = { name: el('input', { id: 'sv-name' }), minutes: el('input', { id: 'sv-min', type: 'number', min: 15, step: 15, value: '60', class: 'w90' }), from: el('input', { id: 'sv-from', class: 'w90', placeholder: '0' }), description: el('input', { id: 'sv-desc' }) };
    return el('div', {}, [head('Services'),
      el('p', { class: 'meta', text: 'What customers can book on your booking page, how long each takes and the price it starts from.' }),
    ].concat(S.services.map(function (s) {
      var f = { name: el('input', { value: s.name, 'aria-label': 'Name' }), minutes: el('input', { type: 'number', min: 15, step: 15, value: String(s.minutes), class: 'w90', 'aria-label': 'Minutes' }), from: el('input', { value: units(s.from), class: 'w90', 'aria-label': 'From' }), description: el('input', { value: s.description || '', 'aria-label': 'Description' }), active: el('input', { type: 'checkbox', checked: s.active }) };
      return el('form', { class: 'card stack wide', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/services/' + s.id, { name: f.name.value, minutes: f.minutes.value, from: f.from.value, description: f.description.value, active: f.active.checked }); } }, [el('div', { class: 'inline' }, [field('Name', f.name), field('Minutes', f.minutes), field('From (' + S.settings.currency + ')', f.from)]), field('Description', f.description), el('div', { class: 'row' }, [check('On the booking page', f.active), el('button', { class: 'btn small', type: 'submit', text: 'Save' })])]);
    })).concat([el('form', { class: 'card stack wide', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/services', { name: add.name.value, minutes: add.minutes.value, from: add.from.value, description: add.description.value }); } }, [el('h2', { text: 'Add a service' }), el('div', { class: 'inline' }, [field('Name', add.name), field('Minutes', add.minutes), field('From (' + S.settings.currency + ')', add.from)]), field('Description', add.description), el('div', {}, [el('button', { class: 'btn', type: 'submit', text: 'Add' })])])]));
  }

  /* ------------------------------------------------------------ messages, settings, logs */
  function messagesPage() {
    return el('div', {}, [head('Messages', [el('button', { class: 'btn', type: 'button', text: 'Send what\'s due now', onclick: function () { act('POST', '/api/tick', {}); } })]),
      el('p', { class: 'meta', text: 'Every email and text Callout sent, newest first. Reminders and review requests go out on their own; this list is the record.' }),
      el('div', { class: 'card' }, [S.messages.length ? el('ul', { class: 'plain' }, S.messages.slice(0, 150).map(msgLine)) : el('p', { class: 'meta', text: 'Nothing sent yet.' })])]);
  }
  function settingsPage() {
    var s = S.settings, h = s.hours;
    var inp = function (id, v, extra) { return el('input', Object.assign({ id: id, value: v == null ? '' : String(v) }, extra || {})); };
    var dayBoxes = DAYS.map(function (n, i) { return el('input', { type: 'checkbox', 'data-day': String(i), checked: h.days.indexOf(i) >= 0 }); });
    var f = { business: inp('set-business', s.business), phone: inp('set-phone', s.phone), replyTo: inp('set-reply', s.replyTo, { type: 'email' }), currency: inp('set-currency', s.currency, { class: 'w90' }), tz: inp('set-tz', h.tz), from: inp('set-from', h.from, { type: 'time' }), to: inp('set-to', h.to, { type: 'time' }), step: inp('set-step', h.step, { type: 'number', class: 'w90' }), crews: inp('set-crews', h.crews, { type: 'number', min: 1, class: 'w90' }), notice: inp('set-notice', h.noticeHours, { type: 'number', class: 'w90' }), horizon: inp('set-horizon', h.horizonDays, { type: 'number', class: 'w90' }),
      approve: el('input', { type: 'checkbox', id: 'set-approve', checked: s.approveBookings }), remText: el('input', { type: 'checkbox', id: 'set-rem-text', checked: s.reminders.text }), remAt: inp('set-rem-at', s.reminders.textAt, { type: 'time' }), remEmail: el('input', { type: 'checkbox', id: 'set-rem-email', checked: s.reminders.email }), remDays: inp('set-rem-days', s.reminders.emailDays, { type: 'number', min: 1, max: 7, class: 'w90' }),
      revOn: el('input', { type: 'checkbox', id: 'set-rev', checked: s.review.on }), revUrl: inp('set-rev-url', s.review.url, { placeholder: 'https://g.page/r/...' }), revDelay: inp('set-rev-delay', s.review.delayHours, { type: 'number', class: 'w90' }), revEvery: inp('set-rev-every', s.review.everyDays, { type: 'number', class: 'w90' }),
      qValid: inp('set-q-valid', s.quote.validDays, { type: 'number', class: 'w90' }), qTaxName: inp('set-q-taxname', s.quote.taxName), qTax: inp('set-q-tax', s.quote.taxRate, { type: 'number', step: '0.001', class: 'w90' }), qTerms: el('textarea', { id: 'set-q-terms', rows: 2, value: s.quote.terms }),
      mHost: inp('set-m-host', s.mail.host), mPort: inp('set-m-port', s.mail.port, { type: 'number', class: 'w90' }), mUser: inp('set-m-user', s.mail.user), mPass: el('input', { id: 'set-m-pass', type: 'password', autocomplete: 'off', placeholder: s.mail.passSet ? 'Saved. Type a new one to change it.' : '' }), mFrom: inp('set-m-from', s.mail.from, { placeholder: 'Your Business <hello@yourbusiness.com>' }),
      tSid: inp('set-t-sid', s.twilio.sid), tToken: el('input', { id: 'set-t-token', type: 'password', autocomplete: 'off', placeholder: s.twilio.tokenSet ? 'Saved. Paste a new one to change it.' : '' }), tFrom: inp('set-t-from', s.twilio.from) };
    var save = function (e) { e.preventDefault(); act('POST', '/api/settings', { business: f.business.value, phone: f.phone.value, replyTo: f.replyTo.value, currency: f.currency.value.toUpperCase(), hours: { tz: f.tz.value, days: dayBoxes.filter(function (b) { return b.checked; }).map(function (b) { return Number(b.getAttribute('data-day')); }), from: f.from.value, to: f.to.value, step: f.step.value, crews: f.crews.value, noticeHours: f.notice.value, horizonDays: f.horizon.value }, approveBookings: f.approve.checked, reminders: { text: f.remText.checked, textAt: f.remAt.value, email: f.remEmail.checked, emailDays: f.remDays.value }, review: { on: f.revOn.checked, url: f.revUrl.value, delayHours: f.revDelay.value, everyDays: f.revEvery.value }, quote: { validDays: f.qValid.value, taxName: f.qTaxName.value, taxRate: f.qTax.value, terms: f.qTerms.value }, mail: DEMO ? undefined : { host: f.mHost.value, port: f.mPort.value, user: f.mUser.value, pass: f.mPass.value, from: f.mFrom.value }, twilio: DEMO ? undefined : { sid: f.tSid.value, token: f.tToken.value, from: f.tFrom.value } }); };
    return el('form', { onsubmit: save }, [head('Settings', [el('button', { class: 'btn primary', type: 'submit', text: 'Save' })]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Your business' }), el('div', { class: 'two-col' }, [field('Name', f.business), field('Phone', f.phone, 'In messages, for changes')]), el('div', { class: 'two-col' }, [field('Replies go to', f.replyTo), field('Currency', f.currency)])]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Hours and booking' }), field('Time zone', f.tz), el('div', {}, [el('b', { class: 'lbl', text: 'Working days' }), el('div', { class: 'days-pick' }, DAYS.map(function (n, i) { return check(n, dayBoxes[i]); }))]), el('div', { class: 'inline' }, [field('From', f.from), field('Until', f.to), field('Start times every (min)', f.step), field('Crews', f.crews, 'Jobs at once'), field('Notice (hours)', f.notice), field('Book up to (days)', f.horizon)]), check('Bookings from the booking page wait for my yes', f.approve)]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Reminders' }), el('div', { class: 'inline' }, [check('Text the evening before, at', f.remText), f.remAt]), el('div', { class: 'inline' }, [check('Email, days before:', f.remEmail), f.remDays]), el('p', { class: 'meta', text: 'Texts only go to customers who agreed. Someone who replies STOP gets no more texts.' })]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Review requests' }), check('Ask for a review after a job is done', f.revOn), field('Your review link', f.revUrl, 'From your Google Business Profile, or wherever you collect reviews'), el('div', { class: 'inline' }, [field('Hours after the job', f.revDelay), field('Ask each customer at most every (days)', f.revEvery)]), el('p', { class: 'meta', text: 'Everyone is asked the same way, not just the happy ones: Google doesn\'t allow asking only some customers.' })]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Quotes' }), el('div', { class: 'inline' }, [field('Valid for (days)', f.qValid), field('Tax name', f.qTaxName), field('Tax rate (%)', f.qTax)]), field('Terms', f.qTerms, 'Shown under every quote')]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Email' }), DEMO ? el('p', { class: 'note', text: 'In the demo, nothing is sent.' }) : null, el('div', { class: 'two-col' }, [field('SMTP server', f.mHost), field('Port', f.mPort, '465 or 587')]), el('div', { class: 'two-col' }, [field('User name', f.mUser), field('Password', f.mPass)]), field('From', f.mFrom)]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Texts (Twilio)' }), el('div', { class: 'two-col' }, [field('Account SID', f.tSid), field('Auth token', f.tToken)]), field('From number', f.tFrom, 'Or a messaging service SID'), el('p', { class: 'meta', text: 'Set your number\'s "A message comes in" webhook to ' + (S.publicUrl || 'your CALLOUT_PUBLIC_URL') + '/twilio/sms, so STOP replies are seen.' })]),
    ]);
  }
  function logsPage() {
    return el('div', {}, [head('Logs'), el('div', { class: 'card table-wrap' }, [S.logs.length ? el('table', {}, [el('tbody', {}, S.logs.map(function (l) { return el('tr', {}, [el('td', { class: 'meta', text: ago(l.at) }), el('td', { class: l.level === 'warn' ? 'bad-text' : '', text: l.text })]); }))]) : el('p', { class: 'meta', text: 'Nothing yet.' })])]);
  }

  function showLogin() { $('shell').hidden = true; $('login').hidden = false; $('login-password').focus(); }
  $('login-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Callout': '1' }, body: JSON.stringify({ password: $('login-password').value }) });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) { $('login-error').textContent = data.error || 'That didn\'t work.'; return; }
    $('login').hidden = true;
    start();
  });
  window.addEventListener('hashchange', function () { render(); $('main').focus(); });
  async function start() {
    try { if (DEMO) await demoSetup(); else await call('GET', '/api/state'); render(); } catch (e) { if (!$('login').hidden) return; toast(e.message); }
  }
  start();
})();
