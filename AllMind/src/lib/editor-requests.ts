import { useSyncExternalStore } from "react";

// Survives navigating away from and back to a map while a tutor turn is pending.
const pending = new Map<string, { id: string; controller: AbortController | undefined }>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

export function beginMapRequest(
  sessionId: string,
  requestId: string,
  controller?: AbortController,
): boolean {
  if (pending.has(sessionId)) return false;
  pending.set(sessionId, { id: requestId, controller });
  notify();
  return true;
}
export function ownsMapRequest(sessionId: string, requestId: string): boolean {
  return pending.get(sessionId)?.id === requestId;
}
export function finishMapRequest(sessionId: string, requestId: string): void {
  if (!ownsMapRequest(sessionId, requestId)) return;
  pending.delete(sessionId);
  notify();
}
export function cancelMapRequest(sessionId: string): void {
  const request = pending.get(sessionId);
  if (!request) return;
  pending.delete(sessionId);
  request.controller?.abort();
  notify();
}
export function isMapRequestPending(sessionId: string): boolean {
  return pending.has(sessionId);
}
export function useMapRequestPending(sessionId: string): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => isMapRequestPending(sessionId),
    () => false,
  );
}
