import { describe, expect, it } from 'vitest'
import { safeReturnTo } from './returnTo'

describe('safeReturnTo', () => {
  it('keeps app paths', () => {
    expect(safeReturnTo('/generate?x=1')).toBe('/generate?x=1')
    expect(safeReturnTo('/credits')).toBe('/credits')
  })

  it.each([undefined, null, 42, '', 'https://evil.example', '//evil.example', '/\\evil.example', '/\tevil', '/x\n', '/login', '/login?x'])('falls back to / for %j', (value) => {
    expect(safeReturnTo(value)).toBe('/')
  })
})
