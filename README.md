# Coverbit

Coverbit is a confidential hedge-and-risk desk for BNB Chain treasuries and market makers. A desk records encrypted spot inventory and an encrypted hedge. A lender or allocator asks three questions: is the hedge ratio inside the agreed band, is leverage under the cap, and is drawdown under the cap. The chain answers with public bits. Size, side, entry, and liquidation price stay encrypted.

Primary track: Zama, Confidential Onchain Finance, BSC testnet chain id 97.

## What this MVP does

1. The browser app can encrypt inventory, hedge size, hedge side, collateral, and risk limits with the Zama SDK (`@zama-fhe/sdk`, `@zama-fhe/react-sdk`).
2. `CoverbitBook` stores ciphertext handles and grants ACL rights to the owner.
3. A labeled test oracle posts a public mark. The mark is public. Positions are not.
4. The contract computes encrypted notional, hedge ratio, leverage, and drawdown with FHE compares and selects. Failed checks do not revert on secret values.
5. The owner requests public decryption of three booleans only. Publication is verified with `FHE.checkSignatures`.
6. A named auditor address can be granted decrypt rights. Everyone else sees bits, timestamps, market id, and the public mark.
7. The frontend has an owner view after permit decrypt, and a lender view with bits only.

Out of MVP: matching engine, live PancakeSwap LP reads, mainnet perps, Nym routing, multi-market support.

## Honesty labels

- Inventory in the demo is **user-entered**.
- Sample books are **simulated fills**.
- The mark is a **simulated public price** from `CoverbitMarkOracle`, labeled in the contract, UI, and this README.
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

Coverbit itself is not deployed in this workspace: no funded deployer key was available.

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

## Limitations

- One market, one book per owner
- No matching engine and no live hedge execution
- Mark is a keeper-posted simulated price
- Local demo computes the same checks in the clear for UX; it is not FHE
- Testnet deploy needs `PRIVATE_KEY` and faucet tBNB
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
- pass bits for a healthy hedge
- fail bits for hedge ratio, leverage, and drawdown
- secret failures do not revert
- `FHE.checkSignatures` accepts a valid proof and rejects a forged cleartext

### Testnet deploy

```bash
export PRIVATE_KEY=0x...
forge script script/DeployCoverbit.s.sol --rpc-url https://bsc-testnet-rpc.publicnode.com --broadcast
```

Then set `VITE_COVERBIT_BOOK` and `VITE_COVERBIT_ORACLE` in `web/.env`.

## Frontend views

- **Owner desk:** enter or load a labeled sample, record the book, permit-decrypt internals, request bits
- **Lender view:** public mark, timestamps, market id, and the three bits only
- Empty, loading, error, and disconnected-wallet states are on the desk

## License

MIT for Coverbit application code. Zama and Foundry libraries keep their own licenses.
