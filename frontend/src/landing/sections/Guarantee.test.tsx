import { render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { HeroSample } from '@/contract'
import calibration from '@data/calibration/loeo-hurricane_harvey_2017.json'
import { allDrawn } from '../data/useAsyncData'
import { score } from '../data/format'
import { Guarantee } from './Guarantee'

const sample = { model_id: calibration.model_id, messages: [] } as unknown as HeroSample
const tau = calibration.entries.find((entry) => entry.score === 's0' && entry.alpha === 0.05)?.tau ?? Number.NaN

beforeEach(() => {
  for (const name of ['ResizeObserver', 'IntersectionObserver']) {
    vi.stubGlobal(name, class {
      observe() {}
      unobserve() {}
      disconnect() {}
    })
  }
})

describe('Guarantee', () => {
  it('shows the numbers of the hero model, also when the hero sample comes in last', async () => {
    const { rerender } = render(<Guarantee hero={{ status: 'loading' }} />)
    await waitFor(allDrawn, { timeout: 5000 })
    expect(screen.queryByText('Threshold τ')).toBeNull()
    rerender(<Guarantee hero={{ status: 'ready', source: { data: sample, file: 'hero-sample.json' } }} />)
    expect((await screen.findByText('Threshold τ')).nextElementSibling?.textContent).toContain(score(tau))
  })
})
