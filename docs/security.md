# Security

What the app protects, where each protection lives, and what it does not cover. Every line can be checked in the file named.

## Who can see what

Everyone who signs in can read every thread of the account the API key belongs to, and can reply to any of them. There are two roles. An admin can also add and change people and read the setup page. This is a small team tool, not a system with per thread permissions.

## Signing in

- Passwords are 10 to 200 characters and are stored as scrypt hashes with a random 16 byte salt (`src/passwords.ts`, N=16384, r=8, p=1). The cost is part of the stored text, so it can be raised later. When a user name does not exist, a decoy hash is checked so the time taken does not tell a real name from a wrong one.
- A session is a cookie named `inbox_session` holding `userId.expires.tokenVersion.signature` (`src/sessions.ts`). The signature is HMAC-SHA256 with `SESSION_SECRET`, with a domain prefix, compared in constant time. The cookie is HttpOnly, SameSite=Lax, Path=/, Secure when the request came over https, and lasts 12 hours.
- Every request checks the cookie and then the database: the user must exist, be active, and have the same token version as the cookie. Changing a password or deactivating a person raises the token version, which ends all of their sessions at once. A person who changes their own password gets a new cookie for the browser they used.
- The first admin is created from `ADMIN_USERNAME` and `ADMIN_PASSWORD` when the users table is empty. Startup warns when the password is shorter than 12 characters, and refuses the placeholder values of `.env.example`.

### Sign in limits

`src/api.ts` counts failed attempts in three fixed 5 minute windows: 10 per client address, 5 per user name, 100 overall. An attempt is counted before the password is compared, and a success takes it back, so a burst of parallel guesses cannot slip past counters that are still low. Over a limit the answer is 429 with `Retry-After`. The address is read from `X-Forwarded-For` only when `TRUST_PROXY` is a positive number, counting that many proxies from the right. Entries further left are client controlled and are never used. Without `TRUST_PROXY` the address is unknown and only the name and overall limits apply. The counters live in memory, so they are per process and reset on restart.

## Requests

- Route table: every route of the JSON API is listed in `src/api.ts` with `public`, `staff` or `admin`. The dispatcher checks it before any handler runs, and `tests/api.test.ts` walks the table and proves every non public route refuses an anonymous request.
- CSRF: a request that is not a GET must have the content type `application/json` (otherwise 415) and, when the browser sends an `Origin`, it must match the site (otherwise 403). The cookie is SameSite=Lax. Server pages decide what to render from the same session check.
- Bodies are limited to 100,000 bytes. The limit is applied while streaming, so a chunked body is never held whole.
- Answers carry `Cache-Control: no-store`.
- `next.config.ts` adds `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin` and a `Permissions-Policy` that turns off camera, microphone and geolocation, and removes `X-Powered-By`.

## Verifying what Sent sends

- The signature covers the raw bytes of the body: `v1,` plus the base64 HMAC-SHA256 of `webhook-id.webhook-timestamp.body` with the decoded signing secret (`src/signature.ts`). The body is never decoded and encoded again before the check. The comparison is constant time.
- The timestamp must be within 5 minutes of the clock, so a captured request is useless later. Several secrets can be configured at once, so a secret can be rotated without dropping deliveries.
- Dedupe: the `webhook-id` is claimed in the same transaction as the writes the event causes (`src/webhook.ts`). A repeat is acknowledged and not applied twice. Claims are kept 30 days.
- Account attribution: an event is applied only when `payload.account_id` equals this inbox's account. Events of another account, or with none, are kept in a short list of 500 and never applied. The signature proves the event came from Sent, not that it belongs to you, so this check is separate.
- Without `SENT_DM_WEBHOOK_SECRET` the endpoint answers 503 and applies nothing.

## Text from contacts

A contact's message is untrusted. `cleanText` in `src/sent.ts` removes control characters other than tab and line breaks, zero width characters, line and paragraph separators and the bidirectional overrides, before the text is stored. The browser shows it as React text, which escapes it. The code has no `dangerouslySetInnerHTML`, and the demo data includes a message full of HTML so the behavior is visible. Notes and labels written by staff are shown the same way.

## Secrets

- `SENT_DM_API_KEY` and `SESSION_SECRET` are read from the environment. The key is used only in `src/sent.ts`. No route returns it, the setup page says only whether it is set, and the app does not log it.
- `.env.example` uses placeholders that start with `change-me`, and startup refuses them for `ADMIN_PASSWORD` and `SESSION_SECRET`. A test fails when a `whsec_` literal appears in the repository.
- Changing `SESSION_SECRET` signs everyone out.
- Webhook bodies of events that were not applied are stored for the setup page, up to 20,000 characters each. They can contain another account's message text. They are never shown whole: the page lists the time, event, account and reason.

## What is not covered

- No two factor sign in and no single sign on.
- No audit trail: the app does not record who read a thread, and a note or a reply is the only trace of a person's action.
- No Content Security Policy. React escaping and the absence of raw HTML are the protection against script injection, not a policy header.
- Rate limits are kept per process, in memory.
- Logging out clears the cookie in that browser. It does not revoke the cookie on the server, so a stolen cookie works until it expires (12 hours) or until the person's password changes or the account is deactivated.
- The webhook endpoint is public. Its defense is the signature, the replay window and the body limit, not an address list.
- No real attack was run against a deployed instance. The tests cover the code paths named above.

## Dependencies and reporting

Dependabot, `npm audit`, dependency review and CodeQL run on the repository, as [SECURITY.md](../SECURITY.md) lists. Report a problem privately, as that file says.
