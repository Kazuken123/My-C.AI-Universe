import { handleRelay } from '../lib/relay.js';

const relay = request => handleRelay(request, { secret: process.env.RELAY_SECRET || '' });

export const GET = relay;
export const POST = relay;
export const PUT = relay;
export const DELETE = relay;
export const PATCH = relay;
