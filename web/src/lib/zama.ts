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
import {
  BSC_TESTNET_ADD_CHAIN,
  BSC_TESTNET_CHAIN_ID,
  BSC_TESTNET_RPC,
  CUSDC_MOCK,
} from './addresses'
import { parseAddress, runtimeConfig } from './config'
import CoverbitBookAbi from '../abi/CoverbitBook.json'
import CoverbitMarkOracleAbi from '../abi/CoverbitMarkOracle.json'
import type { BookInput, HedgeSide, RiskBits } from './risk'
import { getWalletProvider } from './wallet'
import { friendlyError } from './errors'
import type { EIP1193Provider } from 'viem'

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

export type TxStatus = 'submitted' | 'confirmed' | 'failed'
export type TxHandler = (label: string, hash: Hex, status: TxStatus) => void
export type RelayerHandler = (action: string, status: 'started' | 'ok' | 'failed', detail?: string) => void

function rpcUrl() {
  return import.meta.env.VITE_BSC_RPC || runtimeConfig().rpc || BSC_TESTNET_RPC
}

export function bookAddress(): Address | null {
  return parseAddress(import.meta.env.VITE_COVERBIT_BOOK) ?? parseAddress(runtimeConfig().book)
}

export function oracleAddress(): Address | null {
  return parseAddress(import.meta.env.VITE_COVERBIT_ORACLE) ?? parseAddress(runtimeConfig().oracle)
}

export function liveDeskReady(): boolean {
  return Boolean(bookAddress() && oracleAddress())
}

export function publicClient(): PublicClient {
  return createPublicClient({
    chain: bscTestnetViem,
    transport: http(rpcUrl()),
  })
}

export function errorMessage(cause: unknown, fallback: string): string {
  return friendlyError(cause, fallback)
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

function walletErrorCode(cause: unknown): number | null {
  if (cause && typeof cause === 'object' && 'code' in cause) {
    const code = (cause as { code?: unknown }).code
    return typeof code === 'number' ? code : null
  }
  return null
}

function requireProvider(): EIP1193Provider {
  const provider = getWalletProvider()
  if (!provider) {
    throw new Error('No wallet connected. Use Connect wallet, or stay on the labeled local demo path.')
  }
  return provider
}

export async function readInjectedChainId(): Promise<number | null> {
  const provider = getWalletProvider()
  if (!provider) return null
  const chainId = (await provider.request({ method: 'eth_chainId' })) as string
  const parsed = Number.parseInt(chainId, 16)
  return Number.isFinite(parsed) ? parsed : null
}

export async function ensureBscTestnet(): Promise<number> {
  const provider = requireProvider()
  const current = await readInjectedChainId()
  if (current === BSC_TESTNET_CHAIN_ID) return current
  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: BSC_TESTNET_ADD_CHAIN.chainId }],
    })
  } catch (cause) {
    if (walletErrorCode(cause) === 4902) {
      await provider.request({
        method: 'wallet_addEthereumChain',
        params: [BSC_TESTNET_ADD_CHAIN],
      })
    } else {
      throw new Error('Switch the wallet to BNB Smart Chain testnet (chain id 97).')
    }
  }
  const after = await readInjectedChainId()
  if (after !== BSC_TESTNET_CHAIN_ID) {
    throw new Error('Wallet is not on BNB Smart Chain testnet (chain id 97).')
  }
  return after
}

export async function connectWallet(): Promise<Address> {
  const provider = requireProvider()
  const accounts = (await provider.request({ method: 'eth_requestAccounts' })) as string[]
  if (!accounts[0]) throw new Error('Wallet returned no account.')
  await ensureBscTestnet()
  return accounts[0] as Address
}

export async function createZamaSdk(account: Address, onRelayer?: RelayerHandler): Promise<LiveClients> {
  const provider = requireProvider()
  await ensureBscTestnet()
  const client = publicClient()
  const walletClient = createWalletClient({
    account,
    chain: bscTestnetViem,
    transport: custom(provider),
  })
  const chain = { ...bscTestnet, network: rpcUrl() }
  onRelayer?.('open Zama SDK session', 'started', `Relayer ${bscTestnet.relayerUrl ?? 'https://relayer.testnet.zama.org'}`)
  try {
    const config = createConfig({
      chains: [chain],
      publicClient: client,
      walletClient,
      ethereum: provider as never,
      relayers: { [chain.id]: web() },
    })
    const sdk = new ZamaSDK(config)
    onRelayer?.('open Zama SDK session', 'ok', 'SDK bound to the Zama testnet relayer with no API key.')
    return { sdk, publicClient: client, walletClient, account }
  } catch (cause) {
    onRelayer?.(
      'open Zama SDK session',
      'failed',
      cause instanceof Error ? cause.message : 'Zama SDK session failed.',
    )
    throw cause
  }
}

export async function encryptBookField(
  sdk: ZamaSDK,
  contractAddress: Address,
  userAddress: Address,
  value: bigint,
  type: 'euint64' | 'euint8',
  label = 'book field',
  onRelayer?: RelayerHandler,
): Promise<EncryptedField> {
  onRelayer?.(`encrypt ${label}`, 'started', 'Zama relayer encrypts the input and returns a handle plus proof.')
  try {
    const encrypted = await sdk.encrypt({
      values: [{ value, type }],
      contractAddress,
      userAddress,
    })
    onRelayer?.(`encrypt ${label}`, 'ok', 'Ciphertext handle received from the Zama relayer.')
    return {
      handle: encrypted.encryptedValues[0] as Hex,
      proof: encrypted.inputProof as Hex,
    }
  } catch (cause) {
    onRelayer?.(
      `encrypt ${label}`,
      'failed',
      cause instanceof Error ? cause.message : 'Zama encrypt failed.',
    )
    throw cause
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
  const receipt = await Promise.race([
    client.waitForTransactionReceipt({ hash }),
    new Promise<never>((_, reject) => {
      setTimeout(() => {
        reject(new Error(`Timed out waiting for confirmation of ${hash}. Check BscScan testnet, then retry.`))
      }, 120_000)
    }),
  ])
  if (receipt.status !== 'success') throw new Error(`Transaction reverted: ${hash}`)
  return receipt
}

async function writeBook(
  clients: LiveClients,
  functionName: string,
  args: readonly unknown[],
  onTx?: TxHandler,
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
  onTx?.(functionName, hash, 'submitted')
  try {
    await waitTx(clients.publicClient, hash)
    onTx?.(functionName, hash, 'confirmed')
    return hash
  } catch (cause) {
    onTx?.(functionName, hash, 'failed')
    throw cause
  }
}

async function confirmExternalTx(
  clients: LiveClients,
  label: string,
  hash: Hex,
  onTx?: TxHandler,
): Promise<Hex> {
  onTx?.(label, hash, 'submitted')
  try {
    await waitTx(clients.publicClient, hash)
    onTx?.(label, hash, 'confirmed')
    return hash
  } catch (cause) {
    onTx?.(label, hash, 'failed')
    throw cause
  }
}

function asUint(value: number, label: string): bigint {
  if (!Number.isFinite(value) || value < 0) throw new Error(`${label} must be a usable non-negative number.`)
  return BigInt(Math.trunc(value))
}

export async function recordLiveBook(
  clients: LiveClients,
  book: BookInput,
  auditor: string,
  onTx: TxHandler,
  onRelayer?: RelayerHandler,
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
    await writeBook(clients, 'openBook', [], onTx)
  }

  const inventory = await encryptBookField(
    clients.sdk,
    deployed,
    clients.account,
    asUint(book.inventory, 'Inventory'),
    'euint64',
    'inventory',
    onRelayer,
  )
  await writeBook(clients, 'setInventory', [inventory.handle, inventory.proof], onTx)

  const hedgeSize = await encryptBookField(
    clients.sdk,
    deployed,
    clients.account,
    asUint(book.hedgeSize, 'Hedge size'),
    'euint64',
    'hedge size',
    onRelayer,
  )
  const hedgeSide = await encryptBookField(
    clients.sdk,
    deployed,
    clients.account,
    asUint(book.hedgeSide, 'Hedge side'),
    'euint8',
    'hedge side',
    onRelayer,
  )
  await writeBook(clients, 'setHedge', [hedgeSize.handle, hedgeSize.proof, hedgeSide.handle, hedgeSide.proof], onTx)

  const collateral = await encryptBookField(
    clients.sdk,
    deployed,
    clients.account,
    asUint(book.collateral, 'Collateral'),
    'euint64',
    'collateral',
    onRelayer,
  )
  await writeBook(clients, 'setCollateral', [collateral.handle, collateral.proof], onTx)

  const entry = await encryptBookField(
    clients.sdk,
    deployed,
    clients.account,
    asUint(book.entryPrice, 'Entry price'),
    'euint64',
    'entry price',
    onRelayer,
  )
  await writeBook(clients, 'setEntryPrice', [entry.handle, entry.proof], onTx)

  const minBand = await encryptBookField(
    clients.sdk,
    deployed,
    clients.account,
    asUint(book.hedgeMinBps, 'Hedge band min'),
    'euint64',
    'hedge band min',
    onRelayer,
  )
  const maxBand = await encryptBookField(
    clients.sdk,
    deployed,
    clients.account,
    asUint(book.hedgeMaxBps, 'Hedge band max'),
    'euint64',
    'hedge band max',
    onRelayer,
  )
  await writeBook(clients, 'setHedgeBand', [minBand.handle, minBand.proof, maxBand.handle, maxBand.proof], onTx)

  const leverageCap = await encryptBookField(
    clients.sdk,
    deployed,
    clients.account,
    asUint(book.leverageCap, 'Leverage cap'),
    'euint64',
    'leverage cap',
    onRelayer,
  )
  await writeBook(clients, 'setLeverageCap', [leverageCap.handle, leverageCap.proof], onTx)

  const drawdownCap = await encryptBookField(
    clients.sdk,
    deployed,
    clients.account,
    asUint(book.drawdownCapBps, 'Drawdown cap'),
    'euint64',
    'drawdown cap',
    onRelayer,
  )
  await writeBook(clients, 'setDrawdownCap', [drawdownCap.handle, drawdownCap.proof], onTx)

  const auditorValue = auditor.trim()
  if (auditorValue) {
    const auditorAddress = asOwnerAddress(auditorValue)
    await writeBook(clients, 'setAuditor', [auditorAddress], onTx)
  }
}

function asClearNumber(value: unknown, label: string): number {
  if (typeof value === 'bigint') return Number(value)
  if (typeof value === 'number') return value
  if (typeof value === 'boolean') return value ? 1 : 0
  throw new Error(`Could not decrypt ${label}.`)
}

export async function decryptLiveBook(
  clients: LiveClients,
  owner: Address,
  onRelayer?: RelayerHandler,
): Promise<DecryptedBook> {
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

  onRelayer?.('permit decrypt book', 'started', 'Zama relayer decrypts owner handles after a signed permit.')
  let clear: Record<string, unknown>
  try {
    clear = (await clients.sdk.decryption.decryptValues(
      handles.map((encryptedValue) => ({ encryptedValue, contractAddress: deployed })),
    )) as Record<string, unknown>
    onRelayer?.('permit decrypt book', 'ok', 'Owner internals returned by the Zama relayer.')
  } catch (cause) {
    onRelayer?.(
      'permit decrypt book',
      'failed',
      cause instanceof Error ? cause.message : 'Permit decrypt failed.',
    )
    throw cause
  }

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
  onTx: TxHandler,
  onRelayer?: RelayerHandler,
): Promise<RiskBits> {
  const deployed = bookAddress()
  if (!deployed) throw new Error('No CoverbitBook address is configured.')

  await writeBook(clients, 'computeRisk', [clients.account], onTx)

  const state = await readPublicState(clients.account, clients.publicClient)
  if (!state.bitsRequested) {
    await writeBook(clients, 'requestBits', [], onTx)
  }

  const handles = (await clients.publicClient.readContract({
    address: deployed,
    abi: CoverbitBookAbi,
    functionName: 'bitHandles',
    args: [clients.account],
  })) as readonly [Hex, Hex, Hex]

  onRelayer?.('public decrypt bits', 'started', 'Zama relayer decrypts the three public bit handles.')
  let decrypted: Awaited<ReturnType<LiveClients['sdk']['decryption']['decryptPublicValues']>>
  try {
    decrypted = await clients.sdk.decryption.decryptPublicValues([handles[0], handles[1], handles[2]])
    onRelayer?.('public decrypt bits', 'ok', 'Public bits and KMS proof returned by the Zama relayer.')
  } catch (cause) {
    onRelayer?.(
      'public decrypt bits',
      'failed',
      cause instanceof Error ? cause.message : 'Public decrypt failed.',
    )
    throw cause
  }
  const hedgePass = asClearBool(decrypted.clearValues[handles[0]])
  const leveragePass = asClearBool(decrypted.clearValues[handles[1]])
  const drawdownPass = asClearBool(decrypted.clearValues[handles[2]])

  await writeBook(
    clients,
    'publishBits',
    [hedgePass, leveragePass, drawdownPass, decrypted.decryptionProof],
    onTx,
  )

  return { hedgePass, leveragePass, drawdownPass }
}

export async function wrapCusdc(
  clients: LiveClients,
  amount: bigint,
  onTx?: TxHandler,
): Promise<Hex> {
  if (amount <= 0n) throw new Error('Wrap amount must be greater than zero.')
  const wrapped = clients.sdk.createWrappedToken(CUSDC_MOCK)
  const result = await wrapped.shield(amount)
  return confirmExternalTx(clients, 'wrap USDCMock', result.txHash as Hex, onTx)
}

export async function unwrapCusdc(
  clients: LiveClients,
  amount: bigint,
  onTx?: TxHandler,
): Promise<Hex> {
  if (amount <= 0n) throw new Error('Unwrap amount must be greater than zero.')
  const wrapped = clients.sdk.createWrappedToken(CUSDC_MOCK)
  const result = await wrapped.unshield(amount)
  return confirmExternalTx(clients, 'unwrap cUSDCMock', result.txHash as Hex, onTx)
}

export async function usdcDecimals(clients: LiveClients): Promise<number> {
  const wrapped = clients.sdk.createWrappedToken(CUSDC_MOCK)
  return wrapped.decimals()
}

export { CoverbitBookAbi, CoverbitMarkOracleAbi }
