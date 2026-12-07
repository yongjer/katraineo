// KaTrain's keyboard shortcuts (the KEY_ variables of its theme files, katrain/gui/theme.py, as katrain/__main__.py
// reads them) translated to the shortcuts of a theme file here: action id (src/ui/shortcuts.ts) → key combinations.

/** KaTrain's variables: its defaults, and the actions here with what goes before the key (KaTrain wants Ctrl for some,
 * and its navigation keys do more with Shift and Ctrl). */
const VARIABLES: Record<string, { defaults: string[]; actions: Record<string, string> }> = {
  KEY_AI_MOVE: { defaults: ["enter", "numpadenter"], actions: { "ai-move": "" } },
  KEY_PASS: { defaults: ["p"], actions: { pass: "" } },
  KEY_DEEPERANALYSIS_POPUP: { defaults: ["f2"], actions: { reanalyze: "" } },
  KEY_REPORT_POPUP: { defaults: ["f3"], actions: { report: "" } },
  KEY_TIMER_POPUP: { defaults: ["f5"], actions: { "timer-settings": "" } },
  KEY_AI_POPUP: { defaults: ["f7"], actions: { "ai-settings": "" } },
  KEY_CONFIG_POPUP: { defaults: ["f8"], actions: { settings: "" } },
  KEY_TSUMEGO_FRAME: { defaults: ["f10"], actions: { "tsumego-frame": "" } },
  KEY_NEW_GAME: { defaults: ["n"], actions: { "new-game": "Mod+" } },
  KEY_SAVE_GAME: { defaults: ["s"], actions: { save: "Mod+" } },
  KEY_SAVE_GAME_AS: { defaults: ["d"], actions: { "save-as": "Mod+" } },
  KEY_LOAD_GAME: { defaults: ["l"], actions: { load: "Mod+" } },
  KEY_ANALYSIS_CONTROLS_SHOW_CHILDREN: { defaults: ["q"], actions: { "show-children": "" } },
  KEY_ANALYSIS_CONTROLS_EVAL: { defaults: ["w"], actions: { eval: "" } },
  KEY_ANALYSIS_CONTROLS_HINTS: { defaults: ["e"], actions: { hints: "" } },
  KEY_ANALYSIS_CONTROLS_POLICY: { defaults: ["r"], actions: { policy: "" } },
  KEY_ANALYSIS_CONTROLS_OWNERSHIP: { defaults: ["t"], actions: { ownership: "" } },
  KEY_ANALYZE_EXTRA_EXTRA: { defaults: ["a"], actions: { extra: "" } },
  KEY_ANALYZE_EXTRA_EQUALIZE: { defaults: ["s"], actions: { equalize: "" } },
  KEY_ANALYZE_EXTRA_SWEEP: { defaults: ["d"], actions: { sweep: "" } },
  KEY_ANALYZE_EXTRA_ALTERNATIVE: { defaults: ["f"], actions: { alternatives: "" } },
  KEY_SELECT_BOX: { defaults: ["g"], actions: { region: "" } },
  KEY_RESET_ANALYSIS: { defaults: ["h"], actions: { "reset-analysis": "Mod+" } },
  KEY_INSERT_MODE: { defaults: ["i"], actions: { insert: "" } },
  KEY_SELFPLAY_TO_END: { defaults: ["l"], actions: { "play-to-end": "" } },
  KEY_STOP_ANALYSIS: { defaults: ["escape"], actions: { "stop-analysis": "" } },
  KEY_TOGGLE_CONTINUOUS_ANALYSIS: { defaults: ["spacebar"], actions: { ponder: "" } },
  KEY_TOGGLE_MOVENUM: { defaults: ["m"], actions: { "move-numbers": "" } },
  KEY_COPY: { defaults: ["c"], actions: { "copy-sgf": "Mod+" } },
  KEY_PASTE: { defaults: ["v"], actions: { "paste-sgf": "Mod+" } },
  KEY_NAV_BRANCH_DOWN: { defaults: ["down"], actions: { "branch-down": "" } },
  KEY_NAV_BRANCH_UP: { defaults: ["up"], actions: { "branch-up": "" } },
  KEY_NAV_NEXT: { defaults: ["right", "x"], actions: { redo: "", "redo-10": "Shift+", end: "Mod+" } },
  KEY_NAV_PREV: { defaults: ["left", "z"], actions: { undo: "", "undo-10": "Shift+", start: "Mod+" } },
  KEY_NAV_GAME_START: { defaults: ["home"], actions: { start: "" } },
  KEY_NAV_GAME_END: { defaults: ["end"], actions: { end: "" } },
  KEY_NAV_PREV_BRANCH: { defaults: ["b"], actions: { "branch-point": "", "main-branch-point": "Shift+" } },
  KEY_NAV_MISTAKE: { defaults: ["n"], actions: { "next-mistake": "", "previous-mistake": "Shift+" } },
  KEY_MOVE_TREE_DELETE_SELECTED_NODE: { defaults: ["delete"], actions: { "delete-node": "Mod+" } },
  KEY_MOVE_TREE_MAKE_SELECTED_NODE_MAIN_BRANCH: { defaults: ["pageup"], actions: { "main-branch": "" } },
  KEY_MOVE_TREE_TOGGLE_SELECTED_NODE_COLLAPSE: { defaults: ["c"], actions: { collapse: "" } },
  KEY_PAUSE_TIMER: { defaults: ["pause", "break", "f15"], actions: { "pause-timer": "" } },
  KEY_TOGGLE_COORDINATES: { defaults: ["k"], actions: { coordinates: "" } },
  KEY_ZEN: { defaults: ["`", "~", "f12"], actions: { focus: "" } },
};

/** KaTrain's key variables that have no action here. */
const NO_COUNTERPART = new Set([
  "KEY_TEACHER_POPUP",
  "KEY_CONTRIBUTE_POPUP",
  "KEY_SUBMIT_POPUP",
  "KEY_PAUSE_CONTRIBUTE",
  "KEY_STOP_CONTRIBUTING",
]);

/** Kivy's names of keys, and theirs here; letters, digits and the other characters are the same. */
const KEY_NAMES: Record<string, string> = {
  spacebar: "Space",
  escape: "Escape",
  enter: "Enter",
  numpadenter: "Enter",
  backspace: "Backspace",
  tab: "Tab",
  delete: "Delete",
  insert: "Insert",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  pause: "Pause",
  break: "Pause",
  "~": "Shift+`",
};

/** A key of Kivy's as a key here, or null when there is none. */
function keyOf(name: string): string | null {
  const lower = name.toLowerCase();
  if (lower in KEY_NAMES) return KEY_NAMES[lower];
  const f = /^f([1-9]|1\d|2[0-4])$/.exec(lower);
  if (f) return `F${f[1]}`;
  const numpad = /^numpad(\d)$/.exec(lower);
  if (numpad) return numpad[1];
  if (/^[a-z0-9`\-=[\]\\;',./]$/.test(lower)) return lower.toUpperCase();
  return null;
}

/** Whether a variable of KaTrain's is one of its keys. */
export const isKatrainKey = (key: string) => key in VARIABLES || NO_COUNTERPART.has(key);

/**
 * The shortcuts of a theme file of KaTrain's: the keys of every action that one of its key variables changes (one equal
 * to KaTrain's default changes nothing), with what could not be used.
 */
export function translateKatrainKeys(theme: Record<string, unknown>): {
  shortcuts: Record<string, string[]>;
  warnings: string[];
} {
  const warnings: string[] = [];
  const given = new Map<string, string[]>();
  for (const [variable, value] of Object.entries(theme)) {
    if (NO_COUNTERPART.has(variable)) {
      warnings.push(`${variable}: KaTrain's, with no counterpart here`);
      continue;
    }
    if (!(variable in VARIABLES)) continue;
    const list = typeof value === "string" ? [value] : value;
    if (!Array.isArray(list) || !list.every((k) => typeof k === "string" && k)) {
      warnings.push(`${variable}: cannot be used: ${JSON.stringify(value).slice(0, 80)}`);
      continue;
    }
    if (JSON.stringify(list) === JSON.stringify(VARIABLES[variable].defaults)) continue;
    const keys: string[] = [];
    for (const name of list as string[]) {
      const key = keyOf(name);
      if (key) keys.push(key);
      else warnings.push(`${variable}: "${name}" is no key here`);
    }
    given.set(variable, keys);
  }
  // an action takes its keys from all the variables it has, the theme's or KaTrain's defaults
  const touched = new Set([...given.keys()].flatMap((variable) => Object.keys(VARIABLES[variable].actions)));
  const shortcuts: Record<string, string[]> = {};
  for (const action of touched) {
    const keys: string[] = [];
    for (const [variable, { defaults, actions }] of Object.entries(VARIABLES)) {
      if (!(action in actions)) continue;
      const own = given.get(variable) ?? defaults.map(keyOf).filter((k): k is string => k !== null);
      for (const key of own) keys.push(actions[action] + key);
    }
    shortcuts[action] = [...new Set(keys)];
  }
  return { shortcuts, warnings };
}
