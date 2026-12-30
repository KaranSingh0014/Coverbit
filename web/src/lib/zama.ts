import { createPublicClient, createWalletClient, custom, http, type Address, type Hex } from 'viem'
import { bscTestnet as bscTestnetViem } from 'viem/chains'
import { ZamaSDK } from '@zama-fhe/sdk'
import { createConfig } from '@zama-fhe/sdk/viem'
import { web } from '@zama-fhe/sdk/web'
import { bscTestnet } from '@zama-fhe/sdk/chains'
import { BSC_TESTNET_RPC } from './addresses'
import CoverbitBookAbi from '../abi/CoverbitBook.json'

export type EncryptedField = {
  handle: Hex
  proof: Hex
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

export async function createZamaSdk(account: Address) {
  if (!window.ethereum) throw new Error('Wallet disconnected.')
  const publicClient = createPublicClient({
    chain: bscTestnetViem,
    transport: http(rpcUrl()),
  })
  const walletClient = createWalletClient({
    account,
    chain: bscTestnetViem,
    transport: custom(window.ethereum),
  })
  const chain = { ...bscTestnet, network: rpcUrl() }
  const config = createConfig({
    chains: [chain],
    publicClient,
    walletClient,
    relayers: { [chain.id]: web() },
  })
  return { sdk: new ZamaSDK(config), publicClient, walletClient }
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

export { CoverbitBookAbi }
