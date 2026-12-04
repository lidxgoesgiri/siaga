import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// Testing Library unmounts rendered trees after each test only when test globals are on.
// They are off in this project, so register the cleanup here.
afterEach(() => {
  cleanup()
})
