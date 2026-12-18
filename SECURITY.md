# Security policy

## Reporting a vulnerability

Report security problems privately through the repository's Security tab, using "Report a vulnerability". Do not open a public issue. The maintainers answer within a few days.

## What is checked automatically

- Dependabot opens pull requests for outdated and vulnerable npm packages, GitHub Actions and the Docker base image every week.
- `npm audit` runs in CI and fails the build on a high or critical advisory.
- A dependency review runs on every pull request and fails it when a new package carries a high severity advisory.
- CodeQL scans the TypeScript and JavaScript code on every push and every week. The `tests/` folder is excluded.
- GitHub secret scanning and push protection block commits that contain API keys or signing secrets. A test fails when a `whsec_` literal appears in the tree.
- Biome lints for common bugs and unsafe patterns. The prose check rejects dashes, stock phrases and placeholder names.

## Secrets

The app reads every secret from environment variables: `SENT_DM_API_KEY`, `SENT_DM_WEBHOOK_SECRET`, `ADMIN_PASSWORD`, `SESSION_SECRET` and the database URL. Never commit `.env`. If a key is exposed, rotate it in the Sent dashboard first and then update the environment. Changing `SESSION_SECRET` signs everyone out. `SENT_DM_WEBHOOK_SECRET` accepts several secrets separated by commas, so a webhook secret can be rotated without dropping deliveries.

The Sent organization key stays on the server. It is never sent to the browser, never logged and never stored in the database. Passwords are stored as scrypt hashes. A session cookie is signed, HttpOnly and carries no data about the contact or the account.

## What the app does and does not protect

Everyone who can sign in can read every thread of the account the key belongs to, and an agent can reply to any of them. Text from contacts is stored and shown as text, never as HTML. [docs/security.md](docs/security.md) lists each protection with the file that enforces it, and what is not covered: no two factor sign in, no audit trail, no Content Security Policy, and rate limits that are kept per process. Reports about a gap in what that page says is covered are in scope for this policy.
