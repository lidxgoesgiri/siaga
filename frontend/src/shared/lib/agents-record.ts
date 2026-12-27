/** The fewest corrections that take the agents off duty, by how many of their drafts are decided:
    the numbers of `too_many_corrections` in backend/crates/core/src/agent.rs. */
// shortcut: ends at the 20 model calls that a run may make, compute it when a run may make more
export const FEWEST_CORRECTIONS = [
  Infinity, Infinity, Infinity, 3, 4, 5, 5, 6, 6, 7, 7, 8, 8, 8, 9, 9, 10, 10, 11, 11, 11,
]
