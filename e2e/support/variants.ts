import { type ChildProcess, spawn } from 'node:child_process';

export interface Variant {
  baseUrl: string;
  mockUrl: string | null;
  stop(): Promise<void>;
}

const ROOT = new URL('../..', import.meta.url).pathname;

// Starts a copy of the app with settings of its own, from support/variant.ts, and waits for it to answer.
export async function startVariant(options: { apiKey?: string; mock?: boolean; webhookSecret?: boolean; publicUrl?: boolean; sessionSecret?: string }): Promise<Variant> {
  const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'e2e/support/variant.ts', JSON.stringify(options)], { cwd: ROOT, env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  const ready = await new Promise<{ app: string; mock: string | null }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`The variant app did not start in time. Output: ${output.slice(-500)}`)), 150_000);
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      const found = /READY (\{.*\})/.exec(output);
      if (found) {
        clearTimeout(timer);
        resolve(JSON.parse(found[1] as string));
      }
    };
    child.stdout?.on('data', read);
    child.stderr?.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`The variant app stopped with code ${code}. Output: ${output.slice(-500)}`));
    });
  });
  return {
    baseUrl: ready.app,
    mockUrl: ready.mock,
    async stop() {
      if (child.exitCode !== null) return;
      const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
      child.kill('SIGTERM');
      await exited;
    },
  };
}
