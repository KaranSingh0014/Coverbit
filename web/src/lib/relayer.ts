import { ZAMA_TESTNET_RELAYER } from './addresses'

export type RelayerProbe = {
  ok: boolean
  status: number | null
  detail: string
  checkedAt: string
}

export async function probeZamaRelayer(): Promise<RelayerProbe> {
  const checkedAt = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC'
  try {
    const response = await fetch(`${ZAMA_TESTNET_RELAYER}/v2/keyurl`, { cache: 'no-store' })
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        detail: `Relayer answered HTTP ${response.status}.`,
        checkedAt,
      }
    }
    return {
      ok: true,
      status: response.status,
      detail: 'Zama testnet relayer key URL is reachable. No API key is required on BSC testnet.',
      checkedAt,
    }
  } catch (cause) {
    return {
      ok: false,
      status: null,
      detail: cause instanceof Error ? cause.message : 'Relayer probe failed.',
      checkedAt,
    }
  }
}
