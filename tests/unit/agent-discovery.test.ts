import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LLMS_TXT } from '../../src/agent-discovery.js';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { createFacilitator } from '../../src/facilitator.js';
import { createLogger } from '../../src/logger.js';

// Public Anvil development key.
const KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';

function build() {
  const config = loadConfig({ FACILITATOR_PRIVATE_KEY: KEY, ARBITRUM_RPC_URL: 'http://127.0.0.1:9' });
  const log = createLogger('error');
  return createApp(createFacilitator(config, log), config, log);
}

describe('agent discovery', () => {
  it('serves the same llms.txt as the repo root', () => {
    expect(LLMS_TXT).toBe(readFileSync(new URL('../../llms.txt', import.meta.url), 'utf8'));
  });

  it('serves llms.txt at /llms.txt and /.well-known/llms.txt', async () => {
    for (const path of ['/llms.txt', '/.well-known/llms.txt']) {
      const res = await build().request(path);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toMatch(/text\/plain/);
      expect(await res.text()).toBe(LLMS_TXT);
    }
  });

  it('serves robots.txt that keeps crawlers off the payment endpoints', async () => {
    const body = await (await build().request('/robots.txt')).text();
    expect(body).toMatch(/Disallow: \/verify/);
    expect(body).toMatch(/Disallow: \/settle/);
  });
});
