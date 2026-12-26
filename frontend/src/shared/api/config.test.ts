import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { joinUrl } from './config'

async function loadConfig() {
  vi.resetModules()
  return import('./config')
}

describe('joinUrl', () => {
  it('puts exactly one slash between base and path', () => {
    expect(joinUrl('https://api.example.org', '/v1/stream')).toBe('https://api.example.org/v1/stream')
    expect(joinUrl('https://api.example.org/', '/v1/stream')).toBe('https://api.example.org/v1/stream')
    expect(joinUrl('https://api.example.org//', '//v1/stream')).toBe('https://api.example.org/v1/stream')
    expect(joinUrl('https://api.example.org', 'healthz')).toBe('https://api.example.org/healthz')
  })

  it('keeps a path prefix in the base', () => {
    expect(joinUrl('https://example.org/api/', '/v1/events?since=3')).toBe('https://example.org/api/v1/events?since=3')
  })

  it('returns a root-relative path when the base is empty', () => {
    expect(joinUrl('', '/healthz')).toBe('/healthz')
    expect(joinUrl('', 'v1/stream')).toBe('/v1/stream')
  })
})

describe('API_BASE and apiUrl', () => {
  it('read VITE_API_BASE and drop its trailing slash', async () => {
    vi.stubEnv('VITE_API_BASE', 'https://api.example.org/')
    const { API_BASE, apiUrl } = await loadConfig()
    expect(API_BASE).toBe('https://api.example.org')
    expect(apiUrl('/v1/stream')).toBe('https://api.example.org/v1/stream')
  })

  it('use the same origin when VITE_API_BASE is empty or unset', async () => {
    vi.stubEnv('VITE_API_BASE', '')
    let config = await loadConfig()
    expect(config.API_BASE).toBe('')
    expect(config.apiUrl('/healthz')).toBe('/healthz')

    vi.stubEnv('VITE_API_BASE', undefined)
    config = await loadConfig()
    expect(config.API_BASE).toBe('')
    expect(config.apiUrl('readyz')).toBe('/readyz')
  })
})

describe('OWN_SERVER', () => {
  it('is what the image of a desk is built with, and off everywhere else', async () => {
    const [, value] = /VITE_OWN_SERVER=(\S+)/.exec(readFileSync('../infra/desk/Dockerfile', 'utf8')) ?? []
    vi.stubEnv('VITE_OWN_SERVER', value)
    expect((await loadConfig()).OWN_SERVER).toBe(true)
    vi.stubEnv('VITE_OWN_SERVER', undefined)
    expect((await loadConfig()).OWN_SERVER).toBe(false)
  })
})
