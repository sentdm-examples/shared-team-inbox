import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { AppApi } from '../support/api';
import { authFile, SEEDED } from '../support/env';
import { test as setup } from '../support/test';

// One signed in session for each staff account of the demo, made through the sign in API, saved for the other projects.
for (const name of SEEDED) {
  setup(`sign in as ${name}`, async ({ playwright }) => {
    mkdirSync(dirname(authFile(name)), { recursive: true });
    const api = await AppApi.signIn(playwright, name);
    await api.request.storageState({ path: authFile(name) });
    await api.dispose();
  });
}
