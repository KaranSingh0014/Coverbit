# Coverbit

Coverbit lets BNB Chain treasuries and market makers prove hedge, leverage, and drawdown limits to a lender without revealing the book.

A desk records encrypted spot inventory and an encrypted hedge. A lender or allocator asks three questions: is the hedge ratio inside the agreed band, is leverage under the cap, and is drawdown under the cap. The chain answers with public bits. Size, side, entry, and liquidation price stay encrypted.

Primary track: Zama, Confidential Onchain Finance, BSC testnet chain id 97.

Live desk: https://coverbit.vercel.app

## Judge path

On https://coverbit.vercel.app, stay on **Local demo**:

1. Load the labeled healthy sample, record the book, permit decrypt, then request public bits. Expect Pass / Pass / Pass.
2. Switch to **Lender view**. Internals stay hidden. Only the three bits remain.
3. Load the labeled breach sample and request bits again. Expect Fail on the broken checks.
4. Open **BSC testnet**. If CoverbitBook and CoverbitMarkOracle are unset, the desk says so and does not invent addresses.

Live FHE encrypt still needs a funded BSC testnet deploy. That step is blocked until a funded wallet is available.

## What this MVP does

1. The browser app encrypts inventory, hedge size, hedge side, collateral, entry, and risk limits with the Zama SDK (`@zama-fhe/sdk`).
2. `CoverbitBook` stores ciphertext handles and grants ACL rights to the owner.
3. A labeled test oracle posts a public mark. The mark is public. Positions are not.
4. The contract computes encrypted notional, hedge ratio, leverage, and drawdown with FHE compares and selects. Failed checks do not revert on secret values.
5. The owner requests public decryption of three booleans only. Publication is verified with `FHE.checkSignatures`.
6. A named auditor address can be granted decrypt rights. Everyone else sees bits, timestamps, market id, and the public mark.
7. The frontend has an owner view after permit decrypt, and a lender view that reads public state and published bits for a queried owner.
8. From the same desk, a connected owner can wrap USDCMock into cUSDCMock and unwrap. Wrap amounts are public. Book collateral stays a self-reported encrypted input.
9. The dashboard keeps transaction history in the browser and shows Zama testnet relayer reachability plus live encrypt/decrypt calls.

Out of MVP: matching engine, live PancakeSwap LP reads, mainnet perps, Nym routing, multi-market support.

## Honesty labels

- Inventory is **user-entered**.
- Sample books are **simulated fills**.
- The mark is a **simulated public price** from `CoverbitMarkOracle`, labeled in the contract, UI, and this README.
- Book collateral is a **self-reported encrypted input**. Wrapping USDCMock does not fund the book.
- Wrap and unwrap amounts are **public leaks**.
- If no BSC testnet deployment is configured, the UI runs a **labeled local demo**. That path does not talk to Zama KMS.

## Confirmed BSC testnet addresses

Checked against [Zama testnet apps and tokens](https://docs.zama.org/protocol/addresses/testnet/apps) and [chains and RPC](https://docs.zama.org/protocol/solidity-guides/foundry/reference/chains-and-rpc):

| Item | Value |
| --- | --- |
| Chain id | 97 |
| Wrappers registry | `0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43` |
| cUSDCMock | `0xbD875FBC6048461f703691793049Da082CeF9e78` |
| USDCMock | `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC` |
| Relayer | `https://relayer.testnet.zama.org` |
| ACL | `0x9Adac873Ae2f737AF011f0778305Cff0B220ac36` |

CoverbitBook and CoverbitMarkOracle are **not deployed**. No funded `PRIVATE_KEY` was available on the build VM. The public desk at https://coverbit.vercel.app stays on the labeled local demo until real addresses are configured. Do not invent addresses.

## Architecture

```
Owner browser
  ├─ Wallet: MetaMask / Binance Wallet / Coinbase Wallet / WalletConnect
  ├─ Zama SDK ──► https://relayer.testnet.zama.org
  │                 encrypt inputs, permit decrypt, public decrypt bits
  │                 BSC testnet relayer needs no API key
  └─ CoverbitBook on BSC testnet chain 97
        ├─ stores FHE handles, ACL to owner and optional auditor
        ├─ CoverbitMarkOracle posts labeled public mark
        ├─ computeRisk: FHE compares/selects, no secret reverts
        └─ requestBits + publishBits (FHE.checkSignatures)
              └─ Lender reads three public bits
```

Sequence:

1. Owner connects a wallet and switches to chain 97.
2. SDK encrypts each book field against CoverbitBook and the owner address.
3. CoverbitBook stores handles. A book update clears stale public bits.
4. Keeper-posted mark stays public. Inventory and hedge stay encrypted.
5. `computeRisk` writes encrypted pass/fail bits.
6. `requestBits` marks the three handles publicly decryptable.
7. Relayer returns clear bits plus a KMS proof. `publishBits` verifies `FHE.checkSignatures`.
8. Lender reads public state only.

Trust boundary: Zama KMS and coprocessors process ciphertexts. Coverbit does not hide the book from those protocol parties.

```mermaid
flowchart LR
  Owner[Owner wallet] --> SDK[Zama SDK]
  SDK --> Relayer[Zama testnet relayer]
  Owner --> Book[CoverbitBook]
  Oracle[CoverbitMarkOracle] --> Book
  Book --> Bits[Three public bits]
  Bits --> Lender[Lender view]
```

Contracts:

- `src/CoverbitBook.sol` — encrypted book, risk bits, auditor ACL
- `src/CoverbitMarkOracle.sol` — labeled test oracle
- `src/CoverbitAddresses.sol` — confirmed testnet addresses

Risk math, rewritten to avoid encrypted division:

- Hedge ratio in band: `hedgeSize * 10000` compared with `minBps * inventory` and `maxBps * inventory`
- Leverage under cap: `inventory * mark <= leverageCap * collateral`
- Drawdown under cap: net loss after spot and hedge PnL, scaled by 10000, compared with `drawdownCapBps * collateral`

Spot inventory is treated as long. Hedge side `0` is short, `1` is long.

## Privacy model

Stays private:

- Spot inventory size
- Hedge side and size
- Collateral and entry price
- Exact leverage, hedge ratio, drawdown, and liquidation price
- Encrypted risk limits

Who can see what:

| Party | Sees |
| --- | --- |
| Owner | Full book after a Zama permit decrypt |
| Named auditor | Full book only if the owner grants ACL |
| Public observer / lender | Owner address, market id, timestamps, public mark, result bits |
| Zama KMS and coprocessor | Protocol parties that process ciphertexts |

Coverbit does **not** hide the book from Zama protocol parties. That is a trust assumption of the track.

## Leak table

| Leak | Why it exists |
| --- | --- |
| Wrap / unwrap amounts | Shielding public USDCMock into cUSDCMock is a public ERC-20 movement |
| Update timing | Book writes and bit requests are visible transactions |
| Result bits | A lender learns pass or fail. That disclosure is intended |
| Quiet-book correlation | One update can make later public actions easier to pair |
| RPC IP visibility | Public RPC still sees the caller IP. Nym is out of MVP |
| Self-reported inventory | Demo fills are user-entered or simulated, not venue-attested |
| Self-reported collateral | The encrypted collateral field is typed by the owner. Wrap does not fund it |

## Limitations

- One market, one book per owner
- No matching engine and no live hedge execution
- Mark is a keeper-posted simulated price
- Local demo computes the same checks in the clear for UX; it is not FHE
- Testnet deploy needs `PRIVATE_KEY` and faucet tBNB
- CoverbitBook and CoverbitMarkOracle are not deployed from this workspace
- WalletConnect on production needs `VITE_WALLETCONNECT_PROJECT_ID`
- HCU cost of `computeRisk` should be rechecked on live BSC testnet after deploy
- The current frontend SDK preset is `bscTestnet` only

## What a live testnet deploy still needs

Do not invent addresses. A live Coverbit deploy needs all of the following:

1. A funded BSC testnet `PRIVATE_KEY`, exported only in the local shell. Never commit it. Never paste it into the frontend.
2. tBNB on that account for gas.
3. `forge script script/DeployCoverbit.s.sol --rpc-url https://bsc-testnet-rpc.publicnode.com --broadcast`
4. Explorer verification of the printed CoverbitBook and CoverbitMarkOracle addresses on https://testnet.bscscan.com
5. Those verified addresses in `web/.env`, `web/public/coverbit.config.json`, or Vercel

Until step 5, the hosted desk stays on the labeled local demo.

## Mainnet readiness path

The hackathon target is BSC testnet chain 97. Mainnet is a later path.

- Zama documents BSC mainnet chain 56 and FHE contracts, including ACL `0xf54F39596A0CADd7b6f3611053e710CC334f5bc9`. Those are protocol addresses, not Coverbit deploys. Source: [Zama mainnet core contracts](https://docs.zama.org/protocol/addresses/mainnet/core).
- This app's SDK preset is `bscTestnet`. `@zama-fhe/sdk` 3.10 in this repo does not export a BSC mainnet chain preset.
- Mainnet relayer: `https://relayer.mainnet.zama.org`. Mainnet relayer calls use auth. Do not put a relayer secret in a `VITE_` variable.
- After a verified testnet deploy: replace mock wrappers, replace the labeled test oracle, stop treating inventory as self-reported, recheck HCU, add a real WalletConnect project ID, and keep the deployer key off the frontend.

Coverbit is not deployed on BSC mainnet.

## Setup

Foundry, Node 22+, and Git are required.

```bash
# contracts
forge soldeer install
forge test

# frontend
cd web
cp .env.example .env
npm install
npm run dev
```

CI runs `forge soldeer install`, Foundry tests, `npm ci`, frontend lint, frontend risk tests, and `npm run build`.

Open the local URL Vite prints. The desk starts in labeled local demo mode.

### Environment

| Name | Required | Notes |
| --- | --- | --- |
| `VITE_COVERBIT_BOOK` | Live desk | Public CoverbitBook address. Empty keeps the labeled local demo |
| `VITE_COVERBIT_ORACLE` | Live desk | Public CoverbitMarkOracle address |
| `VITE_BSC_RPC` | No | Defaults to `https://bsc-testnet-rpc.publicnode.com` |
| `VITE_WALLETCONNECT_PROJECT_ID` | WalletConnect only | Real WalletConnect Cloud project ID. Do not invent one. MetaMask, Binance Wallet, and Coinbase Wallet work without it |
| `PRIVATE_KEY` | Deploy only | Funded BSC testnet key. Never commit or paste it into the app |

The same public values can live in `web/public/coverbit.config.json` (`book`, `oracle`, `rpc`, `walletConnectProjectId`). The JSON file is read at runtime.

### Tests

```bash
forge test -vv
cd web && npm test
```

Covered cases:

- oracle keeper rotation
- encrypt and store
- owner decrypt
- stranger decrypt failure
- auditor decrypt after grant
- auditor grant before record
- pass bits for a healthy hedge
- fail bits for hedge ratio, leverage, and drawdown
- secret failures do not revert
- `FHE.checkSignatures` accepts a valid proof and rejects a forged cleartext
- public reads without a book
- stale public bits clear after a book update or a fresh `computeRisk`

### Testnet deploy

A live onchain action needs a funded BSC testnet key, tBNB, and the two Coverbit addresses. Never commit or paste the private key.

1. Fund a BSC testnet account with tBNB from a public faucet.
2. Export the key only in the local shell:

```bash
export PRIVATE_KEY=0x...
export COVERBIT_INITIAL_MARK=600
forge script script/DeployCoverbit.s.sol --rpc-url https://bsc-testnet-rpc.publicnode.com --broadcast
```

3. Copy the printed `CoverbitBook` and `CoverbitMarkOracle` addresses into either:
   - `web/.env` as `VITE_COVERBIT_BOOK` and `VITE_COVERBIT_ORACLE`, or
   - `web/public/coverbit.config.json` as `book` and `oracle`
4. Rebuild the frontend. Vite inlines `VITE_` values at build time. The JSON file is read at runtime, so a static host can pick up addresses without inventing them.
5. For Vercel, set `VITE_COVERBIT_BOOK`, `VITE_COVERBIT_ORACLE`, and `VITE_WALLETCONNECT_PROJECT_ID` as project variables, or ship the filled `coverbit.config.json`.
6. Open the desk, connect MetaMask, Binance Wallet, Coinbase Wallet, or WalletConnect, allow the switch or add of chain 97, then encrypt a book.

Until those addresses exist, leave `book` and `oracle` empty. The desk stays on the labeled local demo and says the addresses are missing.

## Demo instructions

Hosted demo: https://coverbit.vercel.app

1. Read the hero line and the Judge path. Coverbit is for BNB Chain treasuries and market makers proving limits to a lender.
2. Stay on **Local demo**. Load the labeled healthy sample.
3. Record the book, permit decrypt, then request public bits. Expect Pass / Pass / Pass.
4. Switch to **Lender view**. Internals stay hidden. Only the three bits remain.
5. Load the labeled breach sample and request bits again. Expect Fail on the broken checks.
6. Open **BSC testnet**. If addresses are unset, the desk says so and does not invent them.
7. Open **Connect wallet**. MetaMask, Binance Wallet, and Coinbase Wallet work without a WalletConnect project ID. WalletConnect stays disabled until a real ID is configured.
8. Use the dashboard to recheck the Zama testnet relayer. Live encrypt is the path that actually calls that relayer. The local demo logs that it did not.

A walkthrough video, English captions, and the same script are on the desk under Walkthrough. The hosted path a judge can run today is the labeled local demo.

## Wallets

- MetaMask: injected `window.ethereum`
- Binance Wallet: `window.binancew3w.ethereum`, then legacy `window.BinanceChain`
- Coinbase Wallet: wagmi Coinbase connector
- WalletConnect: enabled only when `VITE_WALLETCONNECT_PROJECT_ID` or `coverbit.config.json` `walletConnectProjectId` is set

Every option asks the wallet to switch to chain 97.

## Frontend views

- **Owner desk:** enter or load a labeled sample, record the book, permit-decrypt internals, request bits, wrap or unwrap USDCMock
- **Lender view:** query an owner, then read public mark, timestamps, market id, and the three bits only
- **Dashboard:** path, chain, missing or configured addresses, Zama relayer status, transaction history
- Empty, loading, error, missing-wallet, and transaction-hash states are on the desk

## License

MIT for Coverbit application code. Zama and Foundry libraries keep their own licenses.
