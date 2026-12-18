import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

// npm run simulate: drives the control routes of the offline mock of Sent while the demo or `npm run mock:sent` is running.
// The mock stores the message and posts the signed webhook to the app, the way Sent would. Nothing reaches a phone.

export const USAGE = `Usage:
  npm run simulate -- inbound <phone> <text> [--channel sms|mms|whatsapp|rcs] [--duplicate]
  npm run simulate -- status <messageId> <status> [--reason-code <code>] [--reason <text>]
  npm run simulate -- optout <phone>
  npm run simulate -- optin <phone>

  inbound   The contact writes to your number. The mock posts message.received to the app.
  status    Moves a message of the mock to QUEUED, ROUTED, SENT, DELIVERED, READ, FAILED, BLOCKED, FILTERED or CANCELLED and posts the event.
  optout    The contact sends STOP. The mock posts message.received and contact.opt_out.
  optin     The contact sends START. The mock posts message.received and contact.opt_in.
  --channel    Channel of the inbound message, default sms.
  --duplicate  Posts every webhook of the inbound message twice, as a retry would.
  --mock       Address of the mock, default SENT_BASE_URL or http://127.0.0.1:4010.

Phone numbers are in E.164 form, for example +12125550123.`;

export interface RunDeps {
  fetch?: typeof fetch;
  log?: (line: string) => void;
  error?: (line: string) => void;
}

const FLAGS = {
  channel: { type: 'string' },
  duplicate: { type: 'boolean' },
  'reason-code': { type: 'string' },
  reason: { type: 'string' },
  mock: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} as const;

export async function run(argv: string[], env: Record<string, string | undefined>, deps: RunDeps = {}): Promise<number> {
  const log = deps.log ?? console.log;
  const error = deps.error ?? console.error;
  const request = deps.fetch ?? fetch;
  let parsed: ReturnType<typeof parseArgs<{ options: typeof FLAGS; allowPositionals: true }>>;
  try {
    parsed = parseArgs({ args: argv, options: FLAGS, allowPositionals: true });
  } catch (err) {
    error(`${err instanceof Error ? err.message : String(err)}\n\n${USAGE}`);
    return 1;
  }
  const { values, positionals } = parsed;
  const [command, first, second] = positionals;
  if (values.help || !command) {
    log(USAGE);
    return values.help ? 0 : 1;
  }

  let route: string;
  let body: Record<string, unknown>;
  if (command === 'inbound' && first && second !== undefined) {
    route = '/__mock/inbound';
    body = { from: first, text: second, channel: values.channel ?? 'sms', duplicate: values.duplicate === true };
  } else if (command === 'status' && first && second) {
    route = '/__mock/status';
    body = { messageId: first, status: second, reasonCode: values['reason-code'], reason: values.reason };
  } else if ((command === 'optout' || command === 'optin') && first) {
    route = '/__mock/inbound';
    body = { from: first, text: command === 'optout' ? 'STOP' : 'START', channel: values.channel ?? 'sms' };
  } else {
    error(USAGE);
    return 1;
  }

  const mock = (values.mock ?? env.SENT_BASE_URL ?? 'http://127.0.0.1:4010').replace(/\/+$/, '');
  try {
    const response = await request(`${mock}${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const result = (await response.json()) as Record<string, unknown>;
    log(JSON.stringify(result));
    return response.ok && typeof result.error !== 'string' ? 0 : 1;
  } catch (err) {
    error(`Could not reach the mock at ${mock}. Is "npm run demo" or "npm run mock:sent" running, and is SENT_BASE_URL its address? ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await run(process.argv.slice(2), process.env));
}
