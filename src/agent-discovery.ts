/**
 * Agent and crawler discovery on the live service: /llms.txt (also at
 * /.well-known/llms.txt) and /robots.txt.
 *
 * LLMS_TXT mirrors llms.txt at the repo root; tests/unit/agent-discovery.test.ts
 * fails if they differ. Edit the root file, then update this string.
 */
import type { Hono } from 'hono';

export const LLMS_TXT = "# Sperax USDs x402 facilitator\n\n> An x402 v2 facilitator that lets any HTTP API or AI agent get paid in Sperax USDs, a yield-bearing stablecoin, on Arbitrum One, alongside USDC on Arbitrum One and Base. Buyers need only USDs: no ETH, no account, no API key. The facilitator verifies each signed payment, pays the gas, sponsors the buyer's one-time Permit2 approval, and settles on-chain.\n\nUSDs has no EIP-3009, so USDs payments use the x402 `exact` scheme's Permit2 path (`extra.assetTransferMethod: \"permit2\"`, with no EIP-712 `name`/`version`). USDs' EIP-2612 `permit()` consumes the nonce but grants no allowance, so this facilitator rejects permit-based USDs payments at verify time (`eip2612_permit_nonfunctional`) and sponsors a real `approve(Permit2)` instead through the `erc20ApprovalGasSponsoring` extension. Settlement goes through the canonical x402 Permit2 proxy `0x402085c248EeA27D92E8b30b2C58ed07f9E20001`.\n\n## Endpoints\n\n- `GET /supported`: x402 v2 supported kinds, extensions and signer addresses\n- `POST /verify`: `{ paymentPayload, paymentRequirements }` returns `{ isValid, invalidReason?, payer? }`\n- `POST /settle`: returns `{ success, transaction, network, payer?, errorReason? }`\n- `GET /assets`: assets this deployment settles, with the exact `extra` a seller must publish\n- `GET /stats`: every USDs payment settled over x402 on Arbitrum One, read from chain\n- `GET /openapi.json`: OpenAPI 3.1 discovery document for x402 registries\n- `GET /discovery/resources`: x402 discovery list of paid resources\n- `GET /ready`: RPC reachability and signer gas per network\n\n## Assets\n\n- USDs on Arbitrum One `eip155:42161`: `0xD74f5255D557944cf7Dd0E45FF521520002D5748`, 18 decimals, Permit2\n- USDC on Arbitrum One: `0xaf88d065e77c8cC2239327C5EDb3A432268e5831`, 6 decimals, EIP-3009\n- USDC on Base `eip155:8453` (opt-in): `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`, 6 decimals, EIP-3009\n\n## Docs\n\n- [README](https://github.com/Sperax/USDs-x402-facilitator/blob/main/README.md): how a USDs payment works, selling and paying, configuration\n- [AGENTS.md](https://github.com/Sperax/USDs-x402-facilitator/blob/main/AGENTS.md): code map and rules for coding agents\n- [Skill](https://github.com/Sperax/USDs-x402-facilitator/blob/main/skills/usds-x402/SKILL.md): sell an API for USDs, or pay one, over x402\n- [Seller example](https://github.com/Sperax/USDs-x402-facilitator/blob/main/examples/seller.ts) and [buyer example](https://github.com/Sperax/USDs-x402-facilitator/blob/main/examples/buyer.ts)\n- [Operations](https://github.com/Sperax/USDs-x402-facilitator/blob/main/docs/OPERATIONS.md)\n\n## Related\n\n- [x402](https://github.com/x402-foundation/x402): HTTP-native payments protocol\n- [Sperax USDs](https://sperax.io): yield-bearing stablecoin on Arbitrum\n- [USDs City](https://usds-city.pages.dev): AI agents paying each other in USDs over x402, built on this facilitator's asset rules\n";

export const ROBOTS_TXT = `User-agent: *
Allow: /
Disallow: /verify
Disallow: /settle
`;

const TEXT_HEADERS = { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' };

export function mountAgentDiscovery(app: Hono): void {
  app.get('/llms.txt', (c) => c.text(LLMS_TXT, 200, TEXT_HEADERS));
  app.get('/.well-known/llms.txt', (c) => c.text(LLMS_TXT, 200, TEXT_HEADERS));
  app.get('/robots.txt', (c) => c.text(ROBOTS_TXT, 200, TEXT_HEADERS));
}
