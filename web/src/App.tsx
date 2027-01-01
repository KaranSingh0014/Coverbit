import { useEffect, useMemo, useState } from 'react'
import { useConnect, useConnection, useDisconnect, useSwitchChain } from 'wagmi'
import {
  BSC_TESTNET_CHAIN_ID,
  CUSDC_MOCK,
  MARKET_ID_LABEL,
  USDC_MOCK,
  WRAPPERS_REGISTRY,
  ZAMA_TESTNET_RELAYER,
  explorerAddressUrl,
  explorerTxUrl,
} from './lib/addresses'
import { loadCoverbitConfig } from './lib/config'
import {
  loadRelayerHistory,
  loadTxHistory,
  nowStamp,
  saveRelayerHistory,
  saveTxHistory,
  type HistoryTx,
  type RelayerEvent,
} from './lib/history'
import { probeZamaRelayer, type RelayerProbe } from './lib/relayer'
import { WALLET_OPTIONS } from './lib/wagmi'
import { getWalletProvider, setActiveProvider, walletConnectProjectId } from './lib/wallet'
import type { EIP1193Provider } from 'viem'
import {
  SAMPLE_BREACH,
  SAMPLE_HEALTHY,
  computeRisk,
  formatBps,
  formatLeverage,
  type BookInput,
  type HedgeSide,
  type RiskBits,
  type RiskSnapshot,
} from './lib/risk'
import {
  asOwnerAddress,
  bookAddress,
  createZamaSdk,
  decryptLiveBook,
  ensureBscTestnet,
  errorMessage,
  liveDeskReady,
  oracleAddress,
  publishLiveBits,
  readInjectedChainId,
  readOracleMark,
  readPublicState,
  recordLiveBook,
  stampFromChain,
  unwrapCusdc,
  usdcDecimals,
  wrapCusdc,
  type DecryptedBook,
  type PublicBookState,
  type TxStatus,
} from './lib/zama'
import { friendlyError } from './lib/errors'

type View = 'owner' | 'lender'
type Mode = 'demo' | 'testnet'
type Status = 'idle' | 'loading' | 'error'

type TxItem = HistoryTx

type Session = {
  recorded: boolean
  permitted: boolean
  bitsReady: boolean
  recordedAt: string | null
  computedAt: string | null
  bitsAt: string | null
  auditor: string
  owner: string
}

const EMPTY_BOOK: BookInput = {
  inventory: 0,
  hedgeSize: 0,
  hedgeSide: 0,
  collateral: 0,
  entryPrice: 0,
  hedgeMinBps: 8_000,
  hedgeMaxBps: 10_000,
  leverageCap: 3,
  drawdownCapBps: 1_500,
}

const EMPTY_SESSION: Session = {
  recorded: false,
  permitted: false,
  bitsReady: false,
  recordedAt: null,
  computedAt: null,
  bitsAt: null,
  auditor: '',
  owner: 'demo-owner.coverbit',
}

function nowLabel() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC'
}

function bookInputError(book: BookInput, mark: number): string | null {
  const fields = [
    book.inventory,
    book.hedgeSize,
    book.collateral,
    book.entryPrice,
    book.hedgeMinBps,
    book.hedgeMaxBps,
    book.leverageCap,
    book.drawdownCapBps,
    mark,
  ]
  if (fields.some((value) => !Number.isFinite(value))) {
    return 'Enter usable numbers for every book field and the public mark.'
  }
  if (book.inventory <= 0) return 'Spot inventory must be greater than zero.'
  if (book.hedgeSize < 0 || book.collateral < 0 || book.entryPrice < 0) {
    return 'Hedge, collateral, and entry must be usable non-negative numbers.'
  }
  if (book.hedgeMinBps < 0 || book.hedgeMaxBps < 0 || book.drawdownCapBps < 0) {
    return 'Hedge band and drawdown cap must be usable non-negative numbers.'
  }
  if (book.hedgeMinBps > book.hedgeMaxBps) return 'Hedge band min cannot exceed hedge band max.'
  if (book.leverageCap <= 0) return 'Leverage cap must be greater than zero.'
  if (mark <= 0) return 'Public mark must be greater than zero.'
  return null
}

function Field({
  id,
  label,
  hint,
  value,
  onChange,
  min = 0,
}: {
  id: string
  label: string
  hint: string
  value: number
  onChange: (value: number) => void
  min?: number
}) {
  return (
    <label className="field" htmlFor={id}>
      <span className="field-label">{label}</span>
      <input
        id={id}
        inputMode="numeric"
        min={min}
        type="number"
        value={Number.isFinite(value) ? value : 0}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <span className="field-hint">{hint}</span>
    </label>
  )
}

function Bit({ label, pass, pending }: { label: string; pass: boolean; pending: boolean }) {
  const state = pending ? 'pending' : pass ? 'pass' : 'fail'
  const text = pending ? 'Awaiting bit' : pass ? 'Pass' : 'Fail'
  return (
    <article className={`bit bit-${state}`}>
      <p className="bit-kicker">{label}</p>
      <p className="bit-value">{text}</p>
    </article>
  )
}

export default function App() {
  const [configReady, setConfigReady] = useState(false)
  const deployedBook = configReady ? bookAddress() : null
  const deployedOracle = configReady ? oracleAddress() : null
  const configured = Boolean(deployedBook && deployedOracle)
  const [mode, setMode] = useState<Mode>('demo')
  const [view, setView] = useState<View>('owner')
  const [status, setStatus] = useState<Status>('idle')
  const [error, setError] = useState<string | null>(null)
  const [injectedChainId, setInjectedChainId] = useState<number | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const connection = useConnection()
  const wallet = connection.isConnected && connection.address ? connection.address : null
  const walletName = wallet ? (connection.connector?.name ?? 'Wallet') : null
  const chainId =
    injectedChainId ?? (typeof connection.chainId === 'number' ? connection.chainId : null)
  const { connectors, connectAsync } = useConnect()
  const { disconnectAsync } = useDisconnect()
  const { switchChainAsync } = useSwitchChain()
  const walletConnectReady = Boolean(walletConnectProjectId())
  const [mark, setMark] = useState(600)
  const [book, setBook] = useState<BookInput>(EMPTY_BOOK)
  const [session, setSession] = useState<Session>(EMPTY_SESSION)
  const [fillLabel, setFillLabel] = useState('No book recorded')
  const [notice, setNotice] = useState<string | null>(null)
  const [txs, setTxs] = useState<TxItem[]>(() => loadTxHistory())
  const [relayerEvents, setRelayerEvents] = useState<RelayerEvent[]>(() => loadRelayerHistory())
  const [relayerProbe, setRelayerProbe] = useState<RelayerProbe | null>(null)
  const [relayerChecking, setRelayerChecking] = useState(false)
  const busy = status === 'loading'
  const [lenderOwner, setLenderOwner] = useState('')
  const [wrapAmount, setWrapAmount] = useState(0)
  const [chainBits, setChainBits] = useState<RiskBits | null>(null)
  const [internals, setInternals] = useState<DecryptedBook | null>(null)
  const [publicBook, setPublicBook] = useState<PublicBookState | null>(null)

  const snapshot: RiskSnapshot | null = useMemo(() => {
    if (!session.recorded) return null
    if (mode === 'testnet' && internals) return computeRisk(internals, mark)
    return computeRisk(book, mark)
  }, [book, internals, mark, mode, session.recorded])

  const bits: RiskBits | null = mode === 'testnet' ? chainBits : snapshot

  useEffect(() => {
    loadCoverbitConfig()
      .then(() => {
        setConfigReady(true)
        if (liveDeskReady()) setMode('testnet')
      })
      .catch(() => setConfigReady(true))
  }, [])

  useEffect(() => {
    saveTxHistory(txs)
  }, [txs])

  useEffect(() => {
    saveRelayerHistory(relayerEvents)
  }, [relayerEvents])

  useEffect(() => {
    void checkRelayer()
  }, [])

  useEffect(() => {
    if (!connection.isConnected || !connection.address) {
      setActiveProvider(null)
      return
    }

    let cancelled = false
    let provider: EIP1193Provider | null = null
    const onAccounts = (...args: unknown[]) => {
      const accounts = args[0] as string[] | undefined
      const next = accounts?.[0] ?? null
      if (next) setSession((current) => ({ ...current, owner: next }))
    }
    const onChain = (...args: unknown[]) => {
      const value = args[0]
      const parsed = typeof value === 'string' ? Number.parseInt(value, 16) : Number(value)
      setInjectedChainId(Number.isFinite(parsed) ? parsed : null)
    }

    connection.connector
      ?.getProvider()
      .then((next) => {
        if (cancelled) return
        provider = next as EIP1193Provider
        setActiveProvider(provider)
        provider.on?.('accountsChanged', onAccounts)
        provider.on?.('chainChanged', onChain)
        return readInjectedChainId()
      })
      .then((nextChain) => {
        if (!cancelled && typeof nextChain === 'number') setInjectedChainId(nextChain)
      })
      .catch(() => undefined)

    return () => {
      cancelled = true
      provider?.removeListener?.('accountsChanged', onAccounts)
      provider?.removeListener?.('chainChanged', onChain)
    }
  }, [connection.address, connection.connector, connection.isConnected])

  useEffect(() => {
    if (mode !== 'testnet' || !deployedOracle) return
    readOracleMark()
      .then((next) => setMark(next))
      .catch((cause) => setError(errorMessage(cause, 'Could not read the public mark.')))
  }, [mode, deployedOracle])

  function rememberTx(label: string, hash: string, nextStatus: TxStatus) {
    setTxs((current) => {
      const existing = current.find((item) => item.hash === hash)
      const without = current.filter((item) => item.hash !== hash)
      return [{ label, hash, status: nextStatus, at: existing?.at ?? nowStamp() }, ...without].slice(0, 40)
    })
  }

  function rememberRelayer(action: string, nextStatus: RelayerEvent['status'], detail = '') {
    setRelayerEvents((current) =>
      [{ action, status: nextStatus, detail, at: nowStamp() }, ...current].slice(0, 40),
    )
  }

  async function checkRelayer() {
    setRelayerChecking(true)
    const probe = await probeZamaRelayer()
    setRelayerProbe(probe)
    rememberRelayer(
      'probe relayer',
      probe.ok ? 'reachable' : 'unreachable',
      probe.detail,
    )
    setRelayerChecking(false)
  }

  function applyPublicState(state: PublicBookState, owner: string) {
    setPublicBook(state)
    setMark(Number(state.mark) || mark)
    setSession((current) => ({
      ...current,
      recorded: state.open,
      bitsReady: state.bitsPublished,
      recordedAt: stampFromChain(state.recordedAt),
      computedAt: stampFromChain(state.computedAt),
      bitsAt: stampFromChain(state.bitsPublishedAt),
      auditor: state.auditor === '0x0000000000000000000000000000000000000000' ? current.auditor : state.auditor,
      owner,
    }))
    setChainBits(
      state.bitsPublished
        ? { hedgePass: state.hedgePass, leveragePass: state.leveragePass, drawdownPass: state.drawdownPass }
        : null,
    )
    if (state.open) {
      setFillLabel('User-entered inventory · encrypted book on BSC testnet')
    }
  }

  function patchBook(patch: Partial<BookInput>) {
    setBook((current) => ({ ...current, ...patch }))
    setSession((current) => ({ ...current, bitsReady: false, permitted: current.permitted }))
    if (mode === 'testnet') {
      setChainBits(null)
      setInternals(null)
    }
  }

  function switchMode(next: Mode) {
    setMode(next)
    setError(null)
    setNotice(null)
    setStatus('idle')
    setChainBits(null)
    setInternals(null)
    setPublicBook(null)
    setSession({
      ...EMPTY_SESSION,
      owner: wallet ?? 'demo-owner.coverbit',
    })
    setFillLabel('No book recorded')
  }

  function loadSample(kind: 'healthy' | 'breach') {
    setError(null)
    setNotice(null)
    setBook(kind === 'healthy' ? SAMPLE_HEALTHY : SAMPLE_BREACH)
    setFillLabel(
      kind === 'healthy'
        ? 'Simulated fill · labeled sample book, user-entered inventory'
        : 'Simulated fill · labeled breach book, user-entered inventory',
    )
    setSession({
      ...EMPTY_SESSION,
      owner: wallet ?? 'demo-owner.coverbit',
    })
    setChainBits(null)
    setInternals(null)
  }

  async function recordDemo() {
    setStatus('loading')
    setError(null)
    await new Promise((resolve) => setTimeout(resolve, 350))
    const invalid = bookInputError(book, mark)
    if (invalid) {
      setStatus('error')
      setError(invalid)
      return
    }
    setSession((current) => ({
      ...current,
      recorded: true,
      permitted: false,
      bitsReady: false,
      recordedAt: nowLabel(),
      computedAt: null,
      bitsAt: null,
      owner: wallet ?? 'demo-owner.coverbit',
    }))
    setFillLabel((current) =>
      current.startsWith('Simulated') ? current : 'User-entered inventory · local demo, not an attested fill',
    )
    rememberRelayer(
      'local demo record',
      'idle',
      'Labeled local demo. This path does not call the Zama relayer.',
    )
    setNotice('Book recorded in the labeled local demo. Permit decrypt to read internals, then request public bits.')
    setStatus('idle')
  }

  async function permitDecrypt() {
    if (!session.recorded) {
      setError('Record a book before requesting a permit decrypt.')
      return
    }
    setStatus('loading')
    setError(null)
    if (mode === 'demo') {
      await new Promise((resolve) => setTimeout(resolve, 300))
      setSession((current) => ({ ...current, permitted: true }))
      rememberRelayer(
        'local demo permit decrypt',
        'idle',
        'Labeled local demo. Internals are shown in the clear. No Zama permit was requested.',
      )
      setNotice('Permit decrypt complete. Owner internals are visible on this desk only.')
      setStatus('idle')
      return
    }
    if (!deployedBook) {
      setStatus('error')
      setError('No CoverbitBook address is configured. Stay on the labeled local demo path.')
      return
    }
    if (!wallet) {
      setStatus('error')
      setError('Connect a wallet on BSC testnet before a permit decrypt.')
      return
    }
    if (chainId !== null && chainId !== BSC_TESTNET_CHAIN_ID) {
      setStatus('error')
      setError('Switch the wallet to BNB Smart Chain testnet (chain id 97) before a permit decrypt.')
      return
    }
    try {
      const clients = await createZamaSdk(wallet as `0x${string}`, rememberRelayer)
      const owner = asOwnerAddress(session.owner || wallet)
      const decrypted = await decryptLiveBook(clients, owner, rememberRelayer)
      setInternals(decrypted)
      setBook(decrypted)
      setSession((current) => ({ ...current, permitted: true }))
      setNotice('Permit decrypt complete. Owner internals are visible on this desk only.')
      setStatus('idle')
    } catch (cause) {
      setStatus('error')
      setError(friendlyError(cause, 'Permit decrypt failed.'))
    }
  }

  async function publishBits() {
    if (!session.recorded) {
      setError('Record a book before requesting public bits.')
      return
    }
    setStatus('loading')
    setError(null)
    if (mode === 'demo') {
      await new Promise((resolve) => setTimeout(resolve, 400))
      const stamp = nowLabel()
      setSession((current) => ({
        ...current,
        bitsReady: true,
        computedAt: stamp,
        bitsAt: stamp,
      }))
      rememberRelayer(
        'local demo public bits',
        'idle',
        'Labeled local demo. Bits are computed in the clear. No Zama public decrypt ran.',
      )
      setNotice('Public bits published. A lender can read pass or fail without seeing the book.')
      setStatus('idle')
      return
    }
    if (!deployedBook) {
      setStatus('error')
      setError('No CoverbitBook address is configured. Stay on the labeled local demo path.')
      return
    }
    if (!wallet) {
      setStatus('error')
      setError('Connect a wallet on BSC testnet before requesting public bits.')
      return
    }
    if (chainId !== null && chainId !== BSC_TESTNET_CHAIN_ID) {
      setStatus('error')
      setError('Switch the wallet to BNB Smart Chain testnet (chain id 97) before requesting public bits.')
      return
    }
    try {
      const clients = await createZamaSdk(wallet as `0x${string}`, rememberRelayer)
      const published = await publishLiveBits(clients, rememberTx, rememberRelayer)
      const state = await readPublicState(clients.account, clients.publicClient)
      applyPublicState(state, clients.account)
      setChainBits(published)
      setNotice('Public bits published. A lender can read pass or fail without seeing the book.')
      setStatus('idle')
    } catch (cause) {
      setStatus('error')
      setError(friendlyError(cause, 'Public bit publication failed.'))
    }
  }

  async function connect() {
    if (wallet && wrongChain) {
      setStatus('loading')
      setError(null)
      try {
        await switchChainAsync({ chainId: BSC_TESTNET_CHAIN_ID })
        await ensureProviderOnTestnet()
        setInjectedChainId(BSC_TESTNET_CHAIN_ID)
        setNotice(`Wallet switched to BNB Smart Chain testnet (chain ${BSC_TESTNET_CHAIN_ID}).`)
        setStatus('idle')
      } catch (cause) {
        setStatus('error')
        setError(friendlyError(cause, 'Chain switch failed.'))
      }
      return
    }
    if (wallet) {
      setStatus('loading')
      setError(null)
      try {
        await disconnectAsync()
        setActiveProvider(null)
        setInjectedChainId(null)
        setNotice('Wallet disconnected.')
        setStatus('idle')
      } catch (cause) {
        setStatus('error')
        setError(friendlyError(cause, 'Wallet disconnect failed.'))
      }
      return
    }
    setPickerOpen(true)
    setError(null)
  }

  async function ensureProviderOnTestnet() {
    const provider = getWalletProvider()
    if (!provider) return
    await ensureBscTestnet()
  }

  async function connectWith(optionId: string) {
    const option = WALLET_OPTIONS.find((item) => item.id === optionId)
    if (!option) return
    if (option.id === 'walletConnect' && !walletConnectReady) {
      setError('WalletConnect needs VITE_WALLETCONNECT_PROJECT_ID. MetaMask, Binance Wallet, and Coinbase Wallet still work.')
      return
    }
    const connector =
      connectors.find((item) => item.id === option.connectorId) ??
      connectors.find((item) => item.name === option.name)
    if (!connector) {
      setError(`${option.name} is not available in this browser.`)
      return
    }
    setStatus('loading')
    setError(null)
    try {
      const result = await connectAsync({ connector, chainId: BSC_TESTNET_CHAIN_ID })
      const provider = (await connector.getProvider()) as EIP1193Provider
      setActiveProvider(provider)
      try {
        await switchChainAsync({ chainId: BSC_TESTNET_CHAIN_ID })
      } catch {
        await ensureBscTestnet()
      }
      const account = result.accounts[0]
      setInjectedChainId(BSC_TESTNET_CHAIN_ID)
      setSession((current) => ({ ...current, owner: account }))
      setLenderOwner((current) => current || account)
      setPickerOpen(false)
      setNotice(`${option.name} connected on BNB Smart Chain testnet (chain ${BSC_TESTNET_CHAIN_ID}).`)
      setStatus('idle')
    } catch (cause) {
      setStatus('error')
      setError(friendlyError(cause, `${option.name} connection failed.`))
    }
  }

  async function recordOnchain() {
    if (!deployedBook) {
      setStatus('error')
      setError('No CoverbitBook address is configured. Stay on the labeled local demo path.')
      return
    }
    if (!wallet) {
      setStatus('error')
      setError('Connect a wallet on BSC testnet before encrypting a live book.')
      return
    }
    if (chainId !== null && chainId !== BSC_TESTNET_CHAIN_ID) {
      setStatus('error')
      setError('Switch the wallet to BNB Smart Chain testnet (chain id 97) before encrypting a live book.')
      return
    }
    const invalid = bookInputError(book, mark)
    if (invalid) {
      setStatus('error')
      setError(invalid)
      return
    }
    setStatus('loading')
    setError(null)
    try {
      const clients = await createZamaSdk(wallet as `0x${string}`, rememberRelayer)
      await recordLiveBook(clients, book, session.auditor, rememberTx, rememberRelayer)
      const state = await readPublicState(clients.account, clients.publicClient)
      applyPublicState(state, clients.account)
      setSession((current) => ({ ...current, recorded: true, permitted: false, bitsReady: false }))
      setInternals(null)
      setChainBits(null)
      setFillLabel((current) =>
        current.startsWith('Simulated')
          ? current
          : 'User-entered inventory · encrypted book on BSC testnet, not an attested fill',
      )
      setNotice(
        'Encrypted book submitted. Collateral is a self-reported encrypted input. Permit decrypt to read internals, then request public bits.',
      )
      setStatus('idle')
    } catch (cause) {
      setStatus('error')
      setError(friendlyError(cause, 'Live book submission failed.'))
    }
  }

  async function queryLender() {
    if (!deployedBook) {
      setStatus('error')
      setError('No CoverbitBook address is configured. Stay on the labeled local demo path.')
      return
    }
    setStatus('loading')
    setError(null)
    try {
      const owner = asOwnerAddress(lenderOwner || wallet || '')
      const state = await readPublicState(owner)
      applyPublicState(state, owner)
      setNotice('Lender view loaded public state and published bits only.')
      setStatus('idle')
    } catch (cause) {
      setStatus('error')
      setError(friendlyError(cause, 'Public book read failed.'))
    }
  }

  async function wrapOrUnwrap(kind: 'wrap' | 'unwrap') {
    if (!wallet) {
      setStatus('error')
      setError('Connect a wallet on BSC testnet before wrapping USDCMock.')
      return
    }
    if (chainId !== null && chainId !== BSC_TESTNET_CHAIN_ID) {
      setStatus('error')
      setError('Switch the wallet to BNB Smart Chain testnet (chain id 97) before wrapping.')
      return
    }
    if (wrapAmount <= 0) {
      setStatus('error')
      setError('Wrap amount must be greater than zero.')
      return
    }
    setStatus('loading')
    setError(null)
    try {
      const clients = await createZamaSdk(wallet as `0x${string}`, rememberRelayer)
      const decimals = await usdcDecimals(clients)
      const amount = BigInt(Math.round(wrapAmount * 10 ** decimals))
      if (kind === 'wrap') await wrapCusdc(clients, amount, rememberTx)
      else await unwrapCusdc(clients, amount, rememberTx)
      setNotice(
        kind === 'wrap'
          ? `Wrapped ${wrapAmount} USDCMock into cUSDCMock. The wrap amount is a public leak. Book collateral stays a self-reported encrypted input.`
          : `Unwrapped ${wrapAmount} cUSDCMock into USDCMock. The unwrap amount is a public leak. Book collateral stays a self-reported encrypted input.`,
      )
      setStatus('idle')
    } catch (cause) {
      setStatus('error')
      setError(friendlyError(cause, kind === 'wrap' ? 'Wrap failed.' : 'Unwrap failed.'))
    }
  }

  const disconnected = mode === 'testnet' && !wallet
  const wrongChain = mode === 'testnet' && wallet !== null && chainId !== null && chainId !== BSC_TESTNET_CHAIN_ID
  const empty = !session.recorded
  const bitsPending = !session.bitsReady
  const shownInternals = internals ?? book
  const latestTx = txs[0] ?? null
  const pathLabel = !configReady
    ? 'Loading address config'
    : mode === 'demo'
      ? 'Labeled local demo'
      : configured
        ? 'Configured BSC testnet'
        : 'Testnet selected, addresses missing'

  return (
    <div className="desk">
      <a className="skip" href="#main">
        Skip to desk
      </a>
      <header className="top">
        <div>
          <p className="eyebrow">Confidential onchain finance · BNB Smart Chain testnet 97</p>
          <h1>Coverbit</h1>
          <p className="problem-line">
            Coverbit lets BNB Chain treasuries and market makers prove hedge, leverage, and drawdown
            limits to a lender without revealing the book.
          </p>
          <p className="lede">
            A treasury records an encrypted spot book and hedge. A lender asks three questions. The chain
            answers with public bits.
          </p>
          <nav className="jump" aria-label="Hackathon sections">
            <a href="#judge">Judge path</a>
            <a href="#main">Desk</a>
            <a href="#dashboard">Dashboard</a>
            <a href="#problem">Problem</a>
            <a href="#solution">Solution</a>
            <a href="#how">How it works</a>
            <a href="#bnb">BNB Chain</a>
            <a href="#deploy">Deploy</a>
            <a href="#architecture">Architecture</a>
            <a href="#mainnet">Mainnet path</a>
            <a href="#walkthrough">Walkthrough</a>
            <a href="#privacy">Privacy</a>
          </nav>
        </div>
        <div className="top-meta">
          <p>
            Market <strong>{MARKET_ID_LABEL}</strong>
          </p>
          <p>
            Public mark <strong>{mark}</strong>
          </p>
          <p className="quiet">Labeled test oracle · simulated price</p>
        </div>
      </header>

      <section className="panel judge-panel" id="judge" aria-labelledby="judge-heading">
        <div className="panel-head">
          <h2 id="judge-heading">Judge path</h2>
          <p className="quiet">
            Four clicks on the labeled local demo. The hosted desk can run this path today. Live FHE still
            needs verified CoverbitBook and CoverbitMarkOracle addresses.
          </p>
        </div>
        <ol className="arch-steps">
          <li>Stay on Local demo. Load the labeled healthy sample, record the book, permit decrypt, then request public bits. Expect Pass / Pass / Pass.</li>
          <li>Switch to Lender view. Inventory, hedge, entry, and liquidation stay hidden. Only the three bits remain.</li>
          <li>Load the labeled breach sample and request bits again. Expect Fail on the broken checks.</li>
          <li>Open BSC testnet. If addresses are unset, the desk says so and does not invent them.</li>
        </ol>
        <p className="judge-jump">
          <a href="#main">Open the desk</a>
        </p>
      </section>

      <div className="banner" role="status">
        {mode === 'demo'
          ? 'Local demo mode. Fills, inventory, and the mark are simulated or user-entered. This is not a live Zama or BSC deployment.'
          : configured
            ? `Testnet path. CoverbitBook ${deployedBook}. Oracle ${deployedOracle}. Relayer ${ZAMA_TESTNET_RELAYER}.`
            : 'Testnet path selected, but CoverbitBook and CoverbitMarkOracle are not deployed from this workspace. No funded PRIVATE_KEY was available, so no addresses are invented. The desk stays on the labeled local demo until real addresses are configured.'}
      </div>

      <div className="toolbar">
        <div className="seg" role="tablist" aria-label="Desk mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'demo'}
            className={mode === 'demo' ? 'on' : ''}
            onClick={() => switchMode('demo')}
          >
            Local demo
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'testnet'}
            className={mode === 'testnet' ? 'on' : ''}
            onClick={() => switchMode('testnet')}
          >
            BSC testnet
          </button>
        </div>
        <div className="seg" role="tablist" aria-label="Viewer">
          <button
            type="button"
            role="tab"
            aria-selected={view === 'owner'}
            className={view === 'owner' ? 'on' : ''}
            onClick={() => setView('owner')}
          >
            Owner desk
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'lender'}
            className={view === 'lender' ? 'on' : ''}
            onClick={() => setView('lender')}
          >
            Lender view
          </button>
        </div>
        <button type="button" className="ghost" onClick={connect}>
          {wallet
            ? wrongChain
              ? 'Switch to BSC testnet'
              : `${walletName ?? 'Wallet'} ${wallet.slice(0, 6)}…${wallet.slice(-4)}`
            : 'Connect wallet'}
        </button>
      </div>

      {pickerOpen ? (
        <section className="panel wallet-picker" aria-labelledby="wallet-heading">
          <div className="panel-head">
            <h2 id="wallet-heading">Connect a wallet</h2>
            <p className="quiet">
              MetaMask, Binance Wallet, Coinbase Wallet, or WalletConnect. Every option switches to chain 97.
              If a wallet is missing, install it and retry. WalletConnect stays off until
              VITE_WALLETCONNECT_PROJECT_ID or coverbit.config.json walletConnectProjectId is set. No
              project ID is invented here.
            </p>
          </div>
          <div className="wallet-options">
            {WALLET_OPTIONS.map((option) => {
              const disabled = option.id === 'walletConnect' && !walletConnectReady
              return (
                <button
                  key={option.id}
                  type="button"
                  className="ghost"
                  disabled={disabled}
                  onClick={() => connectWith(option.id)}
                >
                  {option.name}
                  {disabled ? ' · needs VITE_WALLETCONNECT_PROJECT_ID' : ''}
                </button>
              )
            })}
          </div>
          <button type="button" className="ghost" onClick={() => setPickerOpen(false)}>
            Cancel
          </button>
        </section>
      ) : null}

      {status === 'loading' ? (
        <p className="notice notice-loading" role="status">
          <span className="spinner" aria-hidden="true" />
          Working on the desk…
        </p>
      ) : null}
      {error ? (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="notice" role="status">
          {notice}
        </p>
      ) : null}
      {txs[0] ? (
        <p className="notice" role="status">
          Latest transaction {txs[0].label} · {txs[0].status} ·{' '}
          <a href={explorerTxUrl(txs[0].hash)} target="_blank" rel="noreferrer">
            {txs[0].hash}
          </a>
        </p>
      ) : null}
      {mode === 'testnet' && !configured ? (
        <p className="notice" role="status">
          Live encrypt is blocked until CoverbitBook and CoverbitMarkOracle addresses are configured. Switch
          back to Local demo to keep using the labeled sample books.
        </p>
      ) : null}
      {disconnected ? (
        <p className="notice" role="status">
          No wallet connected. Connect MetaMask, Binance Wallet, Coinbase Wallet, or WalletConnect on chain 97, or switch back to the labeled local demo.
        </p>
      ) : null}
      {wrongChain ? (
        <p className="notice notice-error" role="alert">
          Wallet is on chain {chainId}. Switch to BNB Smart Chain testnet (chain id 97) before a live
          contract call.
        </p>
      ) : null}

      <main id="main" className="grid">
        <section className="panel" aria-labelledby="book-heading">
          <div className="panel-head">
            <h2 id="book-heading">{view === 'owner' ? 'Owner book' : 'What a lender can see'}</h2>
            <p className="quiet">{fillLabel}</p>
          </div>

          {view === 'owner' ? (
            <>
              <div className="sample-row">
                <button type="button" onClick={() => loadSample('healthy')} disabled={busy}>
                  Load labeled healthy sample
                </button>
                <button type="button" className="ghost" onClick={() => loadSample('breach')} disabled={busy}>
                  Load labeled breach sample
                </button>
              </div>
              <div className="fields">
                <Field
                  id="inventory"
                  label="Spot inventory"
                  hint="User-entered. Encrypted on chain."
                  value={book.inventory}
                  onChange={(inventory) => patchBook({ inventory })}
                />
                <Field
                  id="hedge-size"
                  label="Hedge size"
                  hint="Encrypted. Lender never sees this."
                  value={book.hedgeSize}
                  onChange={(hedgeSize) => patchBook({ hedgeSize })}
                />
                <label className="field" htmlFor="hedge-side">
                  <span className="field-label">Hedge side</span>
                  <select
                    id="hedge-side"
                    value={book.hedgeSide}
                    onChange={(event) => patchBook({ hedgeSide: Number(event.target.value) as HedgeSide })}
                  >
                    <option value={0}>Short hedge</option>
                    <option value={1}>Long hedge</option>
                  </select>
                  <span className="field-hint">Encrypted side. 0 is short.</span>
                </label>
                <Field
                  id="collateral"
                  label="Collateral"
                  hint="Encrypted quote units. Self-reported. Wrap does not fund this field."
                  value={book.collateral}
                  onChange={(collateral) => patchBook({ collateral })}
                />
                <Field
                  id="entry"
                  label="Entry price"
                  hint="Encrypted. Simulated fill price in this desk."
                  value={book.entryPrice}
                  onChange={(entryPrice) => patchBook({ entryPrice })}
                />
                <Field
                  id="mark"
                  label="Public mark"
                  hint="Simulated public price from the labeled test oracle."
                  value={mark}
                  min={1}
                  onChange={setMark}
                />
                <Field
                  id="min-band"
                  label="Hedge band min (bps)"
                  hint="Encrypted limit. 8000 = 80%."
                  value={book.hedgeMinBps}
                  onChange={(hedgeMinBps) => patchBook({ hedgeMinBps })}
                />
                <Field
                  id="max-band"
                  label="Hedge band max (bps)"
                  hint="Encrypted limit. 10000 = 100%."
                  value={book.hedgeMaxBps}
                  onChange={(hedgeMaxBps) => patchBook({ hedgeMaxBps })}
                />
                <Field
                  id="lev-cap"
                  label="Leverage cap"
                  hint="Encrypted. 3 means 3× notional / collateral."
                  value={book.leverageCap}
                  onChange={(leverageCap) => patchBook({ leverageCap })}
                />
                <Field
                  id="dd-cap"
                  label="Drawdown cap (bps)"
                  hint="Encrypted. 1500 = 15% of collateral."
                  value={book.drawdownCapBps}
                  onChange={(drawdownCapBps) => patchBook({ drawdownCapBps })}
                />
              </div>
              <label className="field" htmlFor="auditor">
                <span className="field-label">Named auditor</span>
                <input
                  id="auditor"
                  type="text"
                  placeholder="0x… optional decrypt grant"
                  value={session.auditor}
                  onChange={(event) => setSession((current) => ({ ...current, auditor: event.target.value }))}
                />
                <span className="field-hint">Only this address can be granted book decrypt rights.</span>
              </label>
              {mode === 'testnet' ? (
                <>
                  <Field
                    id="wrap-amount"
                    label="Wrap / unwrap amount"
                    hint="Public leak. Shields USDCMock into cUSDCMock. Does not fund encrypted book collateral."
                    value={wrapAmount}
                    onChange={setWrapAmount}
                  />
                  <div className="actions">
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => wrapOrUnwrap('wrap')}
                      disabled={busy || !wallet || wrongChain}
                    >
                      Wrap USDCMock
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => wrapOrUnwrap('unwrap')}
                      disabled={busy || !wallet || wrongChain}
                    >
                      Unwrap cUSDCMock
                    </button>
                  </div>
                </>
              ) : null}
              <div className="actions">
                <button
                  type="button"
                  onClick={mode === 'demo' ? recordDemo : recordOnchain}
                  disabled={busy || (mode === 'testnet' && !configured)}
                >
                  {mode === 'demo' ? 'Record encrypted book' : 'Encrypt with Zama SDK'}
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={permitDecrypt}
                  disabled={!session.recorded || busy || (mode === 'testnet' && !configured)}
                >
                  Permit decrypt
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={publishBits}
                  disabled={!session.recorded || busy || (mode === 'testnet' && !configured)}
                >
                  Request public bits
                </button>
              </div>
            </>
          ) : (
            <>
              {mode === 'testnet' ? (
                <>
                  <label className="field" htmlFor="lender-owner">
                    <span className="field-label">Owner address</span>
                    <input
                      id="lender-owner"
                      type="text"
                      placeholder="0x… book owner"
                      value={lenderOwner || wallet || ''}
                      onChange={(event) => setLenderOwner(event.target.value)}
                    />
                    <span className="field-hint">Reads public state and published bits only.</span>
                  </label>
                  <div className="actions">
                    <button type="button" onClick={queryLender} disabled={busy || !configured}>
                      Read public book
                    </button>
                  </div>
                </>
              ) : null}
              <dl className="public-list">
                <div>
                  <dt>Owner</dt>
                  <dd>{wallet ?? session.owner}</dd>
                </div>
                <div>
                  <dt>Market id</dt>
                  <dd>{MARKET_ID_LABEL}</dd>
                </div>
                <div>
                  <dt>Public mark</dt>
                  <dd>
                    {mark} <span className="quiet">simulated</span>
                  </dd>
                </div>
                <div>
                  <dt>Book updated</dt>
                  <dd>{session.recordedAt ?? '—'}</dd>
                </div>
                <div>
                  <dt>Bits published</dt>
                  <dd>{session.bitsAt ?? '—'}</dd>
                </div>
                <div>
                  <dt>Auditor</dt>
                  <dd>{session.auditor || 'None granted'}</dd>
                </div>
                <div>
                  <dt>Hidden from this view</dt>
                  <dd>Inventory, hedge size, side, collateral, entry, limits, exact ratios</dd>
                </div>
              </dl>
            </>
          )}
        </section>

        <section className="panel" aria-labelledby="attest-heading">
          <div className="panel-head">
            <h2 id="attest-heading">Attestation</h2>
            <p className="quiet">Three bits only. Failed checks do not revert on secret values.</p>
          </div>

          {empty ? (
            <div className="empty">
              <p>No book on the desk.</p>
              <p className="quiet">Load a labeled sample or enter inventory, then record the book.</p>
            </div>
          ) : (
            <>
              <div className="bits">
                <Bit label="Hedge ratio in band" pass={Boolean(bits?.hedgePass)} pending={bitsPending} />
                <Bit label="Leverage under cap" pass={Boolean(bits?.leveragePass)} pending={bitsPending} />
                <Bit label="Drawdown under cap" pass={Boolean(bits?.drawdownPass)} pending={bitsPending} />
              </div>

              {view === 'owner' && session.permitted && snapshot ? (
                <dl className="public-list">
                  <div>
                    <dt>Inventory</dt>
                    <dd>{shownInternals.inventory}</dd>
                  </div>
                  <div>
                    <dt>Hedge</dt>
                    <dd>
                      {shownInternals.hedgeSize} {shownInternals.hedgeSide === 0 ? 'short' : 'long'}
                    </dd>
                  </div>
                  <div>
                    <dt>Collateral / entry</dt>
                    <dd>
                      {shownInternals.collateral} / {shownInternals.entryPrice}
                    </dd>
                  </div>
                  <div>
                    <dt>Hedge ratio</dt>
                    <dd>{formatBps(snapshot.hedgeRatioBps)}</dd>
                  </div>
                  <div>
                    <dt>Leverage</dt>
                    <dd>{formatLeverage(snapshot.leverage)}</dd>
                  </div>
                  <div>
                    <dt>Drawdown</dt>
                    <dd>{formatBps(snapshot.drawdownBps)}</dd>
                  </div>
                </dl>
              ) : null}

              {view === 'owner' && !session.permitted ? (
                <p className="quiet">Permit decrypt to read the book. Until then this desk shows bits only.</p>
              ) : null}

              {view === 'lender' ? (
                <p className="quiet">
                  Lender view. Size, side, entry, and liquidation stay encrypted. The bits are the product.
                  {mode === 'demo' ? ' These demo bits are computed in the clear and labeled as such.' : ''}
                </p>
              ) : null}
            </>
          )}
        </section>
      </main>

      <section className="panel status-panel" id="dashboard" aria-labelledby="status-heading">
        <div className="panel-head">
          <h2 id="status-heading">Desk dashboard</h2>
          <p className="quiet">
            Path, chain, contracts, Zama relayer, and the transaction history kept in this browser.
          </p>
        </div>
        <dl className="public-list status-list">
          <div>
            <dt>Path</dt>
            <dd>{pathLabel}</dd>
          </div>
          <div>
            <dt>Chain</dt>
            <dd>
              Target {BSC_TESTNET_CHAIN_ID}
              {chainId !== null ? ` · wallet ${chainId}` : ' · wallet not connected'}
            </dd>
          </div>
          <div>
            <dt>Wallet</dt>
            <dd>{wallet ?? 'Disconnected'}</dd>
          </div>
          <div>
            <dt>CoverbitBook</dt>
            <dd>
              {deployedBook ? (
                <a href={explorerAddressUrl(deployedBook)} target="_blank" rel="noreferrer">
                  {deployedBook}
                </a>
              ) : (
                'Not configured · missing deploy address'
              )}
            </dd>
          </div>
          <div>
            <dt>Mark oracle</dt>
            <dd>
              {deployedOracle ? (
                <a href={explorerAddressUrl(deployedOracle)} target="_blank" rel="noreferrer">
                  {deployedOracle}
                </a>
              ) : (
                'Not configured · missing deploy address · local simulated mark'
              )}
            </dd>
          </div>
          <div>
            <dt>Zama relayer</dt>
            <dd>
              <a href={ZAMA_TESTNET_RELAYER} target="_blank" rel="noreferrer">
                {ZAMA_TESTNET_RELAYER}
              </a>
              {relayerChecking
                ? ' · checking'
                : relayerProbe
                  ? relayerProbe.ok
                    ? ` · reachable HTTP ${relayerProbe.status}`
                    : ' · unreachable'
                  : ''}
            </dd>
          </div>
          <div>
            <dt>Latest tx</dt>
            <dd>
              {latestTx ? (
                <>
                  {latestTx.label} · {latestTx.status} ·{' '}
                  <a href={explorerTxUrl(latestTx.hash)} target="_blank" rel="noreferrer">
                    {latestTx.hash}
                  </a>
                </>
              ) : (
                'No transaction yet'
              )}
            </dd>
          </div>
        </dl>
        <div className="dash-actions">
          <button type="button" className="ghost" onClick={() => void checkRelayer()} disabled={relayerChecking}>
            {relayerChecking ? 'Checking relayer…' : 'Recheck Zama relayer'}
          </button>
          <button
            type="button"
            className="ghost"
            onClick={() => {
              setTxs([])
              setRelayerEvents([])
            }}
          >
            Clear dashboard history
          </button>
        </div>
        <div className="dash-grid">
          <div>
            <h3>Transaction history</h3>
            {txs.length === 0 ? (
              <p className="quiet">No onchain transactions yet. Live hashes appear here after a wallet signs on chain 97.</p>
            ) : (
              <ol className="tx-list" aria-label="Transaction history">
                {txs.map((item) => (
                  <li key={`${item.hash}-${item.status}`} className={`tx tx-${item.status}`}>
                    <span>{item.at}</span>
                    <span>{item.label}</span>
                    <span>{item.status}</span>
                    <a href={explorerTxUrl(item.hash)} target="_blank" rel="noreferrer">
                      {item.hash}
                    </a>
                  </li>
                ))}
              </ol>
            )}
          </div>
          <div>
            <h3>Zama relayer use</h3>
            <p className="quiet">
              Live encrypt, permit decrypt, and public bit decrypt go through {ZAMA_TESTNET_RELAYER}. The
              labeled local demo does not.
            </p>
            {relayerEvents.length === 0 ? (
              <p className="quiet">No relayer events yet.</p>
            ) : (
              <ol className="relayer-list" aria-label="Zama relayer activity">
                {relayerEvents.map((item, index) => (
                  <li key={`${item.at}-${item.action}-${index}`} className={`relayer relayer-${item.status}`}>
                    <span>{item.at}</span>
                    <span>{item.action}</span>
                    <span>{item.status}</span>
                    <span>{item.detail}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      </section>

      <section className="story" aria-label="Hackathon brief">
        <article className="panel" id="problem">
          <h2>Problem</h2>
          <p>
            A lender or allocator needs to know a treasury hedge is inside agreed limits. Publishing size,
            side, and liquidation price gets the book copied and hunted.
          </p>
        </article>
        <article className="panel" id="solution">
          <h2>Solution</h2>
          <p>
            Coverbit keeps inventory, hedge, collateral, entry, and limits encrypted with Zama FHE. The
            lender sees three public bits: hedge ratio, leverage, and drawdown.
          </p>
        </article>
        <article className="panel" id="how">
          <h2>How it works</h2>
          <p>
            The owner encrypts the book, CoverbitBook computes risk against a public mark, and only the
            three bits are published after a KMS proof. Failed checks do not revert on secret values.
          </p>
        </article>
        <article className="panel" id="bnb">
          <h2>BNB Chain integration</h2>
          <p>
            The live path runs on BNB Smart Chain testnet, chain id 97. MetaMask, Binance Wallet,
            Coinbase Wallet, or WalletConnect connect and switch chain. CoverbitBook and
            CoverbitMarkOracle take the encrypted writes, and each hash is shown through confirmation.
          </p>
        </article>
      </section>

      <section className="panel deploy-panel" id="deploy" aria-labelledby="deploy-heading">
        <div className="panel-head">
          <h2 id="deploy-heading">Testnet deploy status</h2>
          <p className="quiet">
            CoverbitBook and CoverbitMarkOracle stay unset until a funded deploy prints real addresses.
            This desk never invents them.
          </p>
        </div>
        <dl className="public-list">
          <div>
            <dt>CoverbitBook</dt>
            <dd>{deployedBook ?? 'Not deployed · missing address'}</dd>
          </div>
          <div>
            <dt>CoverbitMarkOracle</dt>
            <dd>{deployedOracle ?? 'Not deployed · missing address'}</dd>
          </div>
          <div>
            <dt>What is needed</dt>
            <dd>
              A funded BSC testnet PRIVATE_KEY in the local shell only, tBNB for gas, then forge script
              script/DeployCoverbit.s.sol --broadcast. Verify the printed addresses on BscScan testnet
              before putting them in coverbit.config.json or Vercel.
            </dd>
          </div>
          <div>
            <dt>Blocked here</dt>
            <dd>
              No funded PRIVATE_KEY was available on the build VM. The hosted desk stays on the labeled
              local demo.
            </dd>
          </div>
        </dl>
      </section>

      <section className="panel architecture-panel" id="architecture" aria-labelledby="architecture-heading">
        <div className="panel-head">
          <h2 id="architecture-heading">Architecture</h2>
          <p className="quiet">Owner wallet, Zama relayer, CoverbitBook, labeled oracle, and the lender bits.</p>
        </div>
        <ol className="arch-steps">
          <li>The owner wallet encrypts inventory, hedge, collateral, entry, and limits with the Zama SDK.</li>
          <li>The SDK talks to https://relayer.testnet.zama.org. BSC testnet needs no relayer API key.</li>
          <li>CoverbitBook stores ciphertext handles and grants ACL rights to the owner, plus an optional auditor.</li>
          <li>CoverbitMarkOracle posts a labeled simulated public mark. Positions stay encrypted.</li>
          <li>computeRisk uses FHE compares and selects. Failed checks do not revert on secret values.</li>
          <li>The owner requests public decrypt of three bits only. publishBits checks the KMS proof.</li>
          <li>A lender reads owner, market id, timestamps, public mark, and the three bits.</li>
        </ol>
      </section>

      <section className="panel mainnet-panel" id="mainnet" aria-labelledby="mainnet-heading">
        <div className="panel-head">
          <h2 id="mainnet-heading">Mainnet readiness path</h2>
          <p className="quiet">
            The hackathon desk stays on BSC testnet chain 97. Mainnet is a later path, not a live switch.
          </p>
        </div>
        <ol className="arch-steps">
          <li>Deploy and verify CoverbitBook and CoverbitMarkOracle on chain 97 first. That step is still blocked.</li>
          <li>
            Zama documents BSC mainnet chain 56 FHE contracts, including ACL
            0xf54F39596A0CADd7b6f3611053e710CC334f5bc9. Those are protocol addresses, not Coverbit deploys.
          </li>
          <li>
            This frontend SDK preset is bscTestnet only. A mainnet build needs a BSC mainnet FHE chain
            config and the mainnet relayer https://relayer.mainnet.zama.org, which uses relayer auth.
          </li>
          <li>Replace mock USDC wrappers, the labeled test oracle, and self-reported inventory with production inputs.</li>
          <li>Recheck HCU cost of computeRisk, add a real WalletConnect project ID, and keep PRIVATE_KEY off the frontend.</li>
        </ol>
      </section>

      <section className="panel walkthrough" id="walkthrough" aria-labelledby="walkthrough-heading">
        <div className="panel-head">
          <h2 id="walkthrough-heading">Walkthrough</h2>
          <p className="quiet">A desk tour for judges. The labeled local demo is the path this hosted site can run today.</p>
        </div>
        <video className="walkthrough-video" controls preload="metadata">
          <source src="/walkthrough.mp4" type="video/mp4" />
          <track kind="captions" src="/walkthrough.vtt" srcLang="en" label="English" default />
          Your browser cannot play the walkthrough video. Use the script below.
        </video>
        <ol className="walkthrough-script">
          <li>Read the hero line: Coverbit is for BNB Chain treasuries and market makers proving limits to a lender.</li>
          <li>Read the Judge path. The hosted site can run the labeled local demo today.</li>
          <li>Stay on Local demo. Load the labeled healthy sample, record the book, permit decrypt, then request public bits. Expect Pass / Pass / Pass.</li>
          <li>Switch to Lender view. Size, side, entry, and liquidation stay hidden. Only the three bits remain.</li>
          <li>Load the labeled breach sample and request bits again. Expect Fail on the broken checks.</li>
          <li>Open BSC testnet. If CoverbitBook and CoverbitMarkOracle are unset, the desk says the addresses are missing and does not invent them.</li>
          <li>Connect wallet lists MetaMask, Binance Wallet, Coinbase Wallet, and WalletConnect. WalletConnect needs a real project ID.</li>
          <li>The dashboard shows transaction history and whether the Zama testnet relayer is reachable. Live encrypt is the path that actually calls that relayer.</li>
          <li>Read the privacy model: what stays encrypted, who can decrypt, and the remaining leaks.</li>
        </ol>
      </section>

      <section className="panel leaks" id="privacy" aria-labelledby="leak-heading">
        <h2 id="leak-heading">Privacy model</h2>
        <div className="leak-grid">
          <div>
            <h3>Stays encrypted</h3>
            <p>Inventory, hedge size and side, collateral, entry, exact leverage, hedge ratio, drawdown, liquidation.</p>
          </div>
          <div>
            <h3>Public</h3>
            <p>Owner address, market id, timestamps, public mark, and the three result bits after decrypt.</p>
          </div>
          <div>
            <h3>Leaks</h3>
            <p>
              Wrap and unwrap amounts if USDCMock {USDC_MOCK.slice(0, 8)}… is shielded into cUSDCMock{' '}
              {CUSDC_MOCK.slice(0, 8)}…. Update timing. The bits themselves. RPC IP visibility. Wrappers registry{' '}
              {WRAPPERS_REGISTRY.slice(0, 8)}…. Book collateral stays a self-reported encrypted input.
            </p>
          </div>
          <div>
            <h3>Trust</h3>
            <p>
              Zama KMS and coprocessors process ciphertexts. Coverbit does not hide the book from those protocol
              parties. Oracle {deployedOracle ?? 'local demo'}.
              {publicBook ? ` Last public read mark ${publicBook.mark.toString()}.` : ''}
            </p>
          </div>
        </div>
        <dl className="public-list decrypt-list">
          <div>
            <dt>Owner</dt>
            <dd>Full book after a Zama permit decrypt</dd>
          </div>
          <div>
            <dt>Named auditor</dt>
            <dd>Full book only if the owner grants ACL</dd>
          </div>
          <div>
            <dt>Lender / public</dt>
            <dd>Owner address, market id, timestamps, public mark, and the three result bits</dd>
          </div>
          <div>
            <dt>Zama KMS</dt>
            <dd>Protocol parties that process ciphertexts. Coverbit does not hide the book from them.</dd>
          </div>
        </dl>
      </section>
    </div>
  )
}
