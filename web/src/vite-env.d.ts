/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_COVERBIT_BOOK?: string
  readonly VITE_COVERBIT_ORACLE?: string
  readonly VITE_BSC_RPC?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

interface EthereumProvider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>
  on?: (event: string, listener: (...args: unknown[]) => void) => void
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void
}

interface Window {
  ethereum?: EthereumProvider
}
