# AGENTS.md

This repository is an open source example: a shared team inbox for SMS, WhatsApp and RCS on Sent, in TypeScript with Next.js 16 (Node 22.13 or newer). One thread holds every message with one phone number, staff reply from it, and a WhatsApp 24 hour window indicator and a blocked indicator say what Sent will accept. The first screen of the README is the best summary.

## Run it

- `npm install`
- `npm run demo` runs everything offline against a local stand in for Sent (`scripts/mock-sent.ts`) with fictional data. It needs no account, no key and no `.env`, and it sends nothing. Ctrl+C stops it.
- `npm test` runs the suite on an in-memory SQLite database. Set `TEST_DATABASE_URL` to a throwaway Postgres database to run it on Postgres too, and note that it empties the tables of that database.
- `npm run typecheck`, `npm run lint`, `npm run lint:prose`, `npm run check` (all of them plus tests and `npm audit`).
- `npx tsx --test tests/<file>.test.ts` runs one test file.
- `npm run simulate` posts signed webhooks (an inbound message, a status, a STOP) from the command line to a running app and the mock.
- `npm run e2e` runs the browser suite in `e2e/` (Playwright, Chrome (Chromium), desktop and a phone width; the smoke subset on Firefox, WebKit and WebKit with an iPhone 13 profile runs as `E2E_GROUP=engines`) against `npm run demo:production` on ports 3711 and 4711 (`E2E_APP_PORT`, `E2E_MOCK_PORT`). It builds first, so `E2E_SKIP_BUILD=1` reuses the last build. Run `npx playwright install chromium` once (and `npx playwright install firefox webkit` for the engines group). `npm run e2e -- --project=chromium e2e/tests/reply.spec.ts` runs one file in one browser, `npm run e2e:headed` plays Chromium slowly in a window so a person can watch, and `npm run e2e:report` opens the last report. `E2E_GROUP=browsers` or `E2E_GROUP=exclusive` runs half of the suite (CI runs the two halves as two jobs, and the engines group as a third), and `E2E_TIMEOUT_FACTOR=3` triples every timeout on a busy machine.

## Rules a change must keep

- `src/sent.ts` is the only file that imports `@sentdm/sentdm`. Everything else talks to the `Sent` interface, so a test can hand the app a fake and the mock can stand in by changing `SENT_BASE_URL`. With `SENT_PROFILE_ID` set, every request there carries `x-profile-id`.
- Every write of a message goes through `recordMessages` in the store. A read of `GET /v3/conversations`, a signed webhook and a reply the app sends itself all end there, so a message that arrives twice is one row and a thread is recomputed from its messages.
- Status only moves forward (`advanceStatus` in `src/store.ts`: QUEUED 0, ROUTED 1, SENT 2, DELIVERED, FAILED, BLOCKED, FILTERED and CANCELLED 3, READ 4; READ, FAILED, BLOCKED, FILTERED and CANCELLED never change). A late event cannot take a message back.
- The webhook (`src/webhook.ts`) claims the `webhook-id` in the same transaction as the writes the event causes, so a failed write releases the claim and Sent's retry is applied. It answers `200` for anything it applied, already had or chose to ignore, and `500` only when it could not store an event.
- A signature covers the raw bytes of the body and is compared in constant time. Events whose `payload.account_id` is not this inbox's account (the organization, or the sender profile when `SENT_PROFILE_ID` is set) are kept in a short list and never applied.
- Text from a contact is never rendered as HTML. It is stored through `cleanText` (hidden characters and bidirectional overrides removed) and shown as React text. No `dangerouslySetInnerHTML`.
- The route table in `src/api.ts` is the only place access is decided: each route names `public`, `staff` or `admin`, and the dispatcher checks it before any handler runs. `tests/api.test.ts` walks the table and proves that each route refuses an anonymous request. A new route is added to the table, never beside it.
- The send gate (`src/windows.ts`) only says what to offer. Sent decides in the end, and its `message.blocked`, `message.failed` and `message.filtered` events are shown with Sent's reason. A WhatsApp window opens only from an inbound WhatsApp message, never from a template.
- The `Store` interface has two implementations that share `src/sql-store.ts`. A schema or query change must pass on SQLite and on Postgres, and schema statements stay idempotent.
- The Postgres schema is created under a transaction scoped advisory lock (`createPostgresSchema`). A session scoped lock leaks behind a pooled address such as Neon's and hangs every start.
- Field names, event names and reason codes come from Sent's docs and OpenAPI document, or from what a live read showed (see `docs/limitations.md`), never from memory. `tests/sent.test.ts` pins the request bodies.
- `createTestApp()` (in `tests/helpers.ts`) is the stack for most tests, with a fake Sent. `startStack()` (in `tests/stack.ts`) runs the app on real HTTP against the offline mock through the real SDK client. On Postgres each app gets a schema of its own (`tests/store-open.ts`), so several can run at once.
- Docs and UI text are plain sentences. `npm run lint:prose` rejects dashes, stock phrases, placeholder names and bold label bullets. A guide in `docs/` may be titled with a question on its first line.
- Use the fictional business Maple Street Dental, the staff Ana, Ben and Chen, and `+1 212 555 01xx` numbers (`+12125550100` to `+12125550199`) in tests, docs and screenshots.
- Never commit a real phone number, a live account or contact id, a name from a live account, or a secret. The organization's real SMS number is not published anywhere in this repository. Tests that need a signing secret build it at run time, because a contiguous `whsec_` literal trips GitHub secret scanning. `git grep -n -E 'whsec_[A-Za-z0-9+/=]{8,}'` must print nothing, and a guard test enforces it.
- Screenshots in `docs/screenshots/` and `docs/demo.gif` are made in the presentation view (`?view=present`: the role in the header, a solid header, one quiet note below the first screen, no words about a demo above the fold), all 1280 by 800 viewport captures (16:10, never full page), light theme, by `npm run screenshots` and `npm run demo:gif` from the offline demo with its fictional data, never from a live app. Keep them real PNG files under about 200 KB each (the GIF under about 2 MB), at most six screenshots in the README, and keep the README gallery an even grid of 2 columns of equal width. `docs/flow.svg` and `docs/flow-narrow.svg` are a swimlane diagram that uses the Sent logo paths of `docs/banner.svg`. `e2e/tests/present.spec.ts` pins the presentation view.
- Deploy files: `render.yaml` is a Render Blueprint (a Docker web service and a Postgres database) and must keep passing Render's schema, `https://render.com/schema/render.yaml.json`, and `tests/deploy.test.ts`. `vercel.json` sets `"framework": "nextjs"` and has no `functions` or `services` key: with `render.yaml` present the Vercel CLI gave a new project the preset `services` and refused to deploy it (seen on 2026-12-22), and the key fixed that. The README's two deploy buttons are pinned by the same test. `PUBLIC_BASE_URL` is read from `RENDER_EXTERNAL_URL` or `VERCEL_PROJECT_PRODUCTION_URL` when unset.
- The Dockerfile keeps `chmod -R a+rX /app` after the last `COPY`, because `COPY` keeps the modes of a checkout and the app runs as `node`. The test pins the order. The image is not run in CI.
- The browser suite (`e2e/`) drives the offline demo and nothing else: no secret, no real Sent, no real number. Its rules:
  - A test makes the data it changes. `newContact(api)` adds a fresh fictional number with one inbound message and a label of its own, `newPerson(admin)` adds a person. The seeded threads (Daniel, Priya, Tom, Grace and the others) and the seeded staff (admin, ana, ben, chen) are read only: a test that takes, replies, marks done, deactivates or changes a password does it on its own thread or person.
  - Selectors are roles, labels, `getByTestId` and the visible text. A CSS class is allowed only for a part with no role, such as `.msg-body` or `.avatar`. Waits are `expect` assertions that retry, never a fixed sleep, apart from the one measured polling window in `many.exclusive.spec.ts`. Use `alerts(page)` and not `getByRole('alert')`, because Next.js keeps an empty alert of its own for route changes.
  - The `problems` fixture fails every test on a console error, an uncaught error, a failed request of the app or an answer of 500 or more. A test that causes one on purpose calls `problems.allow(/pattern/)` and says why in a comment.
  - A fault at the mock that every test could see (a fault on the conversations read, on the webhook, on `/v3/webhooks`) belongs in a `*.exclusive.spec.ts` file, which runs after everything else. A fault on sends is limited to one number with `phone`.
  - A new API route goes into the list in `e2e/tests/authz.spec.ts`. The first test of that file compares the list with the route table in `src/api.ts` and fails when they differ.
  - The mock's control routes are listed at the top of `scripts/mock-sent.ts`. Add to them when a test needs a state that the conversation rules cannot reach, and keep to what the Sent docs say.
- What was observed against real Sent (reads only, 2026-12-18) and what was not is written in `docs/limitations.md`. Keep the two apart when you change a doc, and do not claim a send, a delivered webhook or a deploy that nobody saw.

## Where things are

`README.md` has the layout. `docs/architecture.md` says which file decides what, `docs/features.md` what each screen does and where the mock differs from Sent, and `docs/going-live.md` the path from configuration to a first real message and the host notes. `scripts/mock-sent.ts` is the offline stand in for Sent.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
