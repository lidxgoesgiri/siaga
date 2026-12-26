/** log(n!) for every n up to `most`. */
export function logFactorial(most: number): (n: number) => number {
  const log = [0]
  for (let n = 1; n <= most; n++) log.push((log[n - 1] as number) + Math.log(n))
  return (n) => log[n] as number
}

/** The chance that the bound fails, 5%, and what it bets on: about one urgent message in forty. */
const FAILS = 0.05
const BET = 39

/**
 * With 95% confidence, the most urgent messages a pile of `size` can hold when `read` of them, in
 * random order, held `urgent`. Like the server's running bounds it holds at every moment of the
 * reading, so a person may look after each message and stop at any one: the odds of the bet against
 * the true pile are a martingale, and rarely reach 20 to 1 (Ville's inequality).
 */
export function mostUrgent(size: number, read: number, urgent: number): number {
  const f = logFactorial(Math.max(size, read + BET))
  const choose = (n: number, k: number) => f(n) - f(k) - f(n - k)
  const calm = read - urgent
  const bet = Math.log(BET) + choose(read, urgent) + f(urgent) + f(calm + BET - 1) - f(read + BET)
  for (let most = size - calm; most > urgent; most--) {
    const chance = choose(most, urgent) + choose(size - most, calm) - choose(size, read)
    if (chance > Math.log(FAILS) + bet) return most
  }
  return urgent
}
