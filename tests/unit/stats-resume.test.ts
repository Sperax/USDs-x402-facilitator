import { encodeAbiParameters, encodeEventTopics, erc20Abi, type PublicClient } from 'viem';
import { describe, expect, it } from 'vitest';
import { createLogger } from '../../src/logger.js';
import { RemoteStats, SettlementIndex, type SettlementIndexState, type SettlementStats } from '../../src/stats.js';

const FROM = 1_000n;
const HEAD = 1_100n;
const log = createLogger('error');
const hex = (n: number, bytes: number) => `0x${n.toString(16).padStart(bytes * 2, '0')}` as `0x${string}`;
const payTo = hex(0xabc, 20);

/** A chain with one settlement in each of `blocks` (two in the last). Counts every RPC call. */
function chain(blocks: number[], failingReads = 0) {
  const settled = blocks.map((b) => ({ block: b, tx: hex(b, 32) }));
  settled.push({ block: blocks[blocks.length - 1], tx: hex(0xffff, 32) });
  const state = { calls: 0 };
  const client = {
    getBlockNumber: async () => (state.calls++, HEAD + 5n),
    getLogs: async (args: { blockHash?: string; fromBlock?: bigint; toBlock?: bigint }) => {
      state.calls++;
      if (args.blockHash) {
        if (failingReads-- > 0) throw new Error('failed to get logs');
        return settled
          .filter((s) => hex(s.block, 32) === args.blockHash)
          .map((s) => ({
            transactionHash: s.tx,
            topics: encodeEventTopics({ abi: erc20Abi, eventName: 'Transfer', args: { from: `0x${s.tx.slice(-40)}`, to: payTo } }),
            data: encodeAbiParameters([{ type: 'uint256' }], [10n]),
          }));
      }
      return settled
        .filter((s) => BigInt(s.block) >= args.fromBlock! && BigInt(s.block) <= args.toBlock!)
        .map((s) => ({ transactionHash: s.tx, blockHash: hex(s.block, 32), blockNumber: BigInt(s.block) }));
    },
  } as unknown as PublicClient;
  return { client, state };
}

function memoryStore() {
  let saved: string | undefined;
  return {
    load: async () => (saved ? (JSON.parse(saved) as SettlementIndexState) : undefined),
    save: async (state: SettlementIndexState) => void (saved = JSON.stringify(state)),
  };
}

describe('SettlementIndex with a call budget and a store', () => {
  it('counts each settlement once across budgeted runs and restarts', async () => {
    const { client, state } = chain([1010, 1020, 1030, 1040, 1050, 1060, 1070]);
    const store = memoryStore();
    let runs = 0;
    let index: SettlementIndex;
    do {
      // A new instance every run: only the store carries progress.
      index = new SettlementIndex(client, FROM, log, { store, maxCallsPerRefresh: 4 });
      const before = state.calls;
      await index.refresh();
      expect(state.calls - before).toBeLessThanOrEqual(4);
      runs++;
    } while (!index.caughtUp && runs < 20);

    expect(runs).toBe(4);
    expect(index.snapshot()).toMatchObject({ settlements: 8, volume: '80', uniquePayers: 8, uniquePayees: 1, scannedToBlock: '1100' });
    expect(new Set(index.snapshot().recent.map((r) => r.transaction)).size).toBe(8);
  });

  it('retries a block whose transfers fail to load instead of losing its settlements', async () => {
    const index = new SettlementIndex(chain([1010, 1020], 2).client, FROM, log);
    await index.refresh();
    expect(index.snapshot()).toMatchObject({ settlements: 3, volume: '30' });
  });

  it('ignores progress saved for a different start block', async () => {
    const store = memoryStore();
    await new SettlementIndex(chain([1010]).client, FROM, log, { store }).refresh();
    const moved = new SettlementIndex(chain([1020]).client, FROM + 5n, log, { store });
    await moved.refresh();
    expect(moved.snapshot()).toMatchObject({ settlements: 2, fromBlock: '1005' });
  });
});

describe('RemoteStats', () => {
  const body = { settlements: 3, recent: [] } as unknown as SettlementStats;

  it('serves the remote stats and keeps the last good copy between reads', async () => {
    let calls = 0;
    const stats = new RemoteStats('https://stats.example/stats', async () => (calls++, Response.json(body)));
    expect(stats.snapshot()).toBeUndefined();
    await stats.refresh();
    await stats.refresh();
    expect(calls).toBe(1);
    expect(stats.snapshot()).toEqual(body);
  });

  it('reports a failing or malformed source', async () => {
    const down = new RemoteStats('https://stats.example/stats', async () => new Response('', { status: 503 }));
    await expect(down.refresh()).rejects.toThrow(/503/);
    const odd = new RemoteStats('https://stats.example/stats', async () => Response.json({ hello: 1 }));
    await expect(odd.refresh()).rejects.toThrow(/unexpected/);
    expect(odd.snapshot()).toBeUndefined();
  });
});
