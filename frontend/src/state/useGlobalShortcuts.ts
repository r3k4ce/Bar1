import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { isEditableEventTarget } from "../utils/dom";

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
  canUndo: boolean;
  canRedo: boolean;
  onSave: () => Promise<void>;
  onTogglePlay: () => void;
  onToggleChordDrawer: () => void;
  onClearSelection: () => void;
  onToggleDrums: () => void;
  onToggleMute: (trackId: string) => void;
  onToggleSolo: (trackId: string) => void;
  onUndo: () => void;
  onRedo: () => void;
}

function isSpaceKey(event: KeyboardEvent): boolean {
  return event.code === "Space" || event.key === " ";
}

export function useGlobalShortcuts(options: UseGlobalShortcutsOptions) {
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const spaceHandledRef = useRef(false);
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

      if (options.dialogOpen || shortcutsOpen || isEditableEventTarget(event.target)) {
        return;
      }

      if (isSpaceKey(event)) {
        if (!options.hasTracks && !options.drumsEnabled && !options.isPlaying) {
          return;
        }
        spaceHandledRef.current = true;
        event.preventDefault();
        options.onTogglePlay();
        return;
      }

      if (event.key === "?" && !mod && !event.altKey) {
        event.preventDefault();
        setShortcutsOpen(true);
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

      if (!mod && !event.altKey && !event.shiftKey) {
        if (keyLower === "d") {
          event.preventDefault();
          options.onToggleDrums();
          return;
        }
        if (keyLower === "m" && options.selectedTrackId && !options.editingTrackId) {
          event.preventDefault();
          options.onToggleMute(options.selectedTrackId);
          return;
        }
        if (keyLower === "s" && options.selectedTrackId && !options.editingTrackId) {
          event.preventDefault();
          options.onToggleSolo(options.selectedTrackId);
          return;
        }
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

    const handleKeyUp = (event: KeyboardEvent) => {
      if (!isSpaceKey(event) || !spaceHandledRef.current) {
        return;
      }
      spaceHandledRef.current = false;
      const target = event.target as HTMLElement | null;
      if (target?.tagName === "BUTTON") {
        event.preventDefault();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("keyup", handleKeyUp);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("keyup", handleKeyUp);
    };
  }, []);

  return {
    shortcutsOpen,
    setShortcutsOpen,
  };
}
