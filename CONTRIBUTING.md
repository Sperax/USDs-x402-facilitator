# Contributing

Pull requests are welcome.

1. `pnpm install`, then `pnpm typecheck` and `pnpm test` must pass.
2. Changes to settlement, sponsorship or guards should also pass `pnpm test:fork`, and the pull request should say how you tested them.
3. New assets go in `src/assets.ts` with their EIP-712 domain read from the contract, plus tests.
4. Keep secrets out of commits, logs and fixtures.
