import * as React from 'react';
import { api } from '../../api';
import type { HostInspect } from '../../types';

/**
 * One `api.inspectHost` result per host, shared by the processes / containers / ports tabs.
 * Lives at module level because the tab shell unmounts inactive tabs; switching between them
 * reuses a fresh snapshot instead of opening another SSH session.
 */

export interface InspectState {
  data: HostInspect | null;
  error: string;
  loading: boolean;
  /** Date.now() of the last finished attempt (success or failure). */
  at: number;
  auto: boolean;
}

const INTERVAL = 5000;
// After a failure, a tab switch shouldn't immediately re-dial an unreachable host.
const ERROR_RETRY_AFTER = 15000;

const states = new Map<string, InspectState>();
const listeners = new Map<string, Set<() => void>>();
const inflight = new Map<string, Promise<void>>();

function read(id: string): InspectState {
  let s = states.get(id);
  if (!s) {
    s = { data: null, error: '', loading: false, at: 0, auto: true };
    states.set(id, s);
  }
  return s;
}

function write(id: string, patch: Partial<InspectState>) {
  states.set(id, { ...read(id), ...patch });
  listeners.get(id)?.forEach((l) => l());
}

export function refreshInspect(id: string): Promise<void> {
  const running = inflight.get(id);
  if (running) return running;
  write(id, { loading: true });
  const p = api
    .inspectHost(id)
    .then((data) => write(id, { data, error: '', loading: false, at: Date.now() }))
    .catch((err: unknown) =>
      write(id, {
        error: err instanceof Error && err.message ? err.message : '采集主机透视信息失败',
        loading: false,
        at: Date.now(),
      }),
    )
    .finally(() => inflight.delete(id));
  inflight.set(id, p);
  return p;
}

/** Read-only view of the shared snapshot (no fetching, no timers). */
export function useInspectSnapshot(hostId: string) {
  const subscribe = React.useCallback(
    (cb: () => void) => {
      let set = listeners.get(hostId);
      if (!set) listeners.set(hostId, (set = new Set()));
      set.add(cb);
      return () => set!.delete(cb);
    },
    [hostId],
  );
  return React.useSyncExternalStore(subscribe, () => read(hostId));
}

export function useInspect(hostId: string, enabled = true) {
  const state = useInspectSnapshot(hostId);

  React.useEffect(() => {
    if (!enabled) return;
    const s = read(hostId);
    const age = Date.now() - s.at;
    if (s.loading) return;
    if (s.error ? age > ERROR_RETRY_AFTER : !s.data || age > INTERVAL) refreshInspect(hostId);
  }, [hostId, enabled]);

  const failing = Boolean(state.error);
  React.useEffect(() => {
    // Auto-refresh pauses while the host is failing; the error callout offers a manual retry.
    if (!enabled || !state.auto || failing) return;
    const t = window.setInterval(() => {
      if (!document.hidden) refreshInspect(hostId);
    }, INTERVAL);
    return () => window.clearInterval(t);
  }, [hostId, enabled, state.auto, failing]);

  return {
    ...state,
    refresh: () => refreshInspect(hostId),
    setAuto: (auto: boolean) => write(hostId, { auto }),
  };
}

export type InspectHandle = ReturnType<typeof useInspect>;
