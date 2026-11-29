// The tabs of the open games (src/state/tabs.ts): click to show one, middle-click or × to close it, + for a new game.
// From the keyboard, a tab list: the arrow keys (and Home, End) go from tab to tab, Enter or Space shows the one with
// the focus, Delete closes it.

import type { KeyboardEvent } from "react";
import { t } from "../core/i18n";
import { newTab, requestCloseTab, switchTab, tabTitle, useStore } from "../state/store";
import { useShortcutLabels } from "./shortcuts";

export function TabBar() {
  const tabs = useStore((s) => s.tabs);
  const active = useStore((s) => s.activeTab);
  const activeGame = useStore((s) => s.game);
  const activeDirty = useStore((s) => s.dirty);
  useStore((s) => s.tick); // titles follow the game (players set, saved under a new name)
  const key = useShortcutLabels();
  const keyHint = (action: string) => (key(action) ? ` (${key(action)})` : "");
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const tabEls = [...e.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")];
    const i = tabEls.indexOf(document.activeElement as HTMLElement);
    if (i < 0 || e.ctrlKey || e.metaKey || e.altKey) return;
    const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: tabEls.length - 1 }[e.key];
    if (to !== undefined) tabEls[(to + tabEls.length) % tabEls.length].focus();
    else if (e.key === "Enter" || e.key === " ") switchTab(tabs[i].id);
    else if (e.key === "Delete") requestCloseTab(tabs[i].id);
    else return;
    e.preventDefault();
    e.stopPropagation(); // not to the window, where these keys step through the game
  };
  return (
    <nav className="tab-bar" aria-label={t("gametab:games")}>
      <div className="tab-list" role="tablist" aria-label={t("gametab:games")} onKeyDown={onKeyDown}>
        {tabs.map((tab) => {
          const isActive = tab.id === active;
          const game = isActive && activeGame ? activeGame : tab.game;
          const dirty = isActive ? activeDirty : tab.dirty;
          const title = tabTitle(game);
          const close = `${t("gametab:close")}${isActive ? keyHint("close-tab") : ""}`;
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              tabIndex={isActive ? 0 : -1}
              aria-keyshortcuts="Delete"
              className={`game-tab ${isActive ? "active" : ""}`}
              title={game.sgfFilename ?? title}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  requestCloseTab(tab.id);
                }
              }}
              onClick={() => switchTab(tab.id)}
            >
              {dirty && <span className="tab-dirty" aria-hidden="true" />}
              <span className="tab-title">
                {title}
                {dirty && <span className="visually-hidden">, {t("gametab:unsaved")}</span>}
              </span>
              {/* for the mouse: the keyboard closes the tab with Delete (or the shortcut), as a button in a tab
                  would be a control inside a control */}
              <span
                className="tab-close"
                aria-hidden="true"
                title={close}
                onClick={(e) => {
                  e.stopPropagation();
                  requestCloseTab(tab.id);
                }}
              >
                ✕
              </span>
            </div>
          );
        })}
      </div>
      <button
        className="tab-new"
        title={`${t("gametab:new")}${keyHint("new-tab")}`}
        aria-label={t("gametab:new")}
        onClick={newTab}
      >
        +
      </button>
    </nav>
  );
}
