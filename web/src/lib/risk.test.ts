import assert from 'node:assert/strict'
import test from 'node:test'
import { SAMPLE_BREACH, SAMPLE_HEALTHY, computeRisk } from './risk.ts'

test('healthy sample passes all three bits', () => {
  const bits = computeRisk(SAMPLE_HEALTHY, 600)
  assert.equal(bits.hedgePass, true)
  assert.equal(bits.leveragePass, true)
  assert.equal(bits.drawdownPass, true)
})

test('breach sample fails all three bits', () => {
  const bits = computeRisk(SAMPLE_BREACH, 600)
  assert.equal(bits.hedgePass, false)
  assert.equal(bits.leveragePass, false)
  assert.equal(bits.drawdownPass, false)
})

test('zero inventory cannot pass hedge ratio', () => {
  const bits = computeRisk({ ...SAMPLE_HEALTHY, inventory: 0 }, 600)
  assert.equal(bits.hedgePass, false)
})
