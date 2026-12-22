import { DEMO_PASSPHRASE } from '../../scripts/demo-traffic';
import { MOCK_API_KEY } from '../../scripts/mock-sent';

// The ports of the offline demo the suite starts. They are fixed so a person can open the same address while a test runs.
export const APP_PORT = Number(process.env.E2E_APP_PORT ?? 3711);
export const MOCK_PORT = Number(process.env.E2E_MOCK_PORT ?? 4711);
export const BASE_URL = `http://127.0.0.1:${APP_PORT}`;
export const MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`;

// E2E_TIMEOUT_FACTOR multiplies every timeout of the suite, for a machine that is busy with other work. CI leaves it at 1.
export const FACTOR = Number(process.env.E2E_TIMEOUT_FACTOR ?? 1);
// The options of an assertion that is allowed `ms` milliseconds.
export const within = (ms: number) => ({ timeout: ms * FACTOR });

export const PASSPHRASE = DEMO_PASSPHRASE;
export { MOCK_API_KEY };

// The staff of the demo. Their sessions are made once by auth.setup.ts. No test changes their password, role or state.
export const SEEDED = ['admin', 'ana', 'ben', 'chen'] as const;
export type Seeded = (typeof SEEDED)[number];
export const DISPLAY: Record<Seeded, string> = { admin: 'Admin', ana: 'Ana', ben: 'Ben', chen: 'Chen' };

export const authFile = (name: string) => new URL(`../.auth/${name}.json`, import.meta.url).pathname;

// The conversations the demo imports, by what is special about each.
export const THREAD = {
  daniel: { name: 'Daniel Okafor', phone: '+12125550103' },
  priya: { name: 'Priya Raman', phone: '+12125550104' },
  tom: { name: 'Tom Becker', phone: '+12125550105' },
  grace: { name: 'Grace Chen', phone: '+12125550106' },
  luis: { name: 'Luis Herrera', phone: '+12125550107' },
  aisha: { name: 'Aisha Bello', phone: '+12125550108' },
  ken: { name: 'Ken Watanabe', phone: '+12125550109' },
  sofia: { name: 'Sofia Rossi', phone: '+12125550110' },
  noah: { name: 'Noah Adams', phone: '+12125550111' },
  elena: { name: 'Elena Petrova', phone: '+12125550112' },
  maria: { name: 'Maria Lopez', phone: '+12125550102' },
} as const;
