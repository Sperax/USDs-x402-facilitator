import { x402ExactPermit2ProxyAddress } from '@x402/evm';
import { decodeEventLog, erc20Abi, formatUnits, getAddress, type Log, type PublicClient } from 'viem';
import { USDS_ARBITRUM } from './assets.js';
import type { Logger } from './logger.js';
import { errorText } from './redact.js';

export interface Settlement {
  transaction: `0x${string}`;
  block: string;
  payer: `0x${string}`;
  payTo: `0x${string}`;
  amount: string;
  amountFormatted: string;
}

export interface SettlementStats {
  asset: string;
  network: string;
  source: string;
  fromBlock: string;
  scannedToBlock: string;
  settlements: number;
  volume: string;
  volumeFormatted: string;
  uniquePayers: number;
  uniquePayees: number;
  recent: Settlement[];
  updatedAt: string | null;
}

/** What GET /stats serves from: a local chain scan, or another service that runs one. */
export interface SettlementStatsSource {
  refresh(): Promise<void>;
  /** The latest stats, or undefined when none have been read yet. */
  snapshot(): SettlementStats | undefined;
}

/** The index's progress in JSON form, so a restarted instance resumes instead of rescanning. */
export interface SettlementIndexState {
  fromBlock: string;
  scannedTo: string;
  settlements: number;
  volume: string;
  payers: string[];
  payees: string[];
  recent: Settlement[];
  updatedAt: string | null;
}

export interface SettlementIndexStore {
  load(): Promise<SettlementIndexState | undefined>;
  save(state: SettlementIndexState): Promise<void>;
}

export interface SettlementIndexOptions {
  store?: SettlementIndexStore;
  /** Most RPC calls one refresh may make; the next refresh resumes where it stopped. */
  maxCallsPerRefresh?: number;
  /** Largest block range per eth_getLogs, for RPCs that cap it. */
  maxChunk?: bigint;
}

const RECENT_LIMIT = 20;
const MAX_CHUNK = 200_000n;
const MIN_CHUNK = 1_000n;
/**
 * Blocks to stay behind the head. Public RPCs are load-balanced: the head can
 * come from one node and getLogs land on another a block or two behind, which
 * rejects a toBlock it has not seen ("Missing or invalid parameters").
 */
const HEAD_LAG = 5n;
const TRANSFER_READ_ATTEMPTS = 4;
const TRANSFER_RETRY_DELAY_MS = 250;

/**
 * Every USDs payment settled over x402, read straight from Arbitrum One.
 *
 * The x402 Permit2 proxy emits a data-less `Settled` event per payment, so the
 * index finds those transactions and reads the USDs `Transfer` inside each
 * one. That covers payments settled by any facilitator, not just this one,
 * and needs no database: state rebuilds from the chain after a restart, or
 * resumes from an optional store.
 */
export class SettlementIndex implements SettlementStatsSource {
  private scannedTo: bigint;
  private settlements = 0;
  private readonly payers = new Set<string>();
  private readonly payees = new Set<string>();
  private volume = 0n;
  private recent: Settlement[] = [];
  private updatedAt: Date | null = null;
  private readonly maxChunk: bigint;
  private chunk: bigint;
  private refreshing: Promise<void> | null = null;
  private restored = false;
  private callsLeft = Infinity;
  private headAtRefresh: bigint | null = null;

  constructor(
    private readonly client: PublicClient,
    private readonly fromBlock: bigint,
    private readonly log: Logger,
    private readonly options: SettlementIndexOptions = {},
  ) {
    this.scannedTo = fromBlock - 1n;
    this.maxChunk = options.maxChunk ?? MAX_CHUNK;
    this.chunk = this.maxChunk;
  }

  /** Scan any new blocks. Concurrent callers share one in-flight scan. */
  refresh(): Promise<void> {
    this.refreshing ??= this.restoreAndScan().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  /** True once a refresh has read every block up to the head it saw. */
  get caughtUp(): boolean {
    return this.headAtRefresh !== null && this.scannedTo >= this.headAtRefresh;
  }

  snapshot(): SettlementStats {
    return SettlementIndex.describe(this.state());
  }

  /** The public stats for a saved index state. */
  static describe(state: SettlementIndexState): SettlementStats {
    return {
      asset: USDS_ARBITRUM.address,
      network: USDS_ARBITRUM.network,
      source: `USDs Transfer events in transactions that emit Settled from ${x402ExactPermit2ProxyAddress}`,
      fromBlock: state.fromBlock,
      scannedToBlock: state.scannedTo,
      settlements: state.settlements,
      volume: state.volume,
      volumeFormatted: formatUnits(BigInt(state.volume), USDS_ARBITRUM.decimals),
      uniquePayers: state.payers.length,
      uniquePayees: state.payees.length,
      recent: state.recent,
      updatedAt: state.updatedAt,
    };
  }

  private state(): SettlementIndexState {
    return {
      fromBlock: this.fromBlock.toString(),
      scannedTo: this.scannedTo.toString(),
      settlements: this.settlements,
      volume: this.volume.toString(),
      payers: [...this.payers],
      payees: [...this.payees],
      recent: this.recent,
      updatedAt: this.updatedAt?.toISOString() ?? null,
    };
  }

  private async restoreAndScan() {
    if (!this.restored) {
      const state = await this.options.store?.load();
      // Progress counted from another start block describes a different total.
      if (state && state.fromBlock === this.fromBlock.toString()) {
        this.scannedTo = BigInt(state.scannedTo);
        this.settlements = state.settlements;
        this.volume = BigInt(state.volume);
        for (const payer of state.payers) this.payers.add(payer);
        for (const payee of state.payees) this.payees.add(payee);
        this.recent = state.recent;
        this.updatedAt = state.updatedAt ? new Date(state.updatedAt) : null;
      }
      this.restored = true;
    }
    this.callsLeft = this.options.maxCallsPerRefresh ?? Infinity;
    const before = this.scannedTo;
    try {
      await this.scan();
    } finally {
      if (this.scannedTo !== before) await this.options.store?.save(this.state());
    }
  }

  /**
   * Scan forward in adaptive chunks. A failure shrinks the chunk; successes grow
   * it back, so one transient error (a rate-limited response, a lagging node)
   * cannot leave a fresh instance crawling 20M blocks 1k at a time. Progress is
   * kept: when even the smallest chunk fails, the scan stops where it got to and
   * the error is reported, and the next refresh resumes from there. Running out
   * of the call budget also stops the scan, at the last block fully read.
   */
  private async scan() {
    this.callsLeft -= 1;
    const latest = await this.client.getBlockNumber();
    const head = latest > HEAD_LAG ? latest - HEAD_LAG : latest;
    this.headAtRefresh = head;
    while (this.scannedTo < head && this.callsLeft > 0) {
      const from = this.scannedTo + 1n;
      const to = from + this.chunk - 1n > head ? head : from + this.chunk - 1n;
      let logs: Log[];
      this.callsLeft -= 1;
      try {
        logs = await this.client.getLogs({ address: x402ExactPermit2ProxyAddress, fromBlock: from, toBlock: to });
      } catch (err) {
        if (this.chunk <= MIN_CHUNK) {
          this.updatedAt = new Date();
          throw err;
        }
        this.chunk /= 4n;
        if (this.chunk < MIN_CHUNK) this.chunk = MIN_CHUNK;
        continue;
      }
      const blocks = new Map<bigint, { blockHash: `0x${string}`; transactions: Set<`0x${string}`> }>();
      for (const l of logs) {
        if (!l.transactionHash || !l.blockHash || l.blockNumber == null) continue;
        const block = blocks.get(l.blockNumber) ?? { blockHash: l.blockHash, transactions: new Set() };
        block.transactions.add(l.transactionHash);
        blocks.set(l.blockNumber, block);
      }
      for (const [number, block] of [...blocks].sort(([a], [b]) => (a < b ? -1 : 1))) {
        if (this.callsLeft <= 0) {
          this.scannedTo = number - 1n;
          this.updatedAt = new Date();
          return;
        }
        await this.ingest(number, block.blockHash, block.transactions);
      }
      this.scannedTo = to;
      if (this.chunk < this.maxChunk) this.chunk = this.chunk * 2n > this.maxChunk ? this.maxChunk : this.chunk * 2n;
    }
    this.updatedAt = new Date();
  }

  /** A skipped block is never read again, so a passing RPC error gets a few tries first. */
  private async readTransfers(blockHash: `0x${string}`): Promise<Log[]> {
    for (let attempt = 1; ; attempt++) {
      this.callsLeft -= 1;
      try {
        return await this.client.getLogs({ address: getAddress(USDS_ARBITRUM.address), blockHash });
      } catch (err) {
        if (attempt === TRANSFER_READ_ATTEMPTS) throw err;
        await new Promise((resolve) => setTimeout(resolve, TRANSFER_RETRY_DELAY_MS * attempt));
      }
    }
  }

  /**
   * Record one block's settlements from its USDs Transfer logs, matched by
   * transaction hash. Receipts are not used: arb1.arbitrum.io cannot decode some
   * legacy stored receipts (it fails on the very first USDs x402 settlement,
   * 0x4b95dec2...d3f2), which used to stop the whole index at that block. A
   * block whose transfers still cannot be read after retries is logged and skipped, so one bad
   * transaction never blocks the scan. A Settled log implies the transaction
   * succeeded, since reverted transactions emit no logs.
   */
  private async ingest(blockNumber: bigint, blockHash: `0x${string}`, transactions: Set<`0x${string}`>) {
    let entries: Log[];
    try {
      entries = await this.readTransfers(blockHash);
    } catch (err) {
      for (const transaction of transactions) {
        this.log.warn('could not read usds transfers for settlement, skipping', { transaction, error: errorText(err) });
      }
      return;
    }
    const recorded = new Set<string>();
    for (const entry of entries) {
      const hash = entry.transactionHash;
      if (!hash || !transactions.has(hash) || recorded.has(hash)) continue;
      let decoded;
      try {
        decoded = decodeEventLog({ abi: erc20Abi, data: entry.data, topics: entry.topics });
      } catch {
        continue;
      }
      if (decoded.eventName !== 'Transfer') continue;
      const { from, to, value } = decoded.args;
      recorded.add(hash);
      this.settlements += 1;
      this.payers.add(from);
      this.payees.add(to);
      this.volume += value;
      this.recent = [
        {
          transaction: hash,
          block: blockNumber.toString(),
          payer: from,
          payTo: to,
          amount: value.toString(),
          amountFormatted: formatUnits(value, USDS_ARBITRUM.decimals),
        },
        ...this.recent,
      ].slice(0, RECENT_LIMIT);
      this.log.info('indexed usds x402 settlement', { transaction: hash, amount: value });
    }
  }
}

const REMOTE_STATS_TTL_MS = 30_000;
const REMOTE_STATS_TIMEOUT_MS = 10_000;

/** Stats read from a separate stats service, so this process never scans the chain. */
export class RemoteStats implements SettlementStatsSource {
  private latest: SettlementStats | undefined;
  private expiresAt = 0;

  constructor(
    private readonly url: string,
    private readonly fetchFn: typeof fetch = (input, init) => fetch(input, init),
  ) {}

  async refresh(): Promise<void> {
    if (this.latest && Date.now() < this.expiresAt) return;
    const res = await this.fetchFn(this.url, { signal: AbortSignal.timeout(REMOTE_STATS_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`stats service answered ${res.status}`);
    const body = (await res.json()) as SettlementStats;
    if (typeof body?.settlements !== 'number' || !Array.isArray(body.recent)) throw new Error('stats service sent an unexpected body');
    this.latest = body;
    this.expiresAt = Date.now() + REMOTE_STATS_TTL_MS;
  }

  snapshot(): SettlementStats | undefined {
    return this.latest;
  }
}
