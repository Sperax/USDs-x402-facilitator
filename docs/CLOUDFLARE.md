# Running the facilitator on Cloudflare

The facilitator runs on Cloudflare Workers as two separate Workers, which can live in different accounts:

| Worker | Config | Account | Holds a key | Plan |
|---|---|---|---|---|
| `sperax-x402-facilitator` | `wrangler.jsonc` | The one with the `sperax.io` zone | Yes, the signer | Workers Free is enough to start |
| `sperax-x402-stats` | `wrangler.stats.jsonc` | Any | No | Workers Free is enough |

**Facilitator.** `worker/facilitator.ts` runs the same app as the Node server inside one Durable Object. Cloudflare guarantees a single live instance, which the signer's nonces, the approval locks and the pending settlements need.

**Stats.** `worker/stats.ts` does the heavy part: it scans Arbitrum One for every USDs payment settled over x402. It runs every 5 minutes, makes at most about 45 RPC calls per run and saves its progress, so it resumes after a restart. The facilitator reads it through `STATS_SOURCE_URL` and serves the result at `/stats`. If the stats Worker is down, payments are unaffected.

## Current setup (2026-12-16)

Nobody operating this has Workers access on the Cloudflare account that holds `sperax.io`, only DNS. So the facilitator and stats Workers run in another account, behind a Pages project:

`x402.sperax.io` (CNAME) → Pages project `sperax-x402` → Worker `sperax-x402-facilitator`

A Worker can only take a domain whose zone is in its own account, but a Pages project can take a subdomain of any zone. The project is `worker/pages/_worker.js`, which passes each request on and holds no key. Deploy it with `pnpm deploy:cloudflare-pages`; it rarely changes. Deploy the facilitator with `pnpm deploy:cloudflare`.

The only record needed in the `sperax.io` zone is `CNAME x402 → sperax-x402.pages.dev`.

Creating the Pages project took `wrangler pages project create sperax-x402 --production-branch main --force`. Without `--force`, wrangler makes a Worker, which cannot take the domain.

## Fitting Workers Free

Workers Free allows 50 outgoing requests per invocation. Measured on a fork with 1-second blocks, settling a buyer's first USDs payment takes 33 RPC calls and a repeat payment 12; `/verify` takes 2. `CONFIRMATION_TIMEOUT_MS` and `RPC_POLLING_INTERVAL_MS` in `wrangler.jsonc` keep receipt polling inside that limit. Move to Workers Paid if logs show "Too many subrequests", or before raising either setting.

## Deploy the stats Worker

```sh
export CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=...   # the account for stats
pnpm deploy:cloudflare-stats
```

Set `STATS_SOURCE_URL` in `wrangler.jsonc` to its URL plus `/stats`. The first full scan takes a while; `scannedToBlock` in the response shows how far it has got, and totals are partial until it reaches the chain head.

## Deploy the facilitator in the sperax.io account instead

Use this if you get Workers access there. It removes the Pages project from the path.

1. Fund the signer address with ETH on Arbitrum One. Base is off (`ENABLE_BASE`) until the signer holds ETH there too. The signer can be the same wallet as the payee, as long as nothing else sends transactions from it.
2. Create an API token in the account that holds `sperax.io`, from the "Edit Cloudflare Workers" template, limited to that account and the `sperax.io` zone.
3. Deploy to the Worker's `workers.dev` address. Nothing public changes yet:

   ```sh
   export CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=...   # the sperax.io account
   pnpm deploy:cloudflare
   pnpm wrangler secret put FACILITATOR_PRIVATE_KEY            # paste at the prompt
   ```

4. Check `/ready` (200) and `/supported` on the `workers.dev` address.
5. Put it on the domain. In Cloudflare DNS, delete the `x402` CNAME that points at `ghs.googlehosted.com`. Then add this to `wrangler.jsonc` and deploy again; Cloudflare creates the DNS record and the certificate:

   ```jsonc
   "routes": [{ "pattern": "x402.sperax.io", "custom_domain": true }]
   ```

6. Make one small paid call, then add the new signer address to the x402scan registry entry (see "Key rotation history" in [OPERATIONS.md](OPERATIONS.md)).

To roll back a bad deploy: `pnpm wrangler rollback`. Logs: `pnpm wrangler tail`.

## Settings worth knowing

- `BLOCKED_PAY_TO` lists addresses the facilitator refuses to settle to, with reason `pay_to_blocked`. It holds the previous Sperax payee `0x4025…2402`, whose key is lost, so nobody pays an address that cannot be collected from.
- `DISCOVERY_SOURCE_URL` is empty, which turns `/discovery/resources` off. Its source, chat.sperax.io, still lists the lost payee. Remove the setting to turn the route back on once that site lists the new one.
- For a keyed RPC, remove `ARBITRUM_RPC_URL` from `vars` and set it with `pnpm wrangler secret put ARBITRUM_RPC_URL`.

## Test it locally

`pnpm test:fork:workerd` runs the whole payment suite against this Worker in Cloudflare's local runtime, on an Arbitrum One fork.
