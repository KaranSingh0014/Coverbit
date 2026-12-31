import type { EIP1193Provider } from 'viem'
import { runtimeConfig } from './config'

let activeProvider: EIP1193Provider | null = null

export function walletConnectProjectId(): string {
  return (import.meta.env.VITE_WALLETCONNECT_PROJECT_ID || runtimeConfig().walletConnectProjectId || '').trim()
}

export function setActiveProvider(provider: EIP1193Provider | EthereumProvider | null) {
  activeProvider = provider as EIP1193Provider | null
}

export function getWalletProvider(): EIP1193Provider | null {
  return activeProvider ?? getMetaMaskProvider() ?? getBinanceProvider() ?? (window.ethereum as EIP1193Provider | undefined) ?? null
}

export function getMetaMaskProvider(): EIP1193Provider | undefined {
  const ethereum = window.ethereum
  if (!ethereum) return undefined
  const listed = ethereum.providers?.find((provider) => provider.isMetaMask)
  if (listed) return listed as EIP1193Provider
  return ethereum.isMetaMask ? (ethereum as EIP1193Provider) : undefined
}

export function getBinanceProvider(): EIP1193Provider | undefined {
  if (window.binancew3w?.ethereum) return window.binancew3w.ethereum as EIP1193Provider
  if (window.BinanceChain) return window.BinanceChain as EIP1193Provider
  const ethereum = window.ethereum
  if (!ethereum) return undefined
  const listed = ethereum.providers?.find((provider) => provider.isBinance)
  if (listed) return listed as EIP1193Provider
  return ethereum.isBinance ? (ethereum as EIP1193Provider) : undefined
}
