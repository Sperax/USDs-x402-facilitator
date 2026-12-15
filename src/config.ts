import { z } from 'zod';
import { ARBITRUM_ONE, BASE } from './assets.js';

const flag = z
  .string()
  .optional()
  .transform((v) => (v === undefined ? undefined : !['', '0', 'false', 'no'].includes(v.toLowerCase())));

/** One RPC URL, or several comma-separated URLs tried in order when one fails. */
const rpcList = z
  .string()
  .transform((v) => v.split(',').map((u) => u.trim()).filter(Boolean))
  .pipe(z.array(z.string().url()).min(1, 'at least one RPC URL is required'));

const envSchema = z.object({
  FACILITATOR_PRIVATE_KEY: z
    .string()
    .regex(/^0x[0-9a-fA-F]{64}$/, 'FACILITATOR_PRIVATE_KEY must be a 0x-prefixed 32-byte hex key'),
  ARBITRUM_RPC_URL: rpcList.prefault('https://arb1.arbitrum.io/rpc'),
  BASE_RPC_URL: rpcList.prefault('https://mainnet.base.org'),
  ENABLE_ARBITRUM: flag,
  ENABLE_BASE: flag,
  PORT: z.coerce.number().int().min(1).max(65535).default(3402),
  HOST: z.string().default('0.0.0.0'),
  CORS_ORIGINS: z.string().default('*'),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(1),
  CONFIRMATION_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
  // How often to poll for a receipt. Unset: viem's default for the chain.
  RPC_POLLING_INTERVAL_MS: z.coerce.number().int().positive().optional(),
  MIN_GAS_BALANCE_WEI: z.coerce.bigint().nonnegative().default(200_000_000_000_000n),
  MAX_SPONSORED_GAS_WEI: z.coerce.bigint().nonnegative().default(100_000_000_000_000n),
  // Addresses this facilitator refuses to settle to, comma-separated: for example a
  // payee whose key is lost, where a settled payment could never be collected.
  BLOCKED_PAY_TO: z
    .string()
    .default('')
    .transform((v) => v.split(',').map((a) => a.trim()).filter(Boolean))
    .pipe(z.array(z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'BLOCKED_PAY_TO must list 0x-prefixed addresses'))),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  PUBLIC_URL: z.string().url().optional(),
  CONTACT_EMAIL: z.string().email().optional(),
  DEMO_PAY_TO: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/, 'DEMO_PAY_TO must be a 0x-prefixed address')
    .optional(),
  DEMO_PRICE: z.string().regex(/^\d+(\.\d+)?$/, 'DEMO_PRICE must be a decimal such as 0.001').default('0.001'),
  STATS_FROM_BLOCK: z.coerce.bigint().nonnegative().default(506_000_000n),
  // The settlement index scans ~20M Arbitrum blocks of logs in large chunks. Keyed
  // providers (Alchemy free tier) cap eth_getLogs ranges far below that, so the index
  // reads from its own endpoint, public by default, while settlement keeps ARBITRUM_RPC_URL.
  STATS_RPC_URL: z.string().url().default('https://arb1.arbitrum.io/rpc'),
  // A deployed stats service (worker/stats.ts) to read GET /stats from. Unset: this
  // process scans the chain itself.
  STATS_SOURCE_URL: z.union([z.literal(''), z.string().url()]).optional(),
  // Where GET /discovery/resources is forwarded from: a seller's v1 discovery list.
  // Empty turns the route off.
  DISCOVERY_SOURCE_URL: z
    .union([z.literal(''), z.string().url()])
    .default('https://chat.sperax.io/api/x402-discovery/resources'),
});

export interface NetworkConfig {
  network: typeof ARBITRUM_ONE | typeof BASE;
  /** Tried in order; later URLs take over when an earlier one errors. */
  rpcUrls: string[];
}

export interface FacilitatorConfig {
  privateKey: `0x${string}`;
  networks: NetworkConfig[];
  port: number;
  host: string;
  corsOrigins: string[];
  rateLimitMax: number;
  rateLimitWindowMs: number;
  /** Proxies in front of the app that append to X-Forwarded-For (Cloud Run: 1). */
  trustedProxyHops: number;
  confirmationTimeoutMs: number;
  rpcPollingIntervalMs: number | undefined;
  minGasBalanceWei: bigint;
  /** Upper bound on ETH sent to a buyer to cover their Permit2 approve transaction. */
  maxSponsoredGasWei: bigint;
  /** Lowercase payTo addresses that are never verified or settled. */
  blockedPayTo: string[];
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  /** Public base URL used in the demo page; derived from the request when unset. */
  publicUrl: string | undefined;
  /** When set, /demo/usds-snapshot is a live paid route paying this address. */
  demo: { payTo: `0x${string}`; price: string } | undefined;
  /** Published as info.contact.email in /openapi.json (registries use it to verify ownership). */
  contactEmail: string | undefined;
  /** First Arbitrum block the settlement index scans. */
  statsFromBlock: bigint;
  /** Arbitrum RPC the settlement index reads logs from (separate from settlement). */
  statsRpcUrl: string;
  /** Stats service GET /stats reads from; undefined when this process scans the chain. */
  statsSourceUrl: string | undefined;
  /** Source of GET /discovery/resources; undefined when the route is off. */
  discoverySourceUrl: string | undefined;
}

/** Parse and validate configuration. Arbitrum is on by default, Base is opt-in. */
export function loadConfig(env: Record<string, unknown> = process.env): FacilitatorConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${issues}`);
  }
  const e = parsed.data;

  const networks: NetworkConfig[] = [];
  if (e.ENABLE_ARBITRUM ?? true) networks.push({ network: ARBITRUM_ONE, rpcUrls: e.ARBITRUM_RPC_URL });
  if (e.ENABLE_BASE ?? false) networks.push({ network: BASE, rpcUrls: e.BASE_RPC_URL });
  if (networks.length === 0) {
    throw new Error('Invalid configuration: enable at least one network (ENABLE_ARBITRUM or ENABLE_BASE)');
  }

  return {
    privateKey: e.FACILITATOR_PRIVATE_KEY as `0x${string}`,
    networks,
    port: e.PORT,
    host: e.HOST,
    corsOrigins: e.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
    rateLimitMax: e.RATE_LIMIT_MAX,
    rateLimitWindowMs: e.RATE_LIMIT_WINDOW_MS,
    trustedProxyHops: e.TRUSTED_PROXY_HOPS,
    confirmationTimeoutMs: e.CONFIRMATION_TIMEOUT_MS,
    rpcPollingIntervalMs: e.RPC_POLLING_INTERVAL_MS,
    minGasBalanceWei: e.MIN_GAS_BALANCE_WEI,
    maxSponsoredGasWei: e.MAX_SPONSORED_GAS_WEI,
    blockedPayTo: e.BLOCKED_PAY_TO.map((a) => a.toLowerCase()),
    logLevel: e.LOG_LEVEL,
    publicUrl: e.PUBLIC_URL,
    demo: e.DEMO_PAY_TO ? { payTo: e.DEMO_PAY_TO as `0x${string}`, price: e.DEMO_PRICE } : undefined,
    statsFromBlock: e.STATS_FROM_BLOCK,
    statsRpcUrl: e.STATS_RPC_URL,
    statsSourceUrl: e.STATS_SOURCE_URL || undefined,
    contactEmail: e.CONTACT_EMAIL,
    discoverySourceUrl: e.DISCOVERY_SOURCE_URL || undefined,
  };
}
