// The tabs of the open games (src/state/tabs.ts): click to show one, middle-click or × to close it, + for a new game.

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
  return (
    <nav className="tab-bar" role="tablist" aria-label={t("gametab:games")}>
      {tabs.map((tab) => {
        const isActive = tab.id === active;
        const game = isActive && activeGame ? activeGame : tab.game;
        const dirty = isActive ? activeDirty : tab.dirty;
        const title = tabTitle(game);
        return (
          <div
            key={tab.id}
            role="tab"
            aria-selected={isActive}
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
            {dirty && <span className="tab-dirty" aria-label={t("gametab:unsaved")} />}
            <span className="tab-title">{title}</span>
            <button
              className="tab-close"
              aria-label={`${t("gametab:close")}${isActive ? keyHint("close-tab") : ""}`}
              title={`${t("gametab:close")}${isActive ? keyHint("close-tab") : ""}`}
              onClick={(e) => {
                e.stopPropagation();
                requestCloseTab(tab.id);
              }}
            >
              ✕
            </button>
          </div>
        );
      })}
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
