import { isAddress, type Address } from 'viem'

export type CoverbitRuntimeConfig = {
  book: string
  oracle: string
  rpc: string
  walletConnectProjectId: string
}

let runtime: CoverbitRuntimeConfig = { book: '', oracle: '', rpc: '', walletConnectProjectId: '' }
let loaded = false

export function runtimeConfig(): CoverbitRuntimeConfig {
  return runtime
}

export function parseAddress(value: string | undefined | null): Address | null {
  const trimmed = (value || '').trim()
  return trimmed && isAddress(trimmed) ? (trimmed as Address) : null
}

export async function loadCoverbitConfig(): Promise<CoverbitRuntimeConfig> {
  if (loaded) return runtime
  try {
    const response = await fetch('/coverbit.config.json', { cache: 'no-store' })
    if (response.ok) {
      const data = (await response.json()) as Partial<CoverbitRuntimeConfig>
      runtime = {
        book: typeof data.book === 'string' ? data.book.trim() : '',
        oracle: typeof data.oracle === 'string' ? data.oracle.trim() : '',
        rpc: typeof data.rpc === 'string' ? data.rpc.trim() : '',
        walletConnectProjectId:
          typeof data.walletConnectProjectId === 'string' ? data.walletConnectProjectId.trim() : '',
      }
    }
  } catch {
    // Missing config keeps the labeled local demo honest.
  }
  loaded = true
  return runtime
}
