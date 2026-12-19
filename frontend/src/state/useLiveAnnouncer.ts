import { createContext, useContext, useEffect, useRef } from "react";

export type LivePoliteness = "polite" | "assertive";

export type AnnounceFn = (message: string, politeness?: LivePoliteness) => void;

const noopAnnounce: AnnounceFn = () => {};

export const LiveAnnouncerContext = createContext<AnnounceFn>(noopAnnounce);

export function useLiveAnnouncer(): AnnounceFn {
  return useContext(LiveAnnouncerContext);
}

/**
 * Announces `message` via the persistent app-level live announcer whenever
 * `active` becomes true or `message` changes while `active` is true.
 */
export function useAnnounceOnChange(
  active: boolean,
  message: string,
  politeness: LivePoliteness = "polite",
): void {
  const announce = useLiveAnnouncer();
  const lastAnnouncedRef = useRef<string | null>(null);

  useEffect(() => {
    const trimmed = message.trim();
    if (!active || !trimmed) {
      lastAnnouncedRef.current = null;
      return;
    }
    if (lastAnnouncedRef.current === trimmed) {
      return;
    }
    lastAnnouncedRef.current = trimmed;
    announce(trimmed, politeness);
  }, [active, announce, message, politeness]);
}
