import { cleanup, configure } from '@testing-library/react'
import { afterEach } from 'vitest'

// Landing sections load their code and data on demand, which takes over the default 1 s on a busy machine.
configure({ asyncUtilTimeout: 4000 })

// jsdom does not implement scrollIntoView. The tests of the build run in Node, which has no elements at all.
if (typeof Element !== 'undefined') Element.prototype.scrollIntoView ??= () => {}

// Testing Library unmounts rendered trees after each test only when test globals are on.
// They are off in this project, so register the cleanup here.
afterEach(() => {
  cleanup()
})
