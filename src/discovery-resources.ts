/**
 * GET /discovery/resources: the facilitator discovery list.
 *
 * x402scan and every crawler built on the `x402` npm package call
 * `useFacilitator(config).list()`, which fetches
 * `${facilitatorUrl}/discovery/resources?limit=&offset=` and reads the legacy v1
 * `ListDiscoveryResourcesResponse` ({ x402Version: 1, items, pagination }).
 *
 * This service settles payments; it does not own a catalog. The sellers that
 * settle through it do, so the list is forwarded from DISCOVERY_SOURCE_URL
 * (chat.sperax.io by default), which prices every resource exactly as its 402
 * does. Responses are cached per page for a few minutes, and a page that does
 * not have the v1 shape is refused rather than relayed.
 */
import type { Context, Hono } from 'hono';
import { errorText } from './redact.js';
import type { Logger } from './logger.js';

export const DISCOVERY_CACHE_MS = 5 * 60_000;
export const DISCOVERY_TIMEOUT_MS = 10_000;
const MAX_CACHED_PAGES = 64;

interface ListResponse {
  x402Version: 1;
  items: unknown[];
  pagination: { limit: number; offset: number; total: number };
}

function isListResponse(body: unknown): body is ListResponse {
  if (!body || typeof body !== 'object') return false;
  const b = body as Record<string, unknown>;
  const p = b.pagination as Record<string, unknown> | undefined;
  return (
    b.x402Version === 1 &&
    Array.isArray(b.items) &&
    !!p &&
    [p.limit, p.offset, p.total].every((n) => typeof n === 'number' && Number.isFinite(n))
  );
}

/** Only the two paging parameters are forwarded; anything else is dropped. */
function pageQuery(c: Context): string {
  const out = new URLSearchParams();
  for (const name of ['limit', 'offset']) {
    const value = c.req.query(name);
    if (value !== undefined && /^\d{1,6}$/.test(value)) out.set(name, value);
  }
  const query = out.toString();
  return query ? `?${query}` : '';
}

export interface DiscoveryOptions {
  sourceUrl: string;
  log: Logger;
  fetch?: typeof fetch;
  now?: () => number;
}

export function mountDiscovery(app: Hono, options: DiscoveryOptions): void {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const cache = new Map<string, { body: ListResponse; expiresAt: number }>();

  app.get('/discovery/resources', async (c) => {
    const query = pageQuery(c);
    const cached = cache.get(query);
    if (cached && cached.expiresAt > now()) {
      c.header('Cache-Control', 'public, max-age=300');
      return c.json(cached.body);
    }
    try {
      const res = await doFetch(`${options.sourceUrl}${query}`, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`catalog source answered ${res.status}`);
      const body: unknown = await res.json();
      if (!isListResponse(body)) throw new Error('catalog source returned a body without the v1 list shape');
      if (cache.size >= MAX_CACHED_PAGES) cache.delete(cache.keys().next().value!);
      cache.set(query, { body, expiresAt: now() + DISCOVERY_CACHE_MS });
      c.header('Cache-Control', 'public, max-age=300');
      return c.json(body);
    } catch (err) {
      // A stale page beats an error: crawlers drop listings they cannot fetch.
      if (cached) {
        c.header('Cache-Control', 'no-cache');
        return c.json(cached.body);
      }
      options.log.warn('discovery catalog unavailable', { error: errorText(err) });
      c.header('Retry-After', '60');
      return c.json({ error: 'discovery_unavailable: the resource catalog could not be fetched, retry shortly' }, 503);
    }
  });
}
