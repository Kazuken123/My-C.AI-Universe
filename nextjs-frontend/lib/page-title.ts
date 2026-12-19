export const APP_TITLE_NAME = 'My C.AI Universe';
export const APP_TITLE_SEPARATOR = ' · ';
export const APP_TITLE_TEMPLATE = `%s${APP_TITLE_SEPARATOR}${APP_TITLE_NAME}`;

const SUFFIX = `${APP_TITLE_SEPARATOR}${APP_TITLE_NAME}`;

function normalizeSegment(value?: string | null): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function formatPageTitle(
  pageTitle?: string | null,
  fallback?: string,
): string {
  const candidate = normalizeSegment(pageTitle) || normalizeSegment(fallback);
  if (!candidate || candidate === APP_TITLE_NAME) {
    return APP_TITLE_NAME;
  }
  if (candidate.endsWith(SUFFIX)) {
    return candidate;
  }
  return `${candidate}${SUFFIX}`;
}
