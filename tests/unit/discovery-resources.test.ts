import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config.js';
import { DISCOVERY_CACHE_MS, mountDiscovery } from '../../src/discovery-resources.js';
import { createLogger } from '../../src/logger.js';

const SOURCE = 'https://chat.sperax.io/api/x402-discovery/resources';
const KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';

const page = (offset = 0) => ({
  x402Version: 1,
  items: [
    {
      resource: 'https://chat.sperax.io/api/x402/markets',
      type: 'http',
      x402Version: 1,
      accepts: [{ scheme: 'exact', network: 'base', maxAmountRequired: '1000' }],
      lastUpdated: '2026-12-08T00:00:00.000Z',
    },
  ],
  pagination: { limit: 100, offset, total: 1 },
});

function mount(fetchImpl: typeof fetch, clock = { t: 0 }) {
  const app = new Hono();
  mountDiscovery(app, { sourceUrl: SOURCE, log: createLogger('error'), fetch: fetchImpl, now: () => clock.t });
  return app;
}

const ok = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

describe('GET /discovery/resources', () => {
  it('relays the source page, forwarding only limit and offset', async () => {
    const fetchImpl = vi.fn(async () => ok(page(5)));
    const res = await mount(fetchImpl as unknown as typeof fetch).request(
      '/discovery/resources?limit=50&offset=5&url=http://evil.example',
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(page(5));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect((fetchImpl.mock.calls[0] as unknown[])[0]).toBe(`${SOURCE}?limit=50&offset=5`);
  });

  it('serves a page from cache until it expires', async () => {
    const clock = { t: 0 };
    const fetchImpl = vi.fn(async () => ok(page()));
    const app = mount(fetchImpl as unknown as typeof fetch, clock);
    await app.request('/discovery/resources');
    await app.request('/discovery/resources');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    clock.t += DISCOVERY_CACHE_MS + 1;
    await app.request('/discovery/resources');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('keeps serving the last good page when the source fails', async () => {
    const clock = { t: 0 };
    const fetchImpl = vi.fn(async () => ok(page()));
    const app = mount(fetchImpl as unknown as typeof fetch, clock);
    await app.request('/discovery/resources');
    clock.t += DISCOVERY_CACHE_MS + 1;
    fetchImpl.mockImplementation(async () => new Response('down', { status: 503 }));
    const res = await app.request('/discovery/resources');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(page());
  });

  it('answers 503 with Retry-After, never an empty list, when there is nothing to serve', async () => {
    const res = await mount((async () => new Response('down', { status: 502 })) as unknown as typeof fetch).request(
      '/discovery/resources',
    );
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('60');
    expect((await res.json()).error).toMatch(/^discovery_unavailable/);
  });

  it('refuses to relay a body without the v1 list shape', async () => {
    const res = await mount((async () => ok({ items: 'nope' })) as unknown as typeof fetch).request('/discovery/resources');
    expect(res.status).toBe(503);
  });
});

describe('DISCOVERY_SOURCE_URL', () => {
  const base = { FACILITATOR_PRIVATE_KEY: KEY };
  it('defaults to the chat.sperax.io catalog', () => {
    expect(loadConfig(base).discoverySourceUrl).toBe(SOURCE);
  });
  it('is off when set empty', () => {
    expect(loadConfig({ ...base, DISCOVERY_SOURCE_URL: '' }).discoverySourceUrl).toBeUndefined();
  });
  it('rejects a value that is not a URL', () => {
    expect(() => loadConfig({ ...base, DISCOVERY_SOURCE_URL: 'not a url' })).toThrow(/DISCOVERY_SOURCE_URL/);
  });
});
