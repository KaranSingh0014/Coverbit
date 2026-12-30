import { useMemo, useState } from 'react'
import {
  CUSDC_MOCK,
  MARKET_ID_LABEL,
  USDC_MOCK,
  WRAPPERS_REGISTRY,
  ZAMA_TESTNET_RELAYER,
} from './lib/addresses'
import {
  SAMPLE_BREACH,
  SAMPLE_HEALTHY,
  computeRisk,
  formatBps,
  formatLeverage,
  type BookInput,
  type HedgeSide,
  type RiskSnapshot,
} from './lib/risk'
import { bookAddress, connectWallet, createZamaSdk, encryptBookField, oracleAddress } from './lib/zama'

type View = 'owner' | 'lender'
type Mode = 'demo' | 'testnet'
type Status = 'idle' | 'loading' | 'error'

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
  const deployedBook = bookAddress()
  const deployedOracle = oracleAddress()
  const [mode, setMode] = useState<Mode>('demo')
  const [view, setView] = useState<View>('owner')
  const [status, setStatus] = useState<Status>('idle')
  const [error, setError] = useState<string | null>(null)
  const [wallet, setWallet] = useState<string | null>(null)
  const [mark, setMark] = useState(600)
  const [book, setBook] = useState<BookInput>(EMPTY_BOOK)
  const [session, setSession] = useState<Session>(EMPTY_SESSION)
  const [fillLabel, setFillLabel] = useState('No book recorded')
  const [notice, setNotice] = useState<string | null>(null)

  const snapshot: RiskSnapshot | null = useMemo(() => {
    if (!session.recorded) return null
    return computeRisk(book, mark)
  }, [book, mark, session.recorded])

  function patchBook(patch: Partial<BookInput>) {
    setBook((current) => ({ ...current, ...patch }))
    setSession((current) => ({ ...current, bitsReady: false, permitted: current.permitted }))
  }

  function switchMode(next: Mode) {
    setMode(next)
    setError(null)
    setNotice(null)
    setStatus('idle')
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
  }

  async function recordDemo() {
    setStatus('loading')
    setError(null)
    await new Promise((resolve) => setTimeout(resolve, 350))
    if (book.inventory < 0 || book.hedgeSize < 0 || book.collateral < 0 || mark <= 0) {
      setStatus('error')
      setError('Inventory, hedge, collateral, and the public mark must be usable numbers.')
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
    await new Promise((resolve) => setTimeout(resolve, 300))
    setSession((current) => ({ ...current, permitted: true }))
    setNotice('Permit decrypt complete. Owner internals are visible on this desk only.')
    setStatus('idle')
  }

  async function publishBits() {
    if (!session.recorded) {
      setError('Record a book before requesting public bits.')
      return
    }
    setStatus('loading')
    setError(null)
    await new Promise((resolve) => setTimeout(resolve, 400))
    const stamp = nowLabel()
    setSession((current) => ({
      ...current,
      bitsReady: true,
      computedAt: stamp,
      bitsAt: stamp,
    }))
    setNotice('Public bits published. A lender can read pass or fail without seeing the book.')
    setStatus('idle')
  }

  async function connect() {
    setStatus('loading')
    setError(null)
    try {
      const account = await connectWallet()
      setWallet(account)
      setSession((current) => ({ ...current, owner: account }))
      setStatus('idle')
    } catch (cause) {
      setStatus('error')
      setError(cause instanceof Error ? cause.message : 'Wallet connection failed.')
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
    setStatus('loading')
    setError(null)
    try {
      const { sdk } = await createZamaSdk(wallet as `0x${string}`)
      await encryptBookField(sdk, deployedBook, wallet as `0x${string}`, BigInt(book.inventory), 'euint64')
      setError(
        'Zama SDK encrypted the inventory for CoverbitBook. Live transaction submission still needs a funded BSC testnet deployment.',
      )
      setStatus('idle')
    } catch (cause) {
      setStatus('error')
      setError(cause instanceof Error ? cause.message : 'Encryption failed.')
    }
  }

  const disconnected = mode === 'testnet' && !wallet
  const empty = !session.recorded
  const bitsPending = !session.bitsReady

  return (
    <div className="desk">
      <a className="skip" href="#main">
        Skip to desk
      </a>
      <header className="top">
        <div>
          <p className="eyebrow">Confidential onchain finance · BSC testnet 97</p>
          <h1>Coverbit</h1>
          <p className="lede">
            A treasury records an encrypted spot book and hedge. A lender asks three questions. The chain
            answers with public bits.
          </p>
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

      <div className="banner" role="status">
        {mode === 'demo'
          ? 'Local demo mode. Fills, inventory, and the mark are simulated or user-entered. This is not a live Zama or BSC deployment.'
          : deployedBook
            ? `Testnet path. CoverbitBook ${deployedBook}. Relayer ${ZAMA_TESTNET_RELAYER}.`
            : 'Testnet path selected, but no CoverbitBook deployment is configured. Live encrypt needs a funded deploy.'}
      </div>

      <div className="toolbar">
        <div className="seg" role="tablist" aria-label="Desk mode">
          <button type="button" className={mode === 'demo' ? 'on' : ''} onClick={() => switchMode('demo')}>
            Local demo
          </button>
          <button type="button" className={mode === 'testnet' ? 'on' : ''} onClick={() => switchMode('testnet')}>
            BSC testnet
          </button>
        </div>
        <div className="seg" role="tablist" aria-label="Viewer">
          <button type="button" className={view === 'owner' ? 'on' : ''} onClick={() => setView('owner')}>
            Owner desk
          </button>
          <button type="button" className={view === 'lender' ? 'on' : ''} onClick={() => setView('lender')}>
            Lender view
          </button>
        </div>
        <button type="button" className="ghost" onClick={connect}>
          {wallet ? `Wallet ${wallet.slice(0, 6)}…${wallet.slice(-4)}` : 'Connect wallet'}
        </button>
      </div>

      {status === 'loading' ? (
        <p className="notice" role="status">
          Working…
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
      {disconnected ? (
        <p className="notice" role="status">
          Wallet disconnected. Connect on chain 97, or switch back to the labeled local demo.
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
                <button type="button" onClick={() => loadSample('healthy')}>
                  Load labeled healthy sample
                </button>
                <button type="button" className="ghost" onClick={() => loadSample('breach')}>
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
                  hint="Encrypted quote units."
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
              <div className="actions">
                <button type="button" onClick={mode === 'demo' ? recordDemo : recordOnchain}>
                  {mode === 'demo' ? 'Record encrypted book' : 'Encrypt with Zama SDK'}
                </button>
                <button type="button" className="ghost" onClick={permitDecrypt} disabled={!session.recorded}>
                  Permit decrypt
                </button>
                <button type="button" className="ghost" onClick={publishBits} disabled={!session.recorded}>
                  Request public bits
                </button>
              </div>
            </>
          ) : (
            <dl className="public-list">
              <div>
                <dt>Owner</dt>
                <dd>{session.owner}</dd>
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
                <Bit label="Hedge ratio in band" pass={Boolean(snapshot?.hedgePass)} pending={bitsPending} />
                <Bit label="Leverage under cap" pass={Boolean(snapshot?.leveragePass)} pending={bitsPending} />
                <Bit label="Drawdown under cap" pass={Boolean(snapshot?.drawdownPass)} pending={bitsPending} />
              </div>

              {view === 'owner' && session.permitted && snapshot ? (
                <dl className="public-list">
                  <div>
                    <dt>Inventory</dt>
                    <dd>{book.inventory}</dd>
                  </div>
                  <div>
                    <dt>Hedge</dt>
                    <dd>
                      {book.hedgeSize} {book.hedgeSide === 0 ? 'short' : 'long'}
                    </dd>
                  </div>
                  <div>
                    <dt>Collateral / entry</dt>
                    <dd>
                      {book.collateral} / {book.entryPrice}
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
                </p>
              ) : null}
            </>
          )}
        </section>
      </main>

      <section className="panel leaks" aria-labelledby="leak-heading">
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
              {WRAPPERS_REGISTRY.slice(0, 8)}….
            </p>
          </div>
          <div>
            <h3>Trust</h3>
            <p>
              Zama KMS and coprocessors process ciphertexts. Coverbit does not hide the book from those protocol
              parties. Oracle {deployedOracle ?? 'local demo'}.
            </p>
          </div>
        </div>
      </section>
    </div>
  )
}
