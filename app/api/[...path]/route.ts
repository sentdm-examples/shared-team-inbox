import { handle } from '@/src/next-handler';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
// A reply waits for Sent to accept the send. Sent answers in a second or two, and a read of several pages can take longer.
export const maxDuration = 30;

const api = handle('api');
export const GET = api;
export const POST = api;
export const PATCH = api;
export const DELETE = api;
