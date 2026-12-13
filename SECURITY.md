# Security policy

This facilitator signs and pays for on-chain transactions, so please report vulnerabilities privately.

## Reporting

Use [GitHub security advisories](https://github.com/Sperax/USDs-x402-facilitator/security/advisories/new). Do not open a public issue for anything that could cost funds.

In scope: settling a payment the buyer did not authorise, settling the wrong amount or payee, draining the signer through sponsored approvals or gas, bypassing the rate or body limits, leaking the signer key or keyed RPC URLs, and the EIP-2612 guard failing open.

Out of scope: the USDs token's own `permit()` defect (documented in the README; the fix belongs in the token), and the upstream `@x402/*` packages (report those to the x402 Foundation).

## Operators

Keep `FACILITATOR_PRIVATE_KEY` in a secret manager, never in an env file or image. Fund the signer with only the ETH it needs, watch `GET /ready`, and keep `MAX_SPONSORED_GAS_WEI` at its default unless gas prices demand otherwise.
