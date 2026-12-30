# GIWA PUMP

Token launchpad for **GIWA Sepolia (chain ID 91342)** built with the pinned Ammora TypeScript SDK.

- Exact SDK: `@ammora-protocol/sdk@0.4.4`
- Deployment: SDK pinned `giwaSepoliaAutoRouteDeployment` (`v4-auto-route-20260917`)
- Preferred owner/bonding-curve fee: **1.5% (150 bps) — supported**
- Testnet only. No mainnet, no real funds, no private keys in the app.

> Docs note: https://docs.ammora.org/#launchpad-builder currently describes SDK 0.4.3 in its guide text. This project follows the requested exact SDK 0.4.4 and uses its pinned deployment catalog and exported builders/clients.

## Features

- Injected-wallet connection with automatic switch/add of GIWA Sepolia.
- Deployment verification against the chain (`verifyAmmoraV4CoreAtBlock`).
- Operator Config registration by cloning reviewed template Config #177, pointing Partner/leftover/LP recipients at the connected operator wallet, simulating with `planCreateAmmoraV4Config`, and previewing before signature.
- Supported fee presets only: 0.50%, 0.85%, 1.00%, 1.25%, **1.50%**, 2.00%, 2.50%. Unsupported fees are rejected in code and never encoded. Presets were observed on enabled WETH configs in the pinned registry and re-simulated successfully.
- Token creation from a registered Config with predicted token/curve, creation fee, and receipt parsing.
- Bonding-curve market view: reserves, current fee, status, graduation progress, canonical pool.
- Exact-input buy/sell quotes via `AmmoraV4LaunchCurveClient`, fill classification (`full`, `graduation-boundary`, `terminal-dust`, `partial`), exact ERC-20 approvals, slippage minimum, expected curve fee, and unsigned transaction plan.
- WETH wrap preview for buys.
- Graduation view and separate migration preview when status is `ReadyToMigrate (2)`.
- Every write stays in preview until the operator checks the explicit confirmation box and clicks **Confirm & request wallet signature**.

## Local setup

Requirements: Node 24, npm, an injected EVM wallet (e.g. MetaMask).

```bash
cd ~/workspace/giwa-pump
npm ci --ignore-scripts
cp .env.example .env   # optional RPC / existing Config ID
npm run dev
```

Open the Vite URL printed in the terminal.

Verify locally:

```bash
npm test
npm run typecheck
npm run build
npm run preview
```

## Testnet walkthrough

1. **Fund a test wallet.** Request GIWA Sepolia test ETH from https://faucet.giwa.io. Never use a mainnet-funded seed phrase for experiments; use a separate test wallet.
2. **Connect wallet.** Click **Connect wallet**. Approve the account request and the switch/add of GIWA Sepolia (91342). Confirm the header shows chain 91342 and the deployment section says verified at a block.
3. **Register the operator Config.** Keep the preferred **1.50%** fee preset (or choose another supported preset). Click **Preview Config registration**. Review template, recipients, expected Config ID/hash, graduation threshold (1 WETH from template #177), trade fee, creator share, and creation fee. Check the explicit confirmation box, then **Confirm & request wallet signature**. Wait for the receipt message with the confirmed Config ID.
4. **Load the Config.** Paste the confirmed Config ID into “Load an existing Config ID” and click **Load Config**. Verify fee, creator share, creation fee, and graduation threshold.
5. **Create a token.** Enter name, symbol, and a real metadata URI you control (the prefilled `ipfs://example/...` is only a placeholder). Click **Preview token creation**, review predicted token/curve and fees, explicitly confirm, and sign. Save the token and curve addresses from the receipt message.
6. **Load the market.** The curve address is saved in local storage. Click **Load market** and confirm status `Active — bonding curve`, reserves, current fee, and graduation progress.
7. **Wrap quote funds for buys.** Buys spend WETH, not native ETH. Preview a small wrap (for example 0.01 test ETH), explicitly confirm, and sign. Keep separate test ETH for gas.
8. **Quote and buy.** Choose **Buy**, enter a small WETH amount, keep slippage conservative, and click **Quote & preview buy**. Review quoted output, minimum output, curve fee, approvals, and fill kind. Stop on terminal-dust/partial warnings. Explicitly confirm only if the plan is correct.
9. **Quote and sell.** Choose **Sell**, enter a token amount, quote, review expected WETH output/fee/approval, explicitly confirm, and sign.
10. **Graduation.** As buys approach the threshold, watch graduation progress. A `graduation-boundary` buy consumes only part of the input and leaves the remainder unused/refundable; migration is separate. When status becomes `ReadyToMigrate`, click **Preview graduation migration**, review, explicitly confirm, and sign. After confirmation the app parses the canonical pool from the migration receipt. Status `Migrated` closes bonding-curve trading; trade the confirmed pool through Ammora's pool flow.

## Safety rules encoded in the UI

- Chain must be 91342 before any signature request.
- No fee outside the supported preset list can be selected or loaded.
- Quotes that are terminal-dust or partial sells are blocked before approval.
- Approvals are exact-amount plans from the SDK, shown before signing.
- Receipts, not predictions, are treated as final token/curve/pool identity.
- If a transaction outcome is uncertain, reconcile its hash/receipt before retrying; do not blindly resubmit.

## Key files

- `src/lib.ts` — SDK deployment, Config/token/trade/migration planners, wallet execution.
- `src/main.tsx` — launchpad UI and explicit-confirmation transaction plan.
- `tests/lib.test.ts` — chain/deployment/fee-preset tests.
