import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';

const KEY = `0x${'11'.repeat(32)}`;

describe('loadConfig defaults', () => {
  it('turns the default Arbitrum RPC into a list of URLs', () => {
    const cfg = loadConfig({ FACILITATOR_PRIVATE_KEY: KEY });
    expect(cfg.networks).toHaveLength(1);
    expect(cfg.networks[0].rpcUrls).toEqual(['https://arb1.arbitrum.io/rpc']);
  });

  it('turns the default Base RPC into a list of URLs when Base is enabled', () => {
    const cfg = loadConfig({ FACILITATOR_PRIVATE_KEY: KEY, ENABLE_BASE: 'true' });
    const base = cfg.networks.find((n) => n.network !== cfg.networks[0].network);
    expect(base?.rpcUrls).toEqual(['https://mainnet.base.org']);
  });

  it('splits comma separated RPC URLs in order', () => {
    const cfg = loadConfig({
      FACILITATOR_PRIVATE_KEY: KEY,
      ARBITRUM_RPC_URL: 'https://a.example/rpc, https://b.example/rpc',
    });
    expect(cfg.networks[0].rpcUrls).toEqual(['https://a.example/rpc', 'https://b.example/rpc']);
  });

  it('rejects a malformed private key', () => {
    expect(() => loadConfig({ FACILITATOR_PRIVATE_KEY: '0x1234' })).toThrow(/FACILITATOR_PRIVATE_KEY/);
  });
});
