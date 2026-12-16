/**
 * The settlement index as its own Worker. It scans Arbitrum One for USDs
 * payments settled over x402 and serves the totals at GET /stats. It holds no
 * key, so it can run in a different Cloudflare account from the facilitator,
 * which reads it through STATS_SOURCE_URL.
 *
 * Each run stays under the Workers Free limit of 50 subrequests and saves its
 * progress; an alarm starts the next run while the index is behind the chain.
 */
import { DurableObject } from 'cloudflare:workers';
import { createPublicClient, http, type PublicClient } from 'viem';
import { arbitrum } from 'viem/chains';
import { createLogger } from '../src/logger.js';
import { errorText } from '../src/redact.js';
import { SettlementIndex, type SettlementIndexState } from '../src/stats.js';
import { consoleSink } from './console-sink.js';

interface Env {
  STATS: DurableObjectNamespace<StatsIndex>;
  STATS_RPC_URL: string;
  STATS_FROM_BLOCK: string;
  STATS_MAX_CHUNK: string;
}

// Change the key to rescan from STATS_FROM_BLOCK, for example after a change to what counts.
const STATE_KEY = 'index-v2';
const MAX_CALLS_PER_RUN = 40;
const CATCH_UP_DELAY_MS = 15_000;
const ERROR_RETRY_DELAY_MS = 60_000;
const log = createLogger('warn', consoleSink);

export class StatsIndex extends DurableObject<Env> {
  private readonly index: SettlementIndex;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // No transport retries: they would spend subrequests the call budget does not count.
    const client = createPublicClient({ chain: arbitrum, transport: http(env.STATS_RPC_URL, { retryCount: 0 }) });
    this.index = new SettlementIndex(client as PublicClient, BigInt(env.STATS_FROM_BLOCK), log, {
      maxCallsPerRefresh: MAX_CALLS_PER_RUN,
      maxChunk: BigInt(env.STATS_MAX_CHUNK),
      store: {
        load: () => ctx.storage.get<SettlementIndexState>(STATE_KEY),
        save: (state) => ctx.storage.put(STATE_KEY, state),
      },
    });
  }

  /** Scan new blocks, and schedule another run if the chain is still ahead. */
  async run(): Promise<void> {
    try {
      await this.index.refresh();
    } catch (err) {
      // Progress so far is already saved.
      log.warn('stats scan stopped', { error: errorText(err) });
      await this.ctx.storage.setAlarm(Date.now() + ERROR_RETRY_DELAY_MS);
      return;
    }
    if (!this.index.caughtUp) await this.ctx.storage.setAlarm(Date.now() + CATCH_UP_DELAY_MS);
  }

  async alarm(): Promise<void> {
    await this.run();
  }

  /** The saved totals. Reading never scans, so traffic cannot drive RPC calls. */
  async read() {
    const state = await this.ctx.storage.get<SettlementIndexState>(STATE_KEY);
    if (!state) return undefined;
    return SettlementIndex.describe(state);
  }
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (request.method !== 'GET' || (pathname !== '/stats' && pathname !== '/')) {
      return Response.json({ error: 'not_found' }, { status: 404 });
    }
    const stats = await env.STATS.getByName('main').read();
    if (!stats) return Response.json({ error: 'stats_unavailable' }, { status: 503, headers: { 'Retry-After': '60' } });
    return Response.json(stats, {
      headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=30' },
    });
  },
  async scheduled(_event, env) {
    await env.STATS.getByName('main').run();
  },
} satisfies ExportedHandler<Env>;
