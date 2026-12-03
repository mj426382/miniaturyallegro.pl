import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

describe('security headers of the app (vercel.json)', () => {
  it('forbids framing (clickjacking), MIME sniffing and sends HSTS on every path', () => {
    const vercel = JSON.parse(readFileSync(resolve(__dirname, '..', 'vercel.json'), 'utf-8'))
    const all = vercel.headers.find((h: { source: string }) => h.source === '/(.*)')
    const byKey = Object.fromEntries(all.headers.map((h: { key: string; value: string }) => [h.key.toLowerCase(), h.value]))
    expect(byKey['x-frame-options']).toBe('DENY')
    expect(byKey['content-security-policy']).toMatch(/frame-ancestors 'none'/)
    expect(byKey['x-content-type-options']).toBe('nosniff')
    expect(byKey['strict-transport-security']).toMatch(/max-age=\d{7,}/)
    expect(byKey['referrer-policy']).toBe('strict-origin-when-cross-origin')
  })
})
