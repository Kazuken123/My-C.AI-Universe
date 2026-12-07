import { GoogleGenAI } from '@google/genai';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Builds GoogleGenAI constructor options from the environment.
 *
 * GEMINI_BASE_URL (optional) points the SDK at a relay (see gemini-relay/)
 * instead of generativelanguage.googleapis.com. Used when the host's outbound
 * IP is rejected by Google with "User location is not supported".
 * GEMINI_RELAY_SECRET is sent as x-relay-secret so the relay is not an open proxy.
 */
export function resolveGeminiClientOptions(env = process.env) {
  const apiKey = env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY not configured');

  const rawBaseUrl = (env.GEMINI_BASE_URL || '').trim();
  if (!rawBaseUrl) return { apiKey };

  let url;
  try {
    url = new URL(rawBaseUrl);
  } catch {
    throw new Error('GEMINI_BASE_URL is not a valid URL');
  }
  const isLocal = LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocal)) {
    throw new Error('GEMINI_BASE_URL must use https (http is only allowed for localhost)');
  }

  const httpOptions = { baseUrl: rawBaseUrl.replace(/\/+$/, '') };
  const secret = (env.GEMINI_RELAY_SECRET || '').trim();
  if (secret) httpOptions.headers = { 'x-relay-secret': secret };
  return { apiKey, httpOptions };
}

export function createGeminiClient(env = process.env) {
  return new GoogleGenAI(resolveGeminiClientOptions(env));
}
