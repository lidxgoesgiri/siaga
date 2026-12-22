import { describe, expect, it } from 'vitest'
import { pickCalibration, repoPath, shortCommit, sourceTitle } from './provenance'

const doc = (model_id: string) => ({ commit: 'abcdef123456', generated_at: '2026-12-05T00:00:00Z', fixture: false, model_id })

describe('repoPath', () => {
  it('turns glob keys into paths from the repository root', () => {
    expect(repoPath('/../eval/results/loeo.json')).toBe('eval/results/loeo.json')
    expect(repoPath('../data/stats/hurricane_harvey_2017.json')).toBe('data/stats/hurricane_harvey_2017.json')
    expect(repoPath('/home/u/siaga/loadtest/results/steady.json')).toBe('loadtest/results/steady.json')
    expect(repoPath('../contracts/fixtures/data/loeo.json')).toBe('contracts/fixtures/data/loeo.json')
  })

  it('does not match a root inside another folder name', () => {
    expect(repoPath('/x/mydata/file.json')).toBe('x/mydata/file.json')
  })
})

describe('labels', () => {
  it('shortens commits to seven characters', () => {
    expect(shortCommit('abcdef123456')).toBe('abcdef1')
    expect(sourceTitle({ data: doc('m'), file: 'eval/results/loeo.json' })).toBe('From eval/results/loeo.json, commit abcdef1')
  })
})

describe('pickCalibration', () => {
  const all = [
    { data: doc('loeo-a'), file: 'data/calibration/loeo-a.json' },
    { data: doc('loeo-b'), file: 'data/calibration/loeo-b.json' },
  ]
  it('takes the calibration of the hero model', () => {
    expect(pickCalibration(all, 'loeo-b')?.file).toBe('data/calibration/loeo-b.json')
  })
  it('falls back to the first file, or null when there is none', () => {
    expect(pickCalibration(all, 'other')?.file).toBe('data/calibration/loeo-a.json')
    expect(pickCalibration([], 'x')).toBeNull()
  })
})
