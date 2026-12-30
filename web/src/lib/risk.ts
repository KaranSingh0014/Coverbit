export type HedgeSide = 0 | 1

export type BookInput = {
  inventory: number
  hedgeSize: number
  hedgeSide: HedgeSide
  collateral: number
  entryPrice: number
  hedgeMinBps: number
  hedgeMaxBps: number
  leverageCap: number
  drawdownCapBps: number
}

export type RiskBits = {
  hedgePass: boolean
  leveragePass: boolean
  drawdownPass: boolean
}

export type RiskSnapshot = RiskBits & {
  hedgeRatioBps: number | null
  leverage: number | null
  drawdownBps: number | null
  netLoss: number
  notional: number
}

export const SAMPLE_HEALTHY: BookInput = {
  inventory: 100,
  hedgeSize: 95,
  hedgeSide: 0,
  collateral: 30_000,
  entryPrice: 620,
  hedgeMinBps: 8_000,
  hedgeMaxBps: 10_000,
  leverageCap: 3,
  drawdownCapBps: 1_500,
}

export const SAMPLE_BREACH: BookInput = {
  ...SAMPLE_HEALTHY,
  hedgeSize: 10,
  collateral: 10_000,
  drawdownCapBps: 100,
}

export function computeRisk(book: BookInput, mark: number): RiskSnapshot {
  const notional = book.inventory * mark
  const hedgeRatioBps = book.inventory > 0 ? Math.round((book.hedgeSize * 10_000) / book.inventory) : null
  const leverage = book.collateral > 0 ? notional / book.collateral : null

  const move = Math.abs(mark - book.entryPrice)
  const spotLoss = mark < book.entryPrice ? move * book.inventory : 0
  const spotGain = mark >= book.entryPrice ? move * book.inventory : 0
  const hedgeShort = book.hedgeSide === 0
  const hedgeLoss = hedgeShort
    ? mark >= book.entryPrice
      ? move * book.hedgeSize
      : 0
    : mark < book.entryPrice
      ? move * book.hedgeSize
      : 0
  const hedgeGain = hedgeShort
    ? mark < book.entryPrice
      ? move * book.hedgeSize
      : 0
    : mark >= book.entryPrice
      ? move * book.hedgeSize
      : 0
  const netLoss = Math.max(0, spotLoss + hedgeLoss - (spotGain + hedgeGain))
  const drawdownBps = book.collateral > 0 ? Math.round((netLoss * 10_000) / book.collateral) : null

  const hedgePass =
    book.inventory > 0 &&
    hedgeRatioBps !== null &&
    hedgeRatioBps >= book.hedgeMinBps &&
    hedgeRatioBps <= book.hedgeMaxBps
  const leveragePass = book.collateral > 0 && leverage !== null && leverage <= book.leverageCap
  const drawdownPass = book.collateral > 0 && drawdownBps !== null && drawdownBps <= book.drawdownCapBps

  return {
    hedgePass,
    leveragePass,
    drawdownPass,
    hedgeRatioBps,
    leverage,
    drawdownBps,
    netLoss,
    notional,
  }
}

export function formatBps(bps: number | null): string {
  if (bps === null) return '—'
  return `${(bps / 100).toFixed(2)}%`
}

export function formatLeverage(value: number | null): string {
  if (value === null) return '—'
  return `${value.toFixed(2)}×`
}
