<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/callout-logo-on-dark.svg">
    <img src="assets/brand/callout-logo.svg" alt="Callout" width="240">
  </picture>
</p>

<p align="center"><b>Bookings, quotes, reminders and reviews, made for your trade.</b><br>Callout runs the admin side of a small service business in one place: an online booking page, quotes customers accept online, text and email reminders, review requests after each job, repeat visits and a simple customer list. You host it.</p>

<p align="center">
  <a href="https://amancollective.github.io/callout/app/"><b>Try the demo</b></a> ·
  <a href="#install-it">Install it</a> ·
  <a href="#email-and-texts">Email and texts</a> ·
  <a href="#the-booking-page">The booking page</a>
</p>

![Callout's schedule for a made-up cleaning business. Five jobs are booked for the next 7 days, and a note says Anita Patel accepted quote 102 for $484.49, ready to book. Today shows Hannah Berg's standard clean at 2 PM, and Thursday shows Rosa Martinez's deep clean at 9 AM for $305.](docs/example.png)

## What it does

When your system is your phone, something slips every week: a quote that went out three days late, a customer who wasn't home because nobody reminded them, a happy customer you never asked for a review. Callout keeps track of all of it:

1. **Set up for your trade.** Choose house cleaning, plumbing, lawn care or handyman to start with that trade's usual services, prices, hours and quote extras. Change any of it.
2. **An online booking page.** Customers choose a service and a free time, worked out from your working days and hours, how long each service takes, the jobs you already have and how many crews you run. They get a confirmation straight away. You can have bookings wait for your yes instead.
3. **Quotes accepted online.** Write the lines and prices; Callout adds your tax and sends a link by email (and by text, if they agreed). The customer accepts with their name or declines. Once accepted, **Book it** turns it into a job. You can add your own payment link (Stripe, Square, PayPal), shown once they accept.
4. **Reminders.** An email two days before and a text the evening before (at 6 PM by default), so fewer customers forget.
5. **Review requests.** A couple of hours after you mark a job done, during the day, the customer is asked for a review with your link (Google or anywhere else). Each customer is asked at most once every six months, and everyone is asked the same way: Google doesn't allow asking only the happy ones.
6. **Customers and repeat visits.** Everyone in one list with their address, notes, jobs, quotes and messages. For a regular, set **Repeat visits** (every week, two weeks and so on), and the next visit is booked when you mark the last one done.

Every email and text is kept under **Messages**, and each job shows the messages about it.

**Tested how.** Free times, crews and notice, double booking, bookings that wait for your yes, confirmations, reminders and their timing, texts only with consent, STOP and START, review requests (timing, quiet hours, once in a while), repeat visits across the clock change, quotes (tax, sending, accepting, declining, expiry), import, the booking page, the quote page and Twilio's signature check are tested in [test/](test/), with messages captured instead of sent. **It hasn't been run against a real mail server or Twilio account yet.** Book yourself through your booking page first, and please [open an issue](https://github.com/amancollective/callout/issues) with what you find.

[Try the demo](https://amancollective.github.io/callout/app/). It runs the real code in your browser, with a made-up cleaning business. Mark today's job done, open Anita's quote and press **See what Anita sees** to accept it as she would, then book it. Nothing is sent.

## Install it

You need [Node.js](https://nodejs.org) 22 or newer. Callout has no other dependencies.

**To try it on your own computer:**

```bash
git clone https://github.com/amancollective/callout.git
cd callout
npm start
```

Open [http://localhost:8080](http://localhost:8080). Without a password, the dashboard only answers on that computer.

**On Render:** fork this repository, then in [Render](https://render.com) choose **New**, then **Blueprint**, and pick your fork. Set `CALLOUT_PUBLIC_URL` to the address Render gives you (or your own domain). Your customers, jobs and quotes are kept on a disk, which needs one of Render's paid plans. Sign in with the `CALLOUT_PASSWORD` that Render made for you, under **Environment**.

**With Docker:**

```bash
docker build -t callout .
docker run -d -p 8080:8080 -v callout-data:/data \
  -e CALLOUT_PASSWORD='choose-a-long-password' \
  -e CALLOUT_PUBLIC_URL='https://book.yourbusiness.com' \
  callout
```

Put it on `https` behind your usual proxy (set `CALLOUT_TRUST_PROXY=1` if the proxy is on another machine). Your booking page and quote links need to be reachable from the internet; the dashboard is behind your password.

## The booking page

Your booking page is at `https://<your Callout>/book`. Link to it from your website, Google Business Profile and social pages, or send it to customers. It's a plain page that works on any phone, without JavaScript. Customers give their name, a mobile or an email, their address and any notes, and tick a box only if they want texts about the booking.

Free times start at your notice time (12 hours by default) and go as far ahead as you choose (3 weeks by default). With two crews, two jobs can overlap.

## Email and texts

**Email** goes through your own mail server or provider, such as Google Workspace, Microsoft 365, Fastmail or your web host. Under **Settings**, enter the SMTP server, port, user name, password and from address. For Gmail and Google Workspace, use an app password.

**Texts** go through your own [Twilio](https://www.twilio.com) number. Enter your account SID, auth token and number under **Settings**, and set the number's **A message comes in** webhook to `https://<your Callout>/twilio/sms`, so Callout sees STOP replies. Callout checks Twilio's signature on every request.

Callout only texts customers who ticked the box on your booking page, or whom you marked as agreeing (in the dashboard, or with a `texts` column of `yes` when you import). A STOP reply ends texts to them, and START brings them back. Everyone else gets email only. In the US and Canada, register your number for business texting (A2P 10DLC, or verify a toll-free number) first, or carriers may block your texts. **Check the rules where you are.**

## Moving your customers in

Under **Customers**, import a CSV from your phone's contacts, a spreadsheet or your old software. Callout reads `name` (or `first name` and `last name`), `phone`, `email`, `address` and `notes`, and a `texts` column: only `yes` means they agreed to texts. Customers already in Callout with the same phone or email are skipped.

## Settings

| Setting | What it does |
| --- | --- |
| `CALLOUT_PASSWORD` | Your dashboard password. Needed on any server. Without it, the dashboard only answers on the computer Callout runs on. |
| `CALLOUT_PUBLIC_URL` | The `https` address of Callout. Needed for links in quotes and for Twilio. |
| `CALLOUT_SECRET` | Optional. Encrypts your mail password and Twilio token, and signs sign-ins. Set a long random value; without it Callout makes one and keeps it in the data folder. |
| `CALLOUT_DATA_DIR` | Where everything is kept. Default `./data`. |
| `CALLOUT_TRUST_PROXY` | Set to `1` behind a proxy such as Render's. |
| `PORT`, `HOST` | Where to listen. Default `127.0.0.1:8080`; use `HOST=0.0.0.0` on a server. |

Your business, hours, crews, reminders, review requests, quote tax and terms, email and Twilio are set under **Settings** in the dashboard. Callout checks every minute for reminders and review requests that are due.

**What's kept.** In the data folder, `callout.json` holds your customers, jobs, quotes and messages, with your mail password and Twilio token encrypted. It's personal information about your customers, so keep the folder private and back it up.

**What Callout doesn't do.** It doesn't take payments (add your own payment link to a quote), send invoices, track your crews' locations or sync with a calendar app.

## Making changes

```bash
npm test        # booking, reminders, reviews, quotes and the public pages
npm run build   # copy src/ into the demo after you change it
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Add a trade in [src/trades.js](src/trades.js).

## Want help?

Callout is made by **Aman Dudeja**. If you'd like it set up for your business, get in touch at **[amandudeja.com](https://amandudeja.com)**.

## Licence

Callout is released under the [GNU Affero General Public Licence, version 3](LICENSE). If you offer a changed version to others as a service, you must share your changes under the same licence.

The fonts are under the SIL Open Font Licence (see [site/fonts](site/fonts/README.md)). The demo's business, customers and prices are made up. Twilio and Google are trademarks of their owners; Callout isn't made by either or connected with them. The Callout name and logo identify this project; see [docs/brand.md](docs/brand.md) for how to use them.

## Contributing

Bug reports, ideas and fixes are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
