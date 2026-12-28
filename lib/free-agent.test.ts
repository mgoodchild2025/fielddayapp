import { describe, it, expect } from 'vitest'
import { freeAgentFeeCents, isPayingFreeAgent, owesOwnFee, freeAgentMustChoosePayment } from './free-agent'

const perTeam = { payment_mode: 'per_team', free_agent_price_cents: 9000 }
const perPlayer = { payment_mode: 'per_player', free_agent_price_cents: 9000 }

describe('free agents', () => {
  it('has a fee only in per-team events that set one', () => {
    expect(freeAgentFeeCents(perTeam)).toBe(9000)
    expect(freeAgentFeeCents(perPlayer)).toBe(0)
    expect(freeAgentFeeCents({ payment_mode: 'per_team', free_agent_price_cents: null })).toBe(0)
    expect(freeAgentFeeCents(null)).toBe(0)
  })
  it('charges the free agent and nobody else on the team', () => {
    expect(owesOwnFee(perTeam, { free_agent: true })).toBe(true)
    expect(owesOwnFee(perTeam, { free_agent: false })).toBe(false)
    expect(owesOwnFee(perTeam, null)).toBe(false)
  })
  it('leaves per-player events alone', () => {
    expect(owesOwnFee(perPlayer, { free_agent: false })).toBe(true)
    expect(isPayingFreeAgent(perPlayer, { free_agent: true })).toBe(false)
  })
  it('asks how they will pay until they have chosen or paid', () => {
    expect(freeAgentMustChoosePayment([])).toBe(true)
    expect(freeAgentMustChoosePayment([{ status: 'pending', payment_method: 'other' }])).toBe(true)
    expect(freeAgentMustChoosePayment([{ status: 'pending', payment_method: null }])).toBe(true)
    expect(freeAgentMustChoosePayment([{ status: 'refunded', payment_method: 'cash' }])).toBe(true)
    expect(freeAgentMustChoosePayment([{ status: 'pending', payment_method: 'etransfer' }])).toBe(false)
    expect(freeAgentMustChoosePayment([{ status: 'pending', payment_method: 'other' }, { status: 'paid', payment_method: 'card' }])).toBe(false)
  })
})
