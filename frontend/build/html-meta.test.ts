// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { siteOrigin } from './html-meta.ts'

describe('siteOrigin', () => {
  it('is the address set by hand, without a trailing slash', () => {
    expect(siteOrigin({ VITE_SITE_URL: ' https://siaga.example/ ' })).toBe('https://siaga.example')
    expect(siteOrigin({ VITE_SITE_URL: 'https://siaga.example', VERCEL_PROJECT_PRODUCTION_URL: 'other.vercel.app' })).toBe(
      'https://siaga.example',
    )
  })

  it("is the Vercel project's production address when none is set", () => {
    expect(siteOrigin({ VERCEL_PROJECT_PRODUCTION_URL: 'siaga.vercel.app' })).toBe('https://siaga.vercel.app')
    expect(siteOrigin({ VITE_SITE_URL: '', VERCEL_PROJECT_PRODUCTION_URL: 'siaga.vercel.app' })).toBe('https://siaga.vercel.app')
  })

  it('is empty anywhere else', () => {
    expect(siteOrigin({})).toBe('')
  })
})
