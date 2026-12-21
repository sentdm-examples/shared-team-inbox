# Contributing

## Setup

1. Install Node 22.13 or newer.
2. Run `npm install`.
3. To try the app without a `.env` file or a Sent account, run `npm run demo`. It starts an offline stand in for Sent and the app with fictional data for Maple Street Dental. Nothing is sent to a phone. Ctrl+C deletes its temporary files.
4. For a real setup, run `npm run init`. It writes `.env` with generated secrets and sandbox mode on, and it refuses to overwrite an existing `.env` unless `-- --force` is given. Keep `SENT_SANDBOX=true` during development.
5. Run `npm run dev`. It starts Next.js on port 3000 with a SQLite file in `data/`.

## Checks

Run `npm run check` before opening a pull request. It runs the typecheck for the app, the scripts and the tests, the Biome lint, the prose check, `npm test` and `npm audit`. CI runs the same steps, runs the tests a second time on Postgres and also runs `npm run build`.

`npm test` runs the tests in `tests/` against an in-memory SQLite database, a fake Sent client and the offline mock, so it never calls the Sent API. Set `TEST_DATABASE_URL` to a Postgres connection string to run the same suite against the Postgres store as well. The Postgres tests empty the tables of that database, so use a throwaway database.

```sh
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/platform_test npm test
```

To run one test file, use `npx tsx --test tests/<file>.test.ts`.

The browser suite is separate: `npm run e2e` (after `npx playwright install chromium firefox webkit`) starts the offline demo and drives it with Playwright, and CI runs it as the `e2e` job. It is not part of `npm run check`, because it builds the app and takes a few minutes. Run it when you change a page, a component, the API or the mock, and add a test under `e2e/tests/` for a change in what a person sees. `AGENTS.md` has the rules for the tests.

The prose check (`npm run lint:prose`) fails on dashes, stock marketing words, "not just X but Y" phrasing, placeholder names and bold label bullets. It is a local pattern check, not an AI detector. Add `lint-prose: ignore` to a line that has to stay as it is.

## Changing the store

The `Store` interface in `src/store.ts` has two implementations, `src/sqlite-store.ts` and `src/postgres-store.ts`, over the SQL in `src/sql-store.ts`. A change to the SQL needs to pass on both, and schema statements stay idempotent so a restart on an existing database works. Every write of a message goes through `recordMessages`.

## Changing what the app sends to or reads from Sent

Take field names, event names and reason codes from Sent's docs or its OpenAPI document, and add the exact request body to `tests/sent.test.ts`. All Sent requests go through `src/sent.ts`. If the mock (`scripts/mock-sent.ts`) needs the same change, keep it to what the docs say: the mock must not know more about Sent than the docs do.

## Sample data

Use the fictional business Maple Street Dental, the staff Ana, Ben and Chen, and `+1 212 555 01xx` style phone numbers in tests, docs and screenshots. Never commit a real key, number, contact id or address. A test that needs a webhook signing secret builds it at run time.

## Screenshots

Take them from `npm run demo`, never from a live app. Each one is 16:10 at 2880 by 1800, light theme, a deliberate crop of one region, and under 350 KB. `AGENTS.md` has the full rule.

## Pull requests

- Make one change per pull request.
- Explain why the change is needed, not only what it does.
- Keep the existing style: strict TypeScript, single quotes, no comments unless they record a decision, and plain wording in docs and UI text.

## Reporting security issues

Open a private security advisory on GitHub. Do not file a public issue that contains credentials or phone numbers.
