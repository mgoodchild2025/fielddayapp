import { describe, expect, it } from 'vitest'
import { searchSettings } from './settings-search'

const first = (q: string) => searchSettings(q)[0]?.label

describe('searchSettings', () => {
  it('finds a setting by what people call it', () => {
    expect(first('time zone')).toBe('Club details')
    expect(first('timezone')).toBe('Club details')
    expect(first('custom domain')).toBe('Club details')
    expect(first('Stripe')).toBe('Payment setup')
    expect(first('HST')).toBe('Payment setup')
    expect(first('logo')).toBe('Branding')
    expect(first('SMS')).toBe('Notifications')
  })
  it('reaches the pages that moved to the menu', () => {
    expect(first('sponsor')).toBe('Sponsors')
    expect(first('coupon')).toBe('Discount Codes')
  })
  it('puts a page named for it first, and matches as you type', () => {
    expect(first('bill')).toBe('Billing')
    expect(first('waiver')).toBe('Waiver text')
  })
  it('nothing typed, or nothing like it', () => {
    expect(searchSettings('  ')).toEqual([])
    expect(searchSettings('zamboni')).toEqual([])
  })
})
