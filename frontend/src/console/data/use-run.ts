/*
  Connects a RunSource to React. Envelopes are collected and applied once per animation frame,
  so a burst of SSE events causes one render.
*/
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { Draft, Incident, SseEnvelope } from '@/contract'
import type { ConnectionStatus, RunSource } from './source'
import { applyDrafts, applyEnvelopes, applyIncidents, initialConsoleState, type ConsoleState } from './store'

export interface RunSnapshot {
  state: ConsoleState
  connection: ConnectionStatus
}

export class RunStore {
  private snapshot: RunSnapshot = { state: initialConsoleState(), connection: 'connecting' }
  private pending: SseEnvelope[] = []
  private frame: number | null = null
  private readonly listeners = new Set<() => void>()

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = () => this.snapshot

  push = (envelopes: SseEnvelope[]) => {
    this.pending.push(...envelopes)
    if (this.frame !== null) return
    const schedule =
      typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn: () => void) => setTimeout(fn, 16) as unknown as number
    this.frame = schedule(this.flush)
  }

  flush = () => {
    this.frame = null
    if (this.pending.length === 0) return
    const batch = this.pending
    this.pending = []
    this.set({ ...this.snapshot, state: applyEnvelopes(this.snapshot.state, batch) })
  }

  setConnection = (connection: ConnectionStatus) => {
    if (connection === this.snapshot.connection) return
    this.set({ ...this.snapshot, connection })
  }

  resync = () => {
    this.flush()
    this.set({ ...this.snapshot, state: { ...this.snapshot.state, lastEventId: 0 } })
  }

  mergeIncidents = (incidents: Incident[]) => {
    if (incidents.length === 0) return
    this.flush()
    this.set({ ...this.snapshot, state: applyIncidents(this.snapshot.state, incidents) })
  }

  mergeDrafts = (drafts: Draft[]) => {
    if (drafts.length === 0) return
    this.flush()
    this.set({ ...this.snapshot, state: applyDrafts(this.snapshot.state, drafts) })
  }

  /** Applies what is pending now. A source may reconnect to the same store (React StrictMode). */
  dispose = () => {
    if (this.frame !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.frame)
    this.flush()
  }

  private set(next: RunSnapshot) {
    this.snapshot = next
    for (const listener of this.listeners) listener()
  }
}

/** The run's state and connection status, kept up to date while the component is mounted. */
export function useRun(source: RunSource): RunSnapshot {
  // One store per mounted view; RunView is keyed by the run, so a new source mounts a new view.
  const [store] = useState(() => new RunStore())
  useEffect(() => {
    const disconnect = source.connect({
      onEvents: store.push,
      onStatus: store.setConnection,
      onResync: store.resync,
      onIncidents: store.mergeIncidents,
      onDrafts: store.mergeDrafts,
    })
    return () => {
      disconnect()
      store.dispose()
    }
  }, [source, store])
  return useSyncExternalStore(store.subscribe, store.getSnapshot)
}
