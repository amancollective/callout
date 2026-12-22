// The pages your customers see: the booking page and the quote page. Plain HTML forms that
// work without JavaScript.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const nl = (s) => esc(s).replace(/\n/g, '<br>');

function shell(title, inner, business) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><link rel="stylesheet" href="/public.css"></head><body><main class="pg">${inner}</main><footer class="pg-foot">${esc(business)} · Booking by Callout</footer></body></html>`;
}

/** Step 1: the services. Step 2 (with a service): free times and your details. */
export function bookPage(v, { service = null, times = [], values = {}, error = '' } = {}) {
  const head = `<header><p class="co">${esc(v.business)}</p><h1>${service ? esc(service.name) : 'Book online'}</h1>${service ? `<p class="lede">${esc(service.description || '')} About ${service.minutes >= 60 ? `${+(service.minutes / 60).toFixed(1)} hours` : `${service.minutes} minutes`}${service.from ? `, from ${esc(service.fromMoney)}` : ''}. <a href="/book">Choose another service</a></p>` : '<p class="lede">Choose a service, then a time that suits you.</p>'}</header>`;
  if (!service) {
    return shell(`Book with ${v.business}`, `${head}<ul class="svcs">${v.services.map((s) => `<li><a href="/book?service=${esc(s.id)}"><b>${esc(s.name)}</b>${s.from ? `<span class="price">from ${esc(s.fromMoney)}</span>` : ''}<span>${esc(s.description || '')}</span></a></li>`).join('')}</ul>${v.phone ? `<p class="lede">Something else? Call ${esc(v.phone)}.</p>` : ''}`, v.business);
  }
  const days = [];
  for (const t of times) { const d = days.find((x) => x.date === t.date); if (d) d.times.push(t); else days.push({ date: t.date, day: t.day, times: [t] }); }
  const chosen = String(values.at ?? '');
  return shell(`Book ${service.name} with ${v.business}`, `${head}
${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
<form method="post" action="/book" class="stack">
  <input type="hidden" name="service" value="${esc(service.id)}">
  <fieldset><legend>Choose a time</legend>${days.length ? days.slice(0, 10).map((d) => `<div class="day"><p>${esc(d.day)}</p><div class="times">${d.times.map((t) => `<label class="time"><input type="radio" name="at" value="${t.at}" required${chosen === String(t.at) ? ' checked' : ''}><span>${esc(t.time)}</span></label>`).join('')}</div></div>`).join('') : `<p>No free times in the next few weeks.${v.phone ? ` Call ${esc(v.phone)} and we'll find one.` : ''}</p>`}</fieldset>
  <label>Your name<input name="name" required maxlength="80" autocomplete="name" value="${esc(values.name)}"></label>
  <label>Mobile<input name="phone" type="tel" maxlength="30" autocomplete="tel" value="${esc(values.phone)}"></label>
  <label>Email<input name="email" type="email" maxlength="200" autocomplete="email" value="${esc(values.email)}"></label>
  <label>Address<input name="address" maxlength="200" autocomplete="street-address" value="${esc(values.address)}"></label>
  <label>Anything we should know? <span class="hint">Optional</span><textarea name="notes" rows="3" maxlength="1000">${esc(values.notes)}</textarea></label>
  <label class="check"><input type="checkbox" name="texts" value="yes"${values.texts ? ' checked' : ''}> Text me about this booking: a confirmation and a reminder the day before. Reply STOP to end texts.</label>
  <div class="hp" aria-hidden="true"><label>Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label></div>
  <button type="submit">${v.approve ? 'Ask to book' : 'Book'}</button>
  <p class="hint">We use your details for this booking only.${v.approve ? ' We\'ll confirm the time with you.' : ''}</p>
</form>`, v.business);
}
export function booked(v, j) {
  return shell(`Booked with ${v.business}`, `<header><p class="co">${esc(v.business)}</p><h1>${j.status === 'requested' ? 'Thanks, we got your request' : 'You\'re booked'}</h1><p class="lede">${esc(j.serviceName)}, ${esc(j.whenLong)}.${j.status === 'requested' ? ' We\'ll confirm it with you shortly.' : ''}${v.phone ? ` To change it, call ${esc(v.phone)}.` : ''}</p></header>`, v.business);
}

/** The quote a customer opens from their link. */
export function quotePage(q, { done = '', error = '' } = {}) {
  const open = q.status === 'sent';
  return shell(`Quote #${q.number} from ${q.business}`, `
<header><p class="co">${esc(q.business)}</p><h1>Quote #${q.number}</h1><p class="lede">For ${esc(q.customerName)}.${open && q.validLabel ? ` Valid until ${esc(q.validLabel)}.` : ''}</p></header>
${done ? `<p class="ok" role="status">${esc(done)}</p>` : ''}${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
<section class="card"><table class="lines"><tbody>${q.lines.map((l) => `<tr><td>${esc(l.text)}</td><td class="num">${esc(l.money)}</td></tr>`).join('')}</tbody><tfoot>${q.tax ? `<tr><td>Subtotal</td><td class="num">${esc(q.subtotalMoney)}</td></tr><tr><td>${esc(q.taxName)} (${q.taxRate}%)</td><td class="num">${esc(q.taxMoney)}</td></tr>` : ''}<tr class="total"><td>Total</td><td class="num">${esc(q.totalMoney)}</td></tr></tfoot></table>
${q.note ? `<p>${nl(q.note)}</p>` : ''}${q.terms ? `<p class="hint">${nl(q.terms)}</p>` : ''}</section>
${open ? `<form method="post" class="card stack"><label>Your name<input name="name" required maxlength="80" autocomplete="name"></label><button type="submit" name="action" value="accept">Accept quote</button><details><summary>Decline</summary><label>Anything we should know? <span class="hint">Optional</span><textarea name="reason" rows="2" maxlength="500"></textarea></label><button type="submit" name="action" value="decline" class="quiet" formnovalidate>Decline quote</button></details></form>`
    : `<p class="card">${q.status === 'accepted' ? `Accepted by ${esc(q.answeredBy)}. Thank you! We'll be in touch to book it.` : q.status === 'declined' ? 'This quote was declined.' : 'This quote has expired. Ask us for a new one.'}${q.phone ? ` Questions? Call ${esc(q.phone)}.` : ''}</p>`}
${q.status === 'accepted' && q.payLink ? `<p class="card"><a class="pay" href="${esc(q.payLink)}" rel="noopener noreferrer">Pay online</a></p>` : ''}`, q.business);
}
export const notFound = (business = '') => shell('Link not working', '<header><h1>This link isn\'t working.</h1><p class="lede">Ask us for a new one.</p></header>', business);
