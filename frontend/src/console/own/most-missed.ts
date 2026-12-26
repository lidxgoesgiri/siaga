import { logFactorial } from './most-urgent'

/**
 * The largest share of urgent messages a line can set aside when it set aside `missed` of `n`, wrong
 * with a chance of `fails` at most: the one-sided Clopper–Pearson bound of the guarantee itself.
 */
export function mostMissed(missed: number, n: number, fails: number): number {
  const f = logFactorial(n)
  /** The chance of `missed` or fewer under a line that sets aside this share. */
  const chance = (share: number) => {
    let sum = 0
    for (let k = 0; k <= missed; k++) {
      sum += Math.exp(f(n) - f(k) - f(n - k) + k * Math.log(share) + (n - k) * Math.log1p(-share))
    }
    return sum
  }
  let low = missed / n
  let high = 1
  while (high - low > 1e-6) {
    const share = (low + high) / 2
    if (chance(share) > fails) low = share
    else high = share
  }
  return high
}
