export const DEFAULT_SITE_ORIGIN = 'https://my-c-ai-universe.onrender.com';

export function resolveSiteOrigin(...candidates) {
  for (const candidate of candidates) {
    if (!candidate?.trim()) continue;
    try {
      const url = new URL(candidate.trim());
      if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) {
        return url.origin;
      }
    } catch {
      // Continue to the next deployment setting.
    }
  }
  return DEFAULT_SITE_ORIGIN;
}
