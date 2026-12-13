---
name: usds-x402
description: Sell an HTTP API for Sperax USDs over x402, or pay an x402 route in USDs, using the Sperax USDs x402 facilitator on Arbitrum One. Use when asked to accept USDs or USDC micropayments, add x402 payments to an API, make an agent pay for an API in USDs, or debug a USDs x402 payment.
---

# USDs over x402

## Sell

Price routes with the facilitator's asset helpers and the upstream middleware:

```ts
import { HTTPFacilitatorClient, x402ResourceServer } from '@x402/core/server';
import { ExactEvmScheme } from '@x402/evm/exact/server';
import { declareErc20ApprovalGasSponsoringExtension } from '@x402/extensions';
import { paymentMiddleware } from '@x402/hono';
import { ARBITRUM_ONE, usdsPrice } from '@sperax/x402-facilitator/assets';

const server = new x402ResourceServer(new HTTPFacilitatorClient({ url: FACILITATOR_URL })).register(ARBITRUM_ONE, new ExactEvmScheme());
app.use(paymentMiddleware({
  'GET /quote': {
    accepts: { scheme: 'exact', network: ARBITRUM_ONE, payTo, price: usdsPrice('0.01') },
    extensions: { ...declareErc20ApprovalGasSponsoringExtension() },
  },
}, server));
```

Always include the approval-sponsoring extension: it is how a buyer with no ETH makes a first payment.

## Pay

USDs is not a default x402 asset; allowlist it with a spend cap:

```ts
const client = new x402Client()
  .register(ARBITRUM_ONE, new ExactEvmScheme(toClientEvmSigner(account, publicClient), { rpcUrl }))
  .setSpendControls({ allowedAssets: [usdsSpendControl('0.10')] });
const res = await wrapFetchWithPayment(fetch, client)(url);
```

Confirm with the user before spending real USDs.

## Debug

- `invalidReason: eip2612_permit_nonfunctional`: the offer included `extra.name`/`extra.version` for USDs, so the client signed a permit that USDs ignores. Price with `usdsPrice()`, which omits them.
- Settlement reverts with "Insufficient allowance": the buyer has no Permit2 allowance and approval sponsoring was not declared.
- A wallet `payTo` may receive 1 wei less than the amount (USDs rebasing math truncates). Contract payees receive the exact amount.
- `GET /assets` shows the exact `extra` each asset needs; `GET /ready` shows signer gas.
