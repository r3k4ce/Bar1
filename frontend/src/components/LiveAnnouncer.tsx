import { useCallback, useState, type ReactNode } from "react";
import { LiveAnnouncerContext, type LivePoliteness } from "../state/useLiveAnnouncer";

interface LiveSlots {
  politeA: string;
  politeB: string;
  politeToggle: boolean;
  assertiveA: string;
  assertiveB: string;
  assertiveToggle: boolean;
}

const INITIAL_SLOTS: LiveSlots = {
  politeA: "",
  politeB: "",
  politeToggle: false,
  assertiveA: "",
  assertiveB: "",
  assertiveToggle: false,
};

interface LiveAnnouncerProviderProps {
  children: ReactNode;
}

/**
 * Mounts persistent live regions at the application root so assistive
 * technologies register them on initial page load. Alternates between paired
 * slots so repeated identical announcements are still spoken.
 */
export function LiveAnnouncerProvider({ children }: LiveAnnouncerProviderProps) {
  const [slots, setSlots] = useState<LiveSlots>(INITIAL_SLOTS);

  const announce = useCallback((message: string, politeness: LivePoliteness = "polite") => {
    const trimmed = message.trim();
    if (!trimmed) {
      return;
    }
    setSlots((prev) => {
      if (politeness === "assertive") {
        const nextToggle = !prev.assertiveToggle;
        return {
          ...prev,
          assertiveToggle: nextToggle,
          assertiveA: nextToggle ? trimmed : "",
          assertiveB: nextToggle ? "" : trimmed,
        };
      }
      const nextToggle = !prev.politeToggle;
      return {
        ...prev,
        politeToggle: nextToggle,
        politeA: nextToggle ? trimmed : "",
        politeB: nextToggle ? "" : trimmed,
      };
    });
  }, []);

  return (
    <LiveAnnouncerContext.Provider value={announce}>
      {children}
      <div className="sr-only" data-testid="app-live-announcer">
        <div role="status" aria-live="polite" aria-atomic="true">
          {slots.politeA}
        </div>
        <div role="status" aria-live="polite" aria-atomic="true">
          {slots.politeB}
        </div>
        <div aria-live="assertive" aria-atomic="true">
          {slots.assertiveA}
        </div>
        <div aria-live="assertive" aria-atomic="true">
          {slots.assertiveB}
        </div>
      </div>
    </LiveAnnouncerContext.Provider>
  );
}
