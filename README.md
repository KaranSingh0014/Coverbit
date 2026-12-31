# Coverbit

Coverbit is a confidential hedge-and-risk desk for BNB Chain treasuries and market makers. A desk records encrypted spot inventory and an encrypted hedge. A lender or allocator asks three questions: is the hedge ratio inside the agreed band, is leverage under the cap, and is drawdown under the cap. The chain answers with public bits. Size, side, entry, and liquidation price stay encrypted.

Primary track: Zama, Confidential Onchain Finance, BSC testnet chain id 97.

## What this MVP does

1. The browser app encrypts inventory, hedge size, hedge side, collateral, entry, and risk limits with the Zama SDK (`@zama-fhe/sdk`).
2. `CoverbitBook` stores ciphertext handles and grants ACL rights to the owner.
3. A labeled test oracle posts a public mark. The mark is public. Positions are not.
4. The contract computes encrypted notional, hedge ratio, leverage, and drawdown with FHE compares and selects. Failed checks do not revert on secret values.
5. The owner requests public decryption of three booleans only. Publication is verified with `FHE.checkSignatures`.
6. A named auditor address can be granted decrypt rights. Everyone else sees bits, timestamps, market id, and the public mark.
7. The frontend has an owner view after permit decrypt, and a lender view that reads public state and published bits for a queried owner.
8. From the same desk, a connected owner can wrap USDCMock into cUSDCMock and unwrap. Wrap amounts are public. Book collateral stays a self-reported encrypted input.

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

Coverbit itself is not deployed: no funded `PRIVATE_KEY` was available on the build VM. The public Vercel desk at https://coverbit.vercel.app stays on the labeled local demo until addresses are configured. Do not invent addresses.

## Live flow

When `VITE_COVERBIT_BOOK` and `VITE_COVERBIT_ORACLE` are set:

1. Connect a wallet on BSC testnet chain 97.
2. Open a book if the owner does not already have one.
3. Encrypt and submit every book field: inventory, hedge size, hedge side, collateral, entry, hedge band, leverage cap, drawdown cap.
4. Optionally grant a named auditor.
5. Compute risk, request public decrypt of the three bits, publish bits with the KMS proof.
6. Owner permit-decrypt reads internals. A stranger cannot.
7. Lender view queries an owner address and reads only public state and published bits.
8. Transaction hashes and errors stay on the desk.

If a book is updated after bits were published, the contract clears the stale public bits.

## Architecture

```
Owner browser
  └─ Zama SDK encrypts book fields
       └─ CoverbitBook stores handles, ACL to owner
            ├─ CoverbitMarkOracle posts public mark
            ├─ computeRisk: FHE compares/selects, no secret reverts
            └─ requestBits + publishBits (FHE.checkSignatures)
                 └─ Lender reads three public bits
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
- HCU cost of `computeRisk` should be rechecked on live BSC testnet after deploy

## Setup

Foundry, Node 22+, and Git are required.

```bash
# contracts
forge soldeer install
forge test

# frontend
cd web
npm install
npm run dev
```

Open the local URL Vite prints. The desk starts in labeled local demo mode.

### Tests

```bash
forge test -vv
```

Covered cases:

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
5. For Vercel, set the same `VITE_COVERBIT_BOOK` and `VITE_COVERBIT_ORACLE` project variables, or ship the filled `coverbit.config.json`.
6. Open the desk, connect MetaMask, Binance Wallet, Coinbase Wallet, or WalletConnect, allow the switch or add of chain 97, then encrypt a book. WalletConnect needs `VITE_WALLETCONNECT_PROJECT_ID`. MetaMask, Binance Wallet, and Coinbase Wallet work without that variable.

Until those addresses exist, leave `book` and `oracle` empty. The desk stays on the labeled local demo.

## Frontend views

- **Owner desk:** enter or load a labeled sample, record the book, permit-decrypt internals, request bits, wrap or unwrap USDCMock
- **Lender view:** query an owner, then read public mark, timestamps, market id, and the three bits only
- Empty, loading, error, disconnected-wallet, and transaction-hash states are on the desk

## License

MIT for Coverbit application code. Zama and Foundry libraries keep their own licenses.
