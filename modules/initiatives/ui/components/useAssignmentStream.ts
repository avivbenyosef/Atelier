import { useEffect, useState, useSyncExternalStore } from "react";
import type { Activity, Connection, ID, StreamEvent } from "../../../../packages/contracts/ts";
import { paths } from "../routes";
import type { StreamPart } from "./format";

export type StreamStates = Record<ID, StreamPart>;

const connections: readonly Connection[] = ["connecting", "connected", "disconnected"];
const activities: readonly Activity[] = ["unknown", "history", "live"];

/** Accepts only well-formed events for assignments this page shows. */
export function parseStreamEvent(data: string, allowed: ReadonlySet<ID>): StreamEvent | null {
  try {
    const e = JSON.parse(data) as Partial<StreamEvent>;
    if (typeof e.assignmentId !== "string" || !allowed.has(e.assignmentId)) return null;
    if (!connections.includes(e.connection as Connection)) return null;
    if (!activities.includes(e.activity as Activity)) return null;
    return { assignmentId: e.assignmentId, connection: e.connection as Connection, activity: e.activity as Activity };
  } catch {
    return null;
  }
}

/**
 * Subscribes to one initiative's SSE stream, only while the page is visible and
 * at least one assignment is linked. The server resolves what is watched; the
 * browser sends nothing. Events only update text in place: they never reload
 * the page, reorder anything or move focus.
 */
export interface LinkedAssignment { assignmentId: ID; threadId: string }

/** Subscription identity: assignment AND thread. Replacing thread A with B on
 *  one assignment changes it, so the old stream closes and a new one opens
 *  (the server re-resolves the target from the stored link). */
export function streamKey(linked: readonly LinkedAssignment[]): string {
  return linked.map(l => `${l.assignmentId}=${l.threadId}`).sort().join("|");
}

export function useAssignmentStream(initiativeId: ID, linked: readonly LinkedAssignment[], enabled: boolean): StreamStates {
  const [states, setStates] = useState<StreamStates>({});
  const key = streamKey(linked);

  useEffect(() => {
    setStates({});
    if (!enabled || key === "" || typeof EventSource === "undefined") return;
    const allowed = new Set(key.split("|").map(pair => pair.split("=")[0]));
    let source: EventSource | null = null;

    const markAll = (connection: Connection) =>
      setStates(Object.fromEntries([...allowed].map(id => [id, { connection, activity: "unknown" as Activity }])));

    const open = () => {
      if (source) return;
      source = new EventSource(paths.initiativeEvents(initiativeId));
      source.onmessage = m => {
        const ev = parseStreamEvent(m.data, allowed);
        if (ev) setStates(prev => ({ ...prev, [ev.assignmentId]: { connection: ev.connection, activity: ev.activity } }));
      };
      source.onerror = () => {
        // CONNECTING = the browser is retrying; CLOSED = it gave up.
        markAll(source?.readyState === EventSource.CLOSED ? "disconnected" : "connecting");
      };
    };
    const close = () => { source?.close(); source = null; };
    const onVisibility = () => {
      if (document.visibilityState === "visible") open();
      else { close(); setStates({}); }
    };

    if (document.visibilityState === "visible") open();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      close();
    };
  }, [initiativeId, key, enabled]);

  return states;
}

const subscribe = (cb: () => void) => {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => { window.removeEventListener("online", cb); window.removeEventListener("offline", cb); };
};

/** Browser connectivity. Server render and first paint assume reachable. */
export function useReachable(): boolean {
  return useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
}
