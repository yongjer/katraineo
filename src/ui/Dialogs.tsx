// The open modal dialog. Each dialog is in src/ui/dialogs, loaded the first time it opens (the web version starts
// faster without them), except those that guard against losing a game.

import { Component, lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { tf } from "../core/i18n";
import { setStatus, type DialogKind } from "../state/appState";
import { openDialog, useStore } from "../state/store";
import { RecoveryDialog, UnsavedDialog, UpdateDialog } from "./dialogs/SessionDialogs";

/** A dialog exported as `name` by a module loaded when it is first shown. */
function later<K extends string>(load: () => Promise<Record<K, () => ReactNode>>, name: K): ComponentType {
  return lazy<() => ReactNode>(async () => ({ default: (await load())[name] }));
}

const tools = () => import("./dialogs/ToolDialogs");

const DIALOGS: Record<Exclude<DialogKind, null>, ComponentType> = {
  unsaved: UnsavedDialog,
  recovery: RecoveryDialog,
  update: UpdateDialog,
  reanalyze: later(tools, "ReanalyzeDialog"),
  timer: later(tools, "TimerDialog"),
  tsumego: later(tools, "TsumegoDialog"),
  log: later(tools, "LogDialog"),
  importurl: later(tools, "ImportUrlDialog"),
  gotomove: later(tools, "GoToMoveDialog"),
  find: later(tools, "FindCommentsDialog"),
  report: later(() => import("./dialogs/ReportDialog"), "ReportDialog"),
  newgame: later(() => import("./dialogs/NewGameDialog"), "NewGameDialog"),
  settings: later(() => import("./dialogs/SettingsDialog"), "SettingsDialog"),
  engine: later(() => import("./dialogs/EngineDialog"), "EngineDialog"),
  ai: later(() => import("./dialogs/AiSettingsDialog"), "AiSettingsDialog"),
  shortcuts: later(() => import("./dialogs/ShortcutsDialog"), "ShortcutsDialog"),
  batch: later(() => import("./dialogs/BatchDialog"), "BatchDialog"),
  progress: later(() => import("./dialogs/ProgressDialog"), "ProgressDialog"),
  deck: later(() => import("./dialogs/DeckDialog"), "DeckDialog"),
  contribute: later(() => import("./dialogs/ContributeDialog"), "ContributeDialog"),
};

/** Closes a dialog that could not be shown (its code could not be loaded, say offline) and says why. */
class DialogBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    setStatus(tf("dialog:failed", { error: String(error) }), "error");
    openDialog(null);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function Dialogs() {
  const dialog = useStore((s) => s.dialog);
  if (!dialog) return null;
  const Dialog = DIALOGS[dialog];
  return (
    <DialogBoundary key={dialog}>
      <Suspense fallback={null}>
        <Dialog />
      </Suspense>
    </DialogBoundary>
  );
}
