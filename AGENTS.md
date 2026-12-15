# AGENTS.md

Guidance for AI coding agents (Claude Code, Codex, Cursor, Gemini, Copilot and others) working in this repository.

## What this is

`@sperax/x402-facilitator`: an x402 v2 facilitator (Hono on Node, also packaged as `./assets` for sellers and buyers) that verifies and settles Sperax USDs (Permit2) and USDC (EIP-3009) payments on Arbitrum One and Base. Verification and settlement run on upstream `@x402/core` and `@x402/evm`; this repo adds the USDs asset rules, sponsored Permit2 approval, and the EIP-2612 guard.

## Map

- `src/assets.ts`: the payment asset registry and helpers sellers import (`usdsPrice`, `usdsSpendControl`, `requirementsExtra`). The `eip2612PermitFunctional` flag lives here.
- `src/facilitator.ts`: builds the x402 facilitator, signers per network, extension registration.
- `src/sponsor.ts`: checks on a buyer's signed `approve(Permit2)` before the facilitator funds or broadcasts it. Only that call, on a registered Permit2 asset, below `MAX_SPONSORED_GAS_WEI`, with the payer's next nonce.
- `src/guards.ts`: refuses USDs payments that depend on the broken EIP-2612 permit.
- `src/app.ts`: HTTP API, rate limiting, body limits. `src/demo.ts`, `src/stats.ts`, `src/openapi.ts`, `src/discovery-resources.ts`, `src/agent-discovery.ts`: public pages and discovery.
- `src/config.ts`: environment schema (zod). `src/redact.ts`: keeps keys and RPC secrets out of logs and errors.
- `worker/`: the Cloudflare Workers entry points (`facilitator.ts`, and `stats.ts` for the chain scan). Runbook: `docs/CLOUDFLARE.md`.
- `tests/unit`: fast tests. `tests/fork`: end-to-end on an Arbitrum One fork (needs Foundry's anvil).

## Commands

```sh
pnpm install
pnpm test          # unit tests
pnpm typecheck
pnpm build         # dist/
pnpm test:fork     # fork suite; ARBITRUM_FORK_RPC_URL to use your own RPC
pnpm test:fork:workerd  # the same suite with the facilitator in Cloudflare's runtime
```

## Rules

- This service holds a key that pays real gas. Never loosen `src/sponsor.ts` limits, the rate limiter or the body limit without the maintainers asking.
- Never put secrets in env files, images, logs, test fixtures or commits. The keys in tests are the public Anvil/Hardhat development keys.
- Amounts are bigint atomic units or decimal strings converted with `toAtomicAmount`. No floating point.
- Do not set `eip2612PermitFunctional: true` for USDs until the token itself is fixed (see README, "Why not EIP-2612 permit?").
- `llms.txt` at the repo root is also served at `/llms.txt`; `tests/unit/agent-discovery.test.ts` keeps the two identical. Edit the root file, then copy it into `src/agent-discovery.ts`.
