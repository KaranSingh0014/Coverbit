import {
  createPublicClient,
  createWalletClient,
  custom,
  http,
  isAddress,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from 'viem'
import { bscTestnet as bscTestnetViem } from 'viem/chains'
import { ZamaSDK } from '@zama-fhe/sdk'
import { createConfig } from '@zama-fhe/sdk/viem'
import { web } from '@zama-fhe/sdk/web'
import { bscTestnet } from '@zama-fhe/sdk/chains'
import { BSC_TESTNET_RPC, CUSDC_MOCK } from './addresses'
import CoverbitBookAbi from '../abi/CoverbitBook.json'
import CoverbitMarkOracleAbi from '../abi/CoverbitMarkOracle.json'
import type { BookInput, HedgeSide, RiskBits } from './risk'

export type EncryptedField = {
  handle: Hex
  proof: Hex
}

export type PublicBookState = {
  open: boolean
  auditor: Address
  market: Hex
  mark: bigint
  recordedAt: bigint
  computedAt: bigint
  bitsRequestedAt: bigint
  bitsPublishedAt: bigint
  bitsRequested: boolean
  bitsPublished: boolean
  hedgePass: boolean
  leveragePass: boolean
  drawdownPass: boolean
}

export type DecryptedBook = BookInput

export type LiveClients = {
  sdk: ZamaSDK
  publicClient: PublicClient
  walletClient: WalletClient
  account: Address
}

function rpcUrl() {
  return import.meta.env.VITE_BSC_RPC || BSC_TESTNET_RPC
}

export function bookAddress(): Address | null {
  const value = import.meta.env.VITE_COVERBIT_BOOK
  return value && value.startsWith('0x') ? (value as Address) : null
}

export function oracleAddress(): Address | null {
  const value = import.meta.env.VITE_COVERBIT_ORACLE
  return value && value.startsWith('0x') ? (value as Address) : null
}

export function publicClient(): PublicClient {
  return createPublicClient({
    chain: bscTestnetViem,
    transport: http(rpcUrl()),
  })
}

export function errorMessage(cause: unknown, fallback: string): string {
  if (cause instanceof Error && cause.message) return cause.message
  if (typeof cause === 'string' && cause) return cause
  return fallback
}

export function asOwnerAddress(value: string): Address {
  const trimmed = value.trim()
  if (!isAddress(trimmed)) throw new Error('Enter a valid owner address.')
  return trimmed
}

export function stampFromChain(seconds: bigint | number): string | null {
  const value = typeof seconds === 'bigint' ? Number(seconds) : seconds
  if (!value) return null
  return new Date(value * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' UTC'
}

export async function connectWallet(): Promise<Address> {
  if (!window.ethereum) {
    throw new Error('No injected wallet found. Use the labeled local demo path, or install a wallet for BSC testnet.')
  }
  const accounts = (await window.ethereum.request({ method: 'eth_requestAccounts' })) as string[]
  if (!accounts[0]) throw new Error('Wallet returned no account.')
  const chainId = (await window.ethereum.request({ method: 'eth_chainId' })) as string
  if (Number.parseInt(chainId, 16) !== 97) {
    try {
      await window.ethereum.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: '0x61' }],
      })
    } catch {
      throw new Error('Switch the wallet to BSC testnet (chain id 97).')
    }
  }
  return accounts[0] as Address
}

export async function createZamaSdk(account: Address): Promise<LiveClients> {
  if (!window.ethereum) throw new Error('Wallet disconnected.')
  const client = publicClient()
  const walletClient = createWalletClient({
    account,
    chain: bscTestnetViem,
    transport: custom(window.ethereum),
  })
  const chain = { ...bscTestnet, network: rpcUrl() }
  const config = createConfig({
    chains: [chain],
    publicClient: client,
    walletClient,
    ethereum: window.ethereum as never,
    relayers: { [chain.id]: web() },
  })
  return { sdk: new ZamaSDK(config), publicClient: client, walletClient, account }
}

export async function encryptBookField(
  sdk: ZamaSDK,
  contractAddress: Address,
  userAddress: Address,
  value: bigint,
  type: 'euint64' | 'euint8',
): Promise<EncryptedField> {
  const encrypted = await sdk.encrypt({
    values: [{ value, type }],
    contractAddress,
    userAddress,
  })
  return {
    handle: encrypted.encryptedValues[0] as Hex,
    proof: encrypted.inputProof as Hex,
  }
}

function asPublicState(value: unknown): PublicBookState {
  const state = value as PublicBookState
  return {
    open: Boolean(state.open),
    auditor: state.auditor,
    market: state.market,
    mark: BigInt(state.mark),
    recordedAt: BigInt(state.recordedAt),
    computedAt: BigInt(state.computedAt),
    bitsRequestedAt: BigInt(state.bitsRequestedAt),
    bitsPublishedAt: BigInt(state.bitsPublishedAt),
    bitsRequested: Boolean(state.bitsRequested),
    bitsPublished: Boolean(state.bitsPublished),
    hedgePass: Boolean(state.hedgePass),
    leveragePass: Boolean(state.leveragePass),
    drawdownPass: Boolean(state.drawdownPass),
  }
}

export async function readPublicState(owner: Address, client = publicClient()): Promise<PublicBookState> {
  const book = bookAddress()
  if (!book) throw new Error('No CoverbitBook address is configured.')
  const state = await client.readContract({
    address: book,
    abi: CoverbitBookAbi,
    functionName: 'publicState',
    args: [owner],
  })
  return asPublicState(state)
}

export async function readOracleMark(client = publicClient()): Promise<number> {
  const oracle = oracleAddress()
  if (!oracle) throw new Error('No CoverbitMarkOracle address is configured.')
  const mark = await client.readContract({
    address: oracle,
    abi: CoverbitMarkOracleAbi,
    functionName: 'mark',
  })
  return Number(mark)
}

async function waitTx(client: PublicClient, hash: Hex) {
  const receipt = await client.waitForTransactionReceipt({ hash })
  if (receipt.status !== 'success') throw new Error(`Transaction reverted: ${hash}`)
  return hash
}

async function writeBook(
  clients: LiveClients,
  functionName: string,
  args: readonly unknown[],
): Promise<Hex> {
  const book = bookAddress()
  if (!book) throw new Error('No CoverbitBook address is configured.')
  const hash = await clients.walletClient.writeContract({
    account: clients.account,
    chain: bscTestnetViem,
    address: book,
    abi: CoverbitBookAbi,
    functionName,
    args,
  } as never)
  return waitTx(clients.publicClient, hash)
}

function asUint(value: number, label: string): bigint {
  if (!Number.isFinite(value) || value < 0) throw new Error(`${label} must be a usable non-negative number.`)
  return BigInt(Math.trunc(value))
}

export async function recordLiveBook(
  clients: LiveClients,
  book: BookInput,
  auditor: string,
  onHash: (label: string, hash: Hex) => void,
): Promise<void> {
  const deployed = bookAddress()
  if (!deployed) throw new Error('No CoverbitBook address is configured. Stay on the labeled local demo path.')

  const open = await clients.publicClient.readContract({
    address: deployed,
    abi: CoverbitBookAbi,
    functionName: 'isOpen',
    args: [clients.account],
  })
  if (!open) {
    const hash = await writeBook(clients, 'openBook', [])
    onHash('openBook', hash)
  }

  const inventory = await encryptBookField(
    clients.sdk,
    deployed,
    clients.account,
    asUint(book.inventory, 'Inventory'),
    'euint64',
  )
  onHash('setInventory', await writeBook(clients, 'setInventory', [inventory.handle, inventory.proof]))

  const hedgeSize = await encryptBookField(
    clients.sdk,
    deployed,
    clients.account,
    asUint(book.hedgeSize, 'Hedge size'),
    'euint64',
  )
  const hedgeSide = await encryptBookField(
    clients.sdk,
    deployed,
    clients.account,
    asUint(book.hedgeSide, 'Hedge side'),
    'euint8',
  )
  onHash(
    'setHedge',
    await writeBook(clients, 'setHedge', [hedgeSize.handle, hedgeSize.proof, hedgeSide.handle, hedgeSide.proof]),
  )

  const collateral = await encryptBookField(
    clients.sdk,
    deployed,
    clients.account,
    asUint(book.collateral, 'Collateral'),
    'euint64',
  )
  onHash('setCollateral', await writeBook(clients, 'setCollateral', [collateral.handle, collateral.proof]))

  const entry = await encryptBookField(
    clients.sdk,
    deployed,
    clients.account,
    asUint(book.entryPrice, 'Entry price'),
    'euint64',
  )
  onHash('setEntryPrice', await writeBook(clients, 'setEntryPrice', [entry.handle, entry.proof]))

  const minBand = await encryptBookField(
    clients.sdk,
    deployed,
    clients.account,
    asUint(book.hedgeMinBps, 'Hedge band min'),
    'euint64',
  )
  const maxBand = await encryptBookField(
    clients.sdk,
    deployed,
    clients.account,
    asUint(book.hedgeMaxBps, 'Hedge band max'),
    'euint64',
  )
  onHash(
    'setHedgeBand',
    await writeBook(clients, 'setHedgeBand', [minBand.handle, minBand.proof, maxBand.handle, maxBand.proof]),
  )

  const leverageCap = await encryptBookField(
    clients.sdk,
    deployed,
    clients.account,
    asUint(book.leverageCap, 'Leverage cap'),
    'euint64',
  )
  onHash('setLeverageCap', await writeBook(clients, 'setLeverageCap', [leverageCap.handle, leverageCap.proof]))

  const drawdownCap = await encryptBookField(
    clients.sdk,
    deployed,
    clients.account,
    asUint(book.drawdownCapBps, 'Drawdown cap'),
    'euint64',
  )
  onHash('setDrawdownCap', await writeBook(clients, 'setDrawdownCap', [drawdownCap.handle, drawdownCap.proof]))

  const auditorValue = auditor.trim()
  if (auditorValue) {
    const auditorAddress = asOwnerAddress(auditorValue)
    onHash('setAuditor', await writeBook(clients, 'setAuditor', [auditorAddress]))
  }
}

function asClearNumber(value: unknown, label: string): number {
  if (typeof value === 'bigint') return Number(value)
  if (typeof value === 'number') return value
  if (typeof value === 'boolean') return value ? 1 : 0
  throw new Error(`Could not decrypt ${label}.`)
}

export async function decryptLiveBook(clients: LiveClients, owner: Address): Promise<DecryptedBook> {
  const deployed = bookAddress()
  if (!deployed) throw new Error('No CoverbitBook address is configured.')

  const names = [
    'inventoryOf',
    'hedgeSizeOf',
    'hedgeSideOf',
    'collateralOf',
    'entryPriceOf',
    'hedgeMinBpsOf',
    'hedgeMaxBpsOf',
    'leverageCapOf',
    'drawdownCapBpsOf',
  ] as const

  const handles = await Promise.all(
    names.map(
      (functionName) =>
        clients.publicClient.readContract({
          address: deployed,
          abi: CoverbitBookAbi,
          functionName,
          args: [owner],
        }) as Promise<Hex>,
    ),
  )

  const clear = await clients.sdk.decryption.decryptValues(
    handles.map((encryptedValue) => ({ encryptedValue, contractAddress: deployed })),
  )

  const side = asClearNumber(clear[handles[2]], 'hedge side')
  return {
    inventory: asClearNumber(clear[handles[0]], 'inventory'),
    hedgeSize: asClearNumber(clear[handles[1]], 'hedge size'),
    hedgeSide: (side === 1 ? 1 : 0) as HedgeSide,
    collateral: asClearNumber(clear[handles[3]], 'collateral'),
    entryPrice: asClearNumber(clear[handles[4]], 'entry price'),
    hedgeMinBps: asClearNumber(clear[handles[5]], 'hedge band min'),
    hedgeMaxBps: asClearNumber(clear[handles[6]], 'hedge band max'),
    leverageCap: asClearNumber(clear[handles[7]], 'leverage cap'),
    drawdownCapBps: asClearNumber(clear[handles[8]], 'drawdown cap'),
  }
}

function asClearBool(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'bigint') return value !== 0n
  if (typeof value === 'number') return value !== 0
  return Boolean(value)
}

export async function publishLiveBits(
  clients: LiveClients,
  onHash: (label: string, hash: Hex) => void,
): Promise<RiskBits> {
  const deployed = bookAddress()
  if (!deployed) throw new Error('No CoverbitBook address is configured.')

  onHash('computeRisk', await writeBook(clients, 'computeRisk', [clients.account]))

  const state = await readPublicState(clients.account, clients.publicClient)
  if (!state.bitsRequested) {
    onHash('requestBits', await writeBook(clients, 'requestBits', []))
  }

  const handles = (await clients.publicClient.readContract({
    address: deployed,
    abi: CoverbitBookAbi,
    functionName: 'bitHandles',
    args: [clients.account],
  })) as readonly [Hex, Hex, Hex]

  const decrypted = await clients.sdk.decryption.decryptPublicValues([handles[0], handles[1], handles[2]])
  const hedgePass = asClearBool(decrypted.clearValues[handles[0]])
  const leveragePass = asClearBool(decrypted.clearValues[handles[1]])
  const drawdownPass = asClearBool(decrypted.clearValues[handles[2]])

  onHash(
    'publishBits',
    await writeBook(clients, 'publishBits', [hedgePass, leveragePass, drawdownPass, decrypted.decryptionProof]),
  )

  return { hedgePass, leveragePass, drawdownPass }
}

export async function wrapCusdc(
  clients: LiveClients,
  amount: bigint,
): Promise<Hex> {
  if (amount <= 0n) throw new Error('Wrap amount must be greater than zero.')
  const wrapped = clients.sdk.createWrappedToken(CUSDC_MOCK)
  const result = await wrapped.shield(amount)
  return result.txHash
}

export async function unwrapCusdc(
  clients: LiveClients,
  amount: bigint,
): Promise<Hex> {
  if (amount <= 0n) throw new Error('Unwrap amount must be greater than zero.')
  const wrapped = clients.sdk.createWrappedToken(CUSDC_MOCK)
  const result = await wrapped.unshield(amount)
  return result.txHash
}

export async function usdcDecimals(clients: LiveClients): Promise<number> {
  const wrapped = clients.sdk.createWrappedToken(CUSDC_MOCK)
  return wrapped.decimals()
}

export { CoverbitBookAbi, CoverbitMarkOracleAbi }
