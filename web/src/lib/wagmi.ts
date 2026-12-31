import { createConfig, http } from 'wagmi'
import { bscTestnet } from 'wagmi/chains'
import { coinbaseWallet, injected, walletConnect } from 'wagmi/connectors'
import { BSC_TESTNET_RPC } from './addresses'
import { getBinanceProvider, getMetaMaskProvider, walletConnectProjectId } from './wallet'

export function createWagmiConfig() {
  const projectId = walletConnectProjectId()
  return createConfig({
    chains: [bscTestnet],
    connectors: [
      injected({
        target: {
          id: 'metaMask',
          name: 'MetaMask',
          provider: () => getMetaMaskProvider(),
        },
      }),
      injected({
        target: {
          id: 'binanceWallet',
          name: 'Binance Wallet',
          provider: () => getBinanceProvider(),
        },
      }),
      coinbaseWallet({
        appName: 'Coverbit',
      }),
      ...(projectId
        ? [
            walletConnect({
              projectId,
              showQrModal: true,
              metadata: {
                name: 'Coverbit',
                description: 'Confidential hedge-and-risk desk on BNB Chain testnet',
                url: 'https://coverbit.vercel.app',
                icons: ['https://coverbit.vercel.app/favicon.svg'],
              },
            }),
          ]
        : []),
    ],
    transports: {
      [bscTestnet.id]: http(BSC_TESTNET_RPC),
    },
  })
}

export const WALLET_OPTIONS = [
  { id: 'metaMask', name: 'MetaMask', connectorId: 'metaMask' },
  { id: 'binanceWallet', name: 'Binance Wallet', connectorId: 'binanceWallet' },
  { id: 'coinbaseWallet', name: 'Coinbase Wallet', connectorId: 'coinbaseWalletSDK' },
  { id: 'walletConnect', name: 'WalletConnect', connectorId: 'walletConnect' },
] as const
