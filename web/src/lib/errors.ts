function walletErrorCode(cause: unknown): number | null {
  if (cause && typeof cause === 'object' && 'code' in cause) {
    const code = (cause as { code?: unknown }).code
    return typeof code === 'number' ? code : null
  }
  return null
}

function rawMessage(cause: unknown): string {
  if (cause instanceof Error && cause.message) return cause.message
  if (typeof cause === 'string' && cause) return cause
  if (cause && typeof cause === 'object' && 'shortMessage' in cause) {
    const shortMessage = (cause as { shortMessage?: unknown }).shortMessage
    if (typeof shortMessage === 'string' && shortMessage) return shortMessage
  }
  return ''
}

export function friendlyError(cause: unknown, fallback: string): string {
  const code = walletErrorCode(cause)
  const message = rawMessage(cause)
  const lower = message.toLowerCase()

  if (code === 4001 || lower.includes('user rejected') || lower.includes('user denied') || lower.includes('rejected the request')) {
    return 'The wallet request was rejected. No transaction was sent.'
  }
  if (code === 4902 || lower.includes('unrecognized chain')) {
    return 'Add BNB Smart Chain testnet (chain id 97) in the wallet, then retry.'
  }
  if (
    lower.includes('provider not found') ||
    lower.includes('connector not found') ||
    lower.includes('not available in this browser')
  ) {
    return 'That wallet is not installed in this browser. Install it, or pick MetaMask, Binance Wallet, Coinbase Wallet, or WalletConnect.'
  }
  if (lower.includes('insufficient funds') || lower.includes('exceeds the balance')) {
    return 'The wallet does not have enough tBNB for gas on BSC testnet.'
  }
  if (lower.includes('timed out') || lower.includes('timeout')) {
    return message || 'The request timed out. Check the wallet and BSC testnet RPC, then retry.'
  }
  if (message) return message
  return fallback
}
