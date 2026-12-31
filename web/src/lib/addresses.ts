export const BSC_TESTNET_CHAIN_ID = 97
export const BSC_TESTNET_CHAIN_ID_HEX = '0x61'
export const BSC_TESTNET_RPC = 'https://bsc-testnet-rpc.publicnode.com'
export const BSC_TESTNET_EXPLORER = 'https://testnet.bscscan.com'
export const ZAMA_TESTNET_RELAYER = 'https://relayer.testnet.zama.org'

export const WRAPPERS_REGISTRY = '0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43'
export const CUSDC_MOCK = '0xbD875FBC6048461f703691793049Da082CeF9e78'
export const USDC_MOCK = '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC'

export const MARKET_ID_LABEL = 'BNB-USD-TEST'

export const BSC_TESTNET_ADD_CHAIN = {
  chainId: BSC_TESTNET_CHAIN_ID_HEX,
  chainName: 'BNB Smart Chain Testnet',
  nativeCurrency: { name: 'tBNB', symbol: 'tBNB', decimals: 18 },
  rpcUrls: [BSC_TESTNET_RPC],
  blockExplorerUrls: [BSC_TESTNET_EXPLORER],
}

export function explorerTxUrl(hash: string): string {
  return `${BSC_TESTNET_EXPLORER}/tx/${hash}`
}

export function explorerAddressUrl(address: string): string {
  return `${BSC_TESTNET_EXPLORER}/address/${address}`
}
