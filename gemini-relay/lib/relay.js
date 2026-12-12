import { timingSafeEqual } from 'node:crypto';

export const UPSTREAM_ORIGIN = 'https://generativelanguage.googleapis.com';

const ALLOWED_PATH = /^\/(v1|v1beta|v1alpha)\//;
const ALLOWED_METHODS = new Set(['GET', 'POST']);
const FORWARD_REQUEST_HEADERS = ['content-type', 'accept', 'x-goog-api-key', 'x-goog-api-client'];
// fetch() already decoded the body, so these would describe the wrong bytes.
const DROP_RESPONSE_HEADERS = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'connection']);

function json(status, message) {
  return new Response(JSON.stringify({ error: { code: status, message } }), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function secretMatches(given, expected) {
  const a = Buffer.from(given || '');
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Forwards a Gemini Developer API request to Google from this function's region.
 * Path comes from the `__path` query param (set by the vercel.json rewrite) or the URL path.
 */
export async function handleRelay(request, { secret, fetchImpl = fetch, upstream = UPSTREAM_ORIGIN, timeoutMs = 55000 } = {}) {
  if (!secret) return json(500, 'Relay is not configured (RELAY_SECRET missing)');
  if (!secretMatches(request.headers.get('x-relay-secret'), secret)) return json(401, 'Unauthorized');
  if (!ALLOWED_METHODS.has(request.method)) return json(405, 'Method not allowed');

  const incoming = new URL(request.url);
  const rewrittenPath = incoming.searchParams.get('__path');
  for (const internalParam of ['__path', '__ver', '__rest']) {
    incoming.searchParams.delete(internalParam);
  }
  const path = rewrittenPath != null ? '/' + rewrittenPath.replace(/^\/+/, '') : incoming.pathname;
  if (!ALLOWED_PATH.test(path)) return json(404, 'Not found');

  const query = incoming.searchParams.toString();
  const target = upstream + path + (query ? '?' + query : '');

  const headers = new Headers();
  for (const name of FORWARD_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  const effectiveTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 55000;
  const timeoutSignal = AbortSignal.timeout(effectiveTimeoutMs);
  const signal = request.signal ? AbortSignal.any([request.signal, timeoutSignal]) : timeoutSignal;

  let upstreamResponse;
  try {
    upstreamResponse = await fetchImpl(target, {
      method: request.method,
      headers,
      body: request.method === 'GET' ? undefined : await request.arrayBuffer(),
      signal
    });
  } catch (err) {
    if (timeoutSignal.aborted || (!request.signal?.aborted && err?.name === 'TimeoutError')) {
      return json(504, 'Upstream request timed out');
    }
    return json(502, 'Upstream request failed');
  }

  const responseHeaders = new Headers();
  upstreamResponse.headers.forEach((value, name) => {
    if (!DROP_RESPONSE_HEADERS.has(name.toLowerCase())) responseHeaders.set(name, value);
  });
  return new Response(upstreamResponse.body, { status: upstreamResponse.status, headers: responseHeaders });
}
