import type { TxStatus } from './zama'

export type HistoryTx = {
  label: string
  hash: string
  status: TxStatus
  at: string
}

export type RelayerStatus = 'started' | 'ok' | 'failed' | 'idle' | 'reachable' | 'unreachable'

export type RelayerEvent = {
  action: string
  status: RelayerStatus
  detail: string
  at: string
}

const TX_KEY = 'coverbit.txHistory'
const RELAYER_KEY = 'coverbit.relayerHistory'
const MAX_ITEMS = 40

function readList<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

function writeList<T>(key: string, items: T[]) {
  try {
    localStorage.setItem(key, JSON.stringify(items.slice(0, MAX_ITEMS)))
  } catch {
    // Private mode can refuse storage. The in-memory desk still works.
  }
}

export function nowStamp(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC'
}

export function loadTxHistory(): HistoryTx[] {
  return readList<HistoryTx>(TX_KEY).filter(
    (item) => item && typeof item.hash === 'string' && typeof item.label === 'string',
  )
}

export function saveTxHistory(items: HistoryTx[]) {
  writeList(TX_KEY, items)
}

export function loadRelayerHistory(): RelayerEvent[] {
  return readList<RelayerEvent>(RELAYER_KEY).filter(
    (item) => item && typeof item.action === 'string' && typeof item.status === 'string',
  )
}

export function saveRelayerHistory(items: RelayerEvent[]) {
  writeList(RELAYER_KEY, items)
}
