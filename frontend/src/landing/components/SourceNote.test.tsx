import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SourceNote } from './SourceNote'

const COMMIT = '42776ee8c6153ce8552213669c352a768ed8a962'
const source = (fixture: boolean) => ({
  data: { commit: COMMIT, generated_at: '2026-12-04T03:49:54Z', fixture },
  file: 'eval/results/loeo.json',
})

describe('SourceNote', () => {
  it('names the file of committed data and links its commit', () => {
    const { container } = render(<SourceNote source={source(false)} />)
    expect(container.textContent).toContain('eval/results/loeo.json')
    expect(screen.getByRole('link', { name: 'commit 42776ee' }).getAttribute('href')).toBe(
      `https://github.com/lidxgoesgiri/siaga/commit/${COMMIT}`,
    )
  })

  it('marks fixture data, which has no commit to show', () => {
    render(<SourceNote source={source(true)} />)
    expect(screen.getByText('Fixture data, development only')).toBeDefined()
    expect(screen.queryByRole('link')).toBeNull()
  })
})
