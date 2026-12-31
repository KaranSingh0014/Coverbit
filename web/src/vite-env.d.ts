/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_COVERBIT_BOOK?: string
  readonly VITE_COVERBIT_ORACLE?: string
  readonly VITE_BSC_RPC?: string
  readonly VITE_WALLETCONNECT_PROJECT_ID?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

interface EthereumProvider {
  request: (args: { method: string; params?: unknown }) => Promise<unknown>
  on?: (event: string, listener: (...args: unknown[]) => void) => void
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void
  isMetaMask?: boolean
  isBinance?: boolean
  providers?: EthereumProvider[]
}

interface Window {
  ethereum?: EthereumProvider
  BinanceChain?: EthereumProvider
  binancew3w?: { ethereum?: EthereumProvider }
}
