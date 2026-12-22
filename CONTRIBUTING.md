# Contributing to Callout

Thanks for helping. Callout is for one-person and small service businesses. It messages their customers in their name, so changes that keep it simple to run and careful with customers (texts only to people who agreed, no message they didn't expect) are the easiest to accept.

## Before you start

- **Bugs:** open an issue with the "Something's broken" form. Say what you did, what you expected and what you saw.
- **Ideas:** open an issue with the "Idea" form before writing code, so we can agree on the shape first.
- **Small fixes** (typos, docs, a clear bug) can go straight to a pull request.

## Working on the code

You need [Node.js](https://nodejs.org) 22 or newer. There's nothing to install from npm: Callout uses only what comes with Node.

```bash
npm run dev     # the dashboard at http://localhost:8080
npm test        # booking, reminders, reviews, quotes and the public pages
npm run build   # after changing src/, copy it into the demo
```

How it fits together:

| Path | What it does |
| --- | --- |
| `server.mjs` | The HTTP routes: the dashboard, the booking page, quote pages and Twilio's texts. |
| `src/core.js` | Services, free times, jobs, quotes, messages, reminders, review requests and the dashboard's routes. |
| `src/trades.js` | The ready-made setups for each trade. |
| `src/pages.js` | The booking page and the quote page. Plain HTML that works without JavaScript. |
| `src/send.js` | Sending email through your mail server and texts through Twilio. |
| `src/sim.js` | A made-up cleaning business, for the demo and the tests. |
| `site/app/` | The dashboard. Also the demo. |
| `test/` | Tests using Node's built-in test runner. |

## Guidelines

- **Texts only with a yes.** Customers are texted only when they ticked the box or told you they agreed. STOP ends it.
- **Every customer is asked for a review the same way.** No filtering for happy customers.
- **Customer pages work without JavaScript** and on a phone.
- **No dependencies.** Callout uses only Node.
- **Plain language.** Messages and docs are read by people who aren't developers. Say what to do, not what went wrong inside.
- Add or update tests with your change, and run `npm test` before opening a pull request.

## Pull requests

Keep each one to a single change, describe what someone would see before and after, and add a screenshot for anything visual.

By contributing, you agree that your contribution is licensed under the [GNU Affero General Public Licence, version 3](LICENSE).

## Be kind

Assume good intent, keep feedback about the work, and help newcomers. Harassment of any kind isn't welcome here.
