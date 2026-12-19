import type { Character } from '@/types/character';
import type { StorySummaryWithLike } from '@/types/story';

export interface ServerCatalogResult<T> {
  items: T[] | null;
  error: string | null;
}

interface SsrCatalogLoader {
  getPublicCharacters?: () => Promise<Character[]>;
  getPublicStories?: () => Promise<StorySummaryWithLike[]>;
}

const DEFAULT_SSR_TIMEOUT_MS = 2500;

function getSsrLoader(): SsrCatalogLoader | undefined {
  const g = globalThis as typeof globalThis & {
    __CAI_SSR_CATALOG_LOADER__?: SsrCatalogLoader;
  };
  return g.__CAI_SSR_CATALOG_LOADER__;
}

function resolveBackendBaseUrl(): string {
  const raw = (process.env.BACKEND_URL || `http://127.0.0.1:${process.env.PORT || 3000}`).trim();
  let end = raw.length;
  while (end > 0 && raw.charCodeAt(end - 1) === 47) end--;
  return raw.slice(0, end);
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        if (typeof timer === 'object' && timer && 'unref' in timer && typeof timer.unref === 'function') {
          timer.unref();
        }
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function fetchPublicCharactersServer(
  timeoutMs = DEFAULT_SSR_TIMEOUT_MS
): Promise<ServerCatalogResult<Character>> {
  try {
    const loader = getSsrLoader();
    if (loader && typeof loader.getPublicCharacters === 'function') {
      const data = await withTimeout(
        loader.getPublicCharacters(),
        timeoutMs,
        'SSR public characters query'
      );
      return {
        items: Array.isArray(data) ? data : [],
        error: null,
      };
    }

    const res = await fetch(`${resolveBackendBaseUrl()}/api/characters?sort=popular`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    return {
      items: Array.isArray(data) ? (data as Character[]) : [],
      error: null,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Could not load characters.';
    return {
      items: null,
      error: message,
    };
  }
}

export async function fetchPublicStoriesServer(
  timeoutMs = DEFAULT_SSR_TIMEOUT_MS
): Promise<ServerCatalogResult<StorySummaryWithLike>> {
  try {
    const loader = getSsrLoader();
    if (loader && typeof loader.getPublicStories === 'function') {
      const data = await withTimeout(
        loader.getPublicStories(),
        timeoutMs,
        'SSR public stories query'
      );
      return {
        items: Array.isArray(data) ? data : [],
        error: null,
      };
    }

    const res = await fetch(`${resolveBackendBaseUrl()}/api/stories`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    const stories = Array.isArray(data?.stories) ? (data.stories as StorySummaryWithLike[]) : [];
    return {
      items: stories,
      error: null,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Could not load story worlds.';
    return {
      items: null,
      error: message,
    };
  }
}
