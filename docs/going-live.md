# Going live

The path from configuration to a first real message, and what each host needs. A real message was sent and received through this app on 2026-12-21, but not every host or step has been run, so each step says what to look for, and [What was checked](#what-was-checked) lists what was run and what was not. [try-it-live.md](try-it-live.md) is the shorter checklist to run on your own account.

## What you need

- A Sent account and an organization API key from the [dashboard](https://app.sent.dm/dashboard/api-keys).
- At least one channel configured at Sent (SMS, WhatsApp or RCS) and approved templates if you want to reply outside a window.
- A public https address for this app. Sent only posts webhooks to a public host, so a laptop needs a tunnel.
- Billing and onboarding at Sent in order for real sends to pass. A refused send shows in the inbox with Sent's reason (for example `BUSINESS_003` for a low balance).
- A phone you control, to send the first real message to and from.

## 1. Configure

```bash
npm install
export SENT_DM_API_KEY=your_organization_key   # or leave it out and edit .env afterwards
npm run init -- --public-url https://your-public-url
```

`npm run init` writes `.env` with a generated `SESSION_SECRET`, a generated `ADMIN_PASSWORD` and `SENT_SANDBOX=true`. It refuses to overwrite an existing `.env` (use `-- --force`) and never prints a secret. Read the admin password from `.env`. The first admin is `admin` unless you set `ADMIN_USERNAME`.

Settings you may want to decide now:

- `PUBLIC_BASE_URL`: the public https address, without a path. It is the address the setup page tells you to register. On Render and Vercel the app reads the host's own address when this is empty (`RENDER_EXTERNAL_URL`, `VERCEL_PROJECT_PRODUCTION_URL`). Set it yourself for a custom domain.
- `TRUST_PROXY`: the number of proxies in front of the app, `1` behind Render, Vercel or one reverse proxy. It makes the per address sign in limit work. Left empty, the client address is unknown and only the per name and overall limits apply. Do not set it when nothing in front of the app overwrites `X-Forwarded-For`, because a client could then pick its own address.
- `SENT_PROFILE_ID`: leave empty to use the organization the key belongs to. Set it to a sender profile's id (a UUID) to read and send as that profile only: every request then carries `x-profile-id`, and only that profile's events are applied. If your WhatsApp number or your SMS number belongs to a sender profile, set it: Sent records the messages of a number inside the profile that owns it, so a read at organization level does not list them. The webhook for a profile inbox is registered with `--inheritable`, since Sent delivers a profile's events to an inheritable webhook of the organization. Both were observed on 2026-12-22, see [Why do my WhatsApp replies not show up in the inbox?](why-do-my-whatsapp-replies-not-show-up-in-the-inbox.md).
- `DATABASE_URL`: a Postgres address. Without it the app uses a SQLite file in `data/`, which suits one instance on a machine with a disk.

## 2. Start and look in sandbox mode first

```bash
npm run dev      # or: npm run build && npm start
```

Sign in at `/sign-in`, open `/setup`, and read the checks: the key, the account it resolved, the signing secret, the public address, the webhook at Sent and the last read of conversations. The first read happens when you open `/inbox` and fills the thread list from `GET /v3/conversations`. Everything it imports is marked read.

Look for: the account id on the setup page; threads in the list with the right channels; the WhatsApp indicator on a thread where a contact wrote in the last day.

In sandbox mode (`SENT_SANDBOX=true`) a reply is checked by Sent and not delivered, and the message shows as Simulated. That is how Sent's sandbox flag is documented. It was not observed from this repository.

## 3. Register the webhook second

The webhook comes after the app is reachable, because Sent shows the signing secret once, when the webhook is created, and the webhook needs the address of the running app.

```bash
npm run setup:webhook -- https://your-public-url --write-env
```

It creates a webhook for `https://your-public-url/webhooks/sent` (version 2, signed) and prints the secret. `--write-env` also saves it to `.env` as `SENT_DM_WEBHOOK_SECRET`. On a host, copy the secret into the host's environment instead. If a webhook for that address exists already, nothing is created, since Sent will not show its secret again: delete it in the dashboard or use the secret you saved. Then restart the app. Without the secret, the endpoint answers 503 and the inbox still fills from reads, only slower.

Look for: the setup page showing the webhook as active and subscribed to message and contact events. Sent's [event types](https://docs.sent.dm/start/webhooks/event-types) page says a webhook failing for an hour is turned off. The setup page shows that state.

## 4. First message in, first reply out

1. Send a text from your phone to the number configured at Sent. A `message.received` event should arrive, the thread should appear within a few seconds (the list polls every 8 seconds), and the unread count should be 1.
2. Press Take, type a reply, and send it in sandbox mode. Look for a Simulated message in the thread.
3. Set `SENT_SANDBOX=false` (and restart, or change the host setting). Send a reply to your own phone. Look for Queued, then Sent and Delivered as the status events arrive.
4. On WhatsApp, check the window indicator against the time of your message, and try a template reply after more than 24 hours.
5. Send STOP from the phone and see what the thread shows, then START.

Steps 1 and 3 to 5 are the ones nobody has run against real Sent yet. If something differs from what the docs here say, the real behavior wins, and an issue is welcome.

## 5. Deploy

The app is one Node process with SQLite or Postgres. It ships a Dockerfile, a Render Blueprint and a Vercel configuration. Whatever the host, the order is the same: deploy, register the webhook for the address the host gave you, put its secret into the host, redeploy.

Variables every host needs:

| Variable | Value |
| --- | --- |
| `SENT_DM_API_KEY` | The Sent organization key |
| `SENT_DM_WEBHOOK_SECRET` | The signing secret the webhook script printed. Several can be listed, separated by commas, during a rotation |
| `ADMIN_PASSWORD` | 10 or more characters, 12 or more recommended |
| `SESSION_SECRET` | 32 or more random characters, from `openssl rand -base64 48` |
| `PUBLIC_BASE_URL` | The public `https://` address. Left out, it is read from `RENDER_EXTERNAL_URL` on Render and from `VERCEL_PROJECT_PRODUCTION_URL` on Vercel |
| `DATABASE_URL` | A Postgres URL. Required on Vercel and for more than one instance |
| `TRUST_PROXY` | `1` behind one proxy |
| `SENT_SANDBOX` | `true` until you mean to send |
| `SENT_PROFILE_ID`, `INBOX_NAME`, `SYNC_INTERVAL_SECONDS`, `SYNC_MAX_PAGES`, `MAX_REPLY_CHARS`, `DATABASE_POOL_MAX` | Optional. [`.env.example`](../.env.example) explains each |

### Docker

```bash
docker build -t shared-team-inbox .
docker run -p 3000:3000 --env-file .env -v inbox-data:/app/data shared-team-inbox
```

`--env-file` reads the variables from `.env` without quotes, which `npm run init` writes. The volume keeps the SQLite file in `/app/data`. Leave it out and set `DATABASE_URL` to use Postgres. The image has two stages: the build stage runs `npm run build`, and the final stage holds Next.js's standalone output and runs as the `node` user. The entrypoint makes `/app/data` writable by `node` and then drops root. `RUN chmod -R a+rX /app` makes every file readable even when the checkout has files that only their owner can read, because `COPY` keeps modes, and `tests/deploy.test.ts` pins its place after the last `COPY`. The image checks `/healthz` every 30 seconds.

Not observed here: a run of the amd64 image outside CI. The `docker (amd64)` job builds and starts it on every push.

### Render

[`render.yaml`](../render.yaml) is a Blueprint with one Docker web service (`0.5c-512mb`, health check `/healthz`, port 3000) and one Postgres database (`0.1c-256mb`, reachable only over Render's private network). I validated it against Render's published schema, `https://render.com/schema/render.yaml.json`, on 2026-12-18 with 0 errors, and `tests/deploy.test.ts` pins the health path, the plans, the database link and the required variables.

Cost, from [Render's pricing page](https://render.com/pricing) read on 2026-12-18: the web service plan is $7 a month and the database plan is $6 a month, with expandable database storage listed at $0.30 per GB. The Hobby workspace tier is listed at $0 a month plus compute. Free plans exist for both (`free`).

I chose the paid plans for the web service and the database, and the reasoning is a trade, not a rule:

- A free web service is spun down after 15 minutes without inbound traffic and takes about a minute to start again ([Render, free instances](https://render.com/docs/free), read 2026-12-18). Sent retries a failed webhook delivery five times over about 2.6 hours, so a sleeping service would delay events rather than lose them. But a shared inbox that sleeps is slow for the person who opens it, and the retry timing was not observed here. If you only want to look at the app, a free web service is a fair choice.
- A free Postgres database expires 30 days after creation (same page). The database holds the notes, assignments, read marks and labels, none of which Sent can give back. Messages can be read again from Sent, but only as far as `SYNC_MAX_PAGES` goes. I would not use a free database for anything you want to keep.

The rest of the file:

- `DATABASE_URL` comes from the database (`fromDatabase`, `connectionString`). `SESSION_SECRET` is generated.
- `SENT_DM_API_KEY`, `ADMIN_PASSWORD` and `SENT_DM_WEBHOOK_SECRET` are asked for at creation. The webhook secret does not exist yet, so enter a placeholder, deploy, run `npm run setup:webhook -- https://<service>.onrender.com`, then replace the variable with the secret and let Render redeploy.
- `SENT_SANDBOX` starts as `true`, `TRUST_PROXY` is `1`, `PORT` is `3000`, `INBOX_NAME` is the name shown in the pages.
- `PUBLIC_BASE_URL` is not in the file. The service address is known only after the first deploy, and the app reads `RENDER_EXTERNAL_URL`. Set `PUBLIC_BASE_URL` for a custom domain.

Not observed: a deploy on Render. No Render service was created, so the first start, the private connection to the database and the health check are unseen.

### Vercel

The app runs on Vercel as functions. There is no long lived process, so Postgres is required: the app refuses to start on Vercel without `DATABASE_URL`, and says so. [`vercel.json`](../vercel.json) sets the region to `iad1`. Put the database in the same region. [`.vercelignore`](../.vercelignore) keeps `.env` out of an upload.

The button in the README clones the repository, adds a Neon database through the Vercel integration (it sets `POSTGRES_URL`, which the app reads when `DATABASE_URL` is empty) and asks for `SENT_DM_API_KEY`, `ADMIN_PASSWORD`, `SESSION_SECRET` and `SENT_SANDBOX`. `SENT_DM_WEBHOOK_SECRET` is left for the second step. `vercel.json` sets `"framework": "nextjs"`, because with `render.yaml` in the repository the Vercel CLI gave a new project the preset `services` and refused to deploy it. It has no `functions` key.

1. Create a project and a Postgres database. The pooled address of a Neon database works with this app's pool (`DATABASE_POOL_MAX` is 3 on Vercel).
2. Set the variables of the table above in Production. `PUBLIC_BASE_URL` can be left out: on Vercel it defaults to `https://$VERCEL_PROJECT_PRODUCTION_URL`. `TRUST_PROXY=1`.
3. Use the production address of the project, not the address of one deployment. On the sibling repository, Vercel put a sign in page in front of the address of one deployment and the production address answered `/healthz` with 200 (2026-12-16). Sent cannot pass a sign in page.
4. Deploy, then register the webhook for the production address with `npm run setup:webhook -- https://<project>.vercel.app`, set `SENT_DM_WEBHOOK_SECRET` from its output, and deploy again. The script does not need the app to be running.

Deployed from the pull request branch to Vercel on 2026-12-22 with `vercel deploy --prod`, to a new project in the `iad1` region, with `SENT_SANDBOX=true`, `TRUST_PROXY=1`, a first admin and a session secret. The database was a Postgres 17 instance in `us-east-1` from `npx create-db` (a temporary Prisma Postgres database, read through `DATABASE_URL` with `?sslmode=require`), because `vercel integration add neon` needs the marketplace terms accepted in a browser and nobody did that. The build took about 30 seconds. A Playwright run in Chromium against the production address passed 27 of 27 checks:

- `/healthz` answered 200. Without a session `/api/threads` and `/api/setup` answered 401 and `/inbox` redirected to the sign in page. A wrong password was refused, and the right one opened the inbox.
- The inbox listed 27 threads read from Sent. `POST /api/sync` read 100 messages. The setup page read the account (27 sender profiles, so it asked for `SENT_PROFILE_ID`) and listed the webhook secret as open. The people page listed the first admin.
- A reply on one thread, the one of the owner's handset, was accepted by Sent in sandbox mode and shown as SIMULATED. Nothing was delivered.
- The webhook answered 503 before `SENT_DM_WEBHOOK_SECRET` was set. With a random secret set and no webhook registered at Sent for this address it answered 400 without signature headers, 401 for a wrong signature, 401 for a timestamp an hour old, and 200 for a correctly signed event of a type the app ignores. The app has no cron route.
- No console error and no failed request on the sign in page, the inbox, the setup page, the people page and an open thread. axe (WCAG 2.0 to 2.2 A and AA and best practice rules) found no serious or critical violation on the sign in page, the inbox, the setup page and an open thread.

What the deploy found. A project made by `vercel link` in a folder with `render.yaml` got the framework preset `services`, and the first deploy failed with `Project framework is set to "services", but no services are declared`. With `"framework": "nextjs"` in `vercel.json` the deploy worked, and it also worked with the preset set to `nextjs` and with no preset. axe found one serious violation on the first run, `color-contrast` of 3.55 to 1 on the `Template: ...` line of an outbound bubble (white at 80 percent opacity on blue). That line, and the other small lines of an outbound bubble, now keep full opacity (4.6 to 1). The new audit of a thread with a sent template in the browser suite then found a second one, the unfilled `{variable}` chips of the template preview (accent colour on a tinted background), which now use the darker accent text colour. The first load of `/setup` timed out after 30 seconds once, on the first run, and took about half a second on three later runs. The cause was not found. Vercel's log shows `pg` warning that `sslmode=require` is treated as `verify-full`. The connection worked.

Not observed: a click on the README button, the Neon integration, the webhook registered at Sent for the Vercel address, a real send, and a function's cold start time.

### A VM or any machine

Run the Docker image, or `npm ci && npm run build && npm start` with Node 22.13 or newer behind a reverse proxy that terminates https. Set `TRUST_PROXY=1` when exactly one proxy is in front, keep `data/` on a disk that survives restarts if you use SQLite, and run one instance. Back up `data/inbox.db` or the Postgres database. A VM is the simplest way to keep the SQLite file and one process, at the price of looking after the machine yourself. No VM deploy was run.

## 6. Before real customers

- Change the first admin's password, and add each teammate as their own user.
- Turn `SENT_SANDBOX` off only when you mean to send.
- Check the setup page for a webhook that Sent turned off, and for events of another account.
- Read [Limitations](limitations.md) and [Security](security.md), especially that everyone who signs in sees every thread and that there is no audit trail.
- Check that your own opt-out and consent handling matches what Sent does. The inbox shows an opt out; it does not decide consent.

## What was checked

On 2026-12-18, read only, with a Sent demo account: `GET /v3/me`, `GET /v3/conversations` (197 messages, 27 contacts), `GET /v3/conversations/{id}` for one contact (the derived id matched), `GET /v3/contacts/{id}`, `GET /v3/templates` and `GET /v3/webhooks`. The response shapes in the code come from those reads.

On 2026-12-21, against the Sent test account with one guarded handset: an inbound text through a signed webhook, a reply that reached DELIVERED, STOP and START, an SMS template, a WhatsApp template delivered, sandbox mode, a sender profile, and `npm run live:checklist` (8 of 11 passed, 3 skipped). On 2026-12-22, with `SENT_PROFILE_ID` set and an inheritable webhook: a WhatsApp text from the handset arrived by webhook, and a reply on WhatsApp reached DELIVERED. The [testing record](testing-record.md) has the detail.

Also run: `render.yaml` against Render's schema (0 errors), the Docker image on an amd64 runner in CI, and the test suite against a fake Sent client and the offline mock, which says the app follows the documented rules and nothing about real Sent.

On 2026-12-22 this branch was deployed to Vercel and driven with Playwright against its production address, with the sandbox on (see [Vercel](#vercel)).

Not run: a WhatsApp window that closed, with the template reply, against real Sent (it needs 24 hours after a WhatsApp message), and a deploy on Render. A blocked send was run live on 2026-12-22: Sent accepted a free text on WhatsApp outside the window and then marked it FAILED with `WHATSAPP_TEMPLATE_REQUIRED`. [Limitations](limitations.md) has the full list.
