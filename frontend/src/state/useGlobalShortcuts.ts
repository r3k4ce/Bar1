import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { isEditableEventTarget, isInteractiveEventTarget } from "../utils/dom";
import {
  getEffectiveBinding,
  hasRequiredModifier,
  matchesShortcutBinding,
  useShortcutPreferences,
} from "./shortcutPreferences";

interface UseGlobalShortcutsOptions {
  dialogOpen: boolean;
  hasTracks: boolean;
  isSavingArrangement: boolean;
  isPlaying: boolean;
  drumsEnabled: boolean;
  selectedTrackId: string | null;
  editingTrackId: string | null;
  alternativesBarIndex: number | null;
  chordDrawerOpen: boolean;
  musicalTypingEnabled?: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onSave: () => Promise<void>;
  onTogglePlay: () => void;
  onReturnToStart?: () => void;
  onToggleChordDrawer: () => void;
  onClearSelection: () => void;
  onToggleDrums: () => void;
  onTapTempo?: () => void;
  onToggleMute: (trackId: string) => void;
  onToggleSolo: (trackId: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleMusicalTyping?: () => void;
  onOpenShortcuts?: () => void;
}

function isSpaceKey(event: KeyboardEvent): boolean {
  return event.code === "Space" || event.key === " ";
}

export function useGlobalShortcuts(options: UseGlobalShortcutsOptions) {
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const { preferences } = useShortcutPreferences();
  const keyDownHandlerRef = useRef<(event: KeyboardEvent) => void>(() => {});

  useLayoutEffect(() => {
    keyDownHandlerRef.current = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      const keyLower = event.key.toLowerCase();

      if (mod && keyLower === "s") {
        event.preventDefault();
        if (!options.dialogOpen && !shortcutsOpen && options.hasTracks && !options.isSavingArrangement) {
          void options.onSave();
        }
        return;
      }

      if (options.dialogOpen || shortcutsOpen || event.defaultPrevented || isEditableEventTarget(event.target)) {
        return;
      }

      const interactiveTarget = isInteractiveEventTarget(event.target);

      if (isSpaceKey(event)) {
        if (mod || event.altKey || interactiveTarget) {
          return;
        }
        if (!options.hasTracks && !options.drumsEnabled && !options.isPlaying) {
          return;
        }
        event.preventDefault();
        options.onTogglePlay();
        return;
      }

      if (event.key === "Home") {
        if (mod || event.altKey || event.shiftKey || interactiveTarget) {
          return;
        }
        if (
          !options.onReturnToStart ||
          (!options.hasTracks && !options.drumsEnabled && !options.isPlaying)
        ) {
          return;
        }
        event.preventDefault();
        options.onReturnToStart();
        return;
      }

      const canTriggerCharacterShortcut = (
        id:
          | "showShortcuts"
          | "toggleMusicalTyping"
          | "toggleDrums"
          | "tapTempo"
          | "muteTrack"
          | "soloTrack",
      ) => {
        if (!matchesShortcutBinding(event, id, preferences)) {
          return false;
        }
        const binding = getEffectiveBinding(id, preferences);
        if (!hasRequiredModifier(binding) && interactiveTarget) {
          return false;
        }
        if (
          id !== "showShortcuts" &&
          id !== "toggleMusicalTyping" &&
          options.musicalTypingEnabled &&
          !hasRequiredModifier(binding)
        ) {
          return false;
        }
        return true;
      };

      if (canTriggerCharacterShortcut("showShortcuts")) {
        event.preventDefault();
        if (options.onOpenShortcuts) {
          options.onOpenShortcuts();
        } else {
          setShortcutsOpen(true);
        }
        return;
      }

      if (event.key === "Escape") {
        if (options.editingTrackId || options.alternativesBarIndex !== null) {
          return;
        }
        if (options.chordDrawerOpen) {
          options.onToggleChordDrawer();
        } else if (options.selectedTrackId !== null) {
          options.onClearSelection();
        }
        return;
      }

      if (options.onToggleMusicalTyping && canTriggerCharacterShortcut("toggleMusicalTyping")) {
        event.preventDefault();
        options.onToggleMusicalTyping();
        return;
      }

      if (canTriggerCharacterShortcut("toggleDrums")) {
        event.preventDefault();
        options.onToggleDrums();
        return;
      }

      if (options.onTapTempo && canTriggerCharacterShortcut("tapTempo")) {
        event.preventDefault();
        if (!event.repeat) {
          options.onTapTempo();
        }
        return;
      }

      if (
        canTriggerCharacterShortcut("muteTrack") &&
        options.selectedTrackId &&
        !options.editingTrackId
      ) {
        event.preventDefault();
        options.onToggleMute(options.selectedTrackId);
        return;
      }

      if (
        canTriggerCharacterShortcut("soloTrack") &&
        options.selectedTrackId &&
        !options.editingTrackId
      ) {
        event.preventDefault();
        options.onToggleSolo(options.selectedTrackId);
        return;
      }

      if (!options.editingTrackId && mod && !event.altKey) {
        if (!event.shiftKey && keyLower === "z") {
          event.preventDefault();
          if (options.canUndo) {
            options.onUndo();
          }
          return;
        }
        if (
          (event.shiftKey && keyLower === "z") ||
          (event.ctrlKey && !event.metaKey && !event.shiftKey && keyLower === "y")
        ) {
          event.preventDefault();
          if (options.canRedo) {
            options.onRedo();
          }
          return;
        }
      }
    };
  });

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      keyDownHandlerRef.current(event);
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  return {
    shortcutsOpen,
    setShortcutsOpen,
  };
}
