import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SourceNote } from './SourceNote'

const source = (fixture: boolean) => ({
  data: { commit: '42776ee8c6153ce8552213669c352a768ed8a962', generated_at: '2026-12-04T03:49:54Z', fixture },
  file: 'eval/results/loeo.json',
})

describe('SourceNote', () => {
  it('stays silent about committed data', () => {
    const { container } = render(<SourceNote source={source(false)} />)
    expect(container.firstChild).toBeNull()
  })

  it('marks fixture data, and names its file on hover', () => {
    render(<SourceNote source={source(true)} />)
    expect(screen.getByText('Fixture data, development only').title).toBe('From eval/results/loeo.json, commit 42776ee')
  })
})
