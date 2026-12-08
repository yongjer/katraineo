// General, engine and teacher settings.

import { useEffect, useState } from "react";
import { TOP_MOVE_OPTIONS } from "../../core/constants";
import { ENGINE_BACKENDS, resolveEngineBackend } from "../../core/engine";
import { t, tf } from "../../core/i18n";
import type { AppConfig } from "../../state/config";
import { platform } from "../../state/platform";
import {
  getEngine,
  openDialog,
  requestCloseDialog,
  setDialogCloseGuard,
  updateConfig,
  useStore,
} from "../../state/store";
import { LANGUAGES } from "../i18nLoader";
import { ModelPicker } from "../ModelPicker";
import {
  BOARD_STYLES,
  EVAL_COLORS,
  IS_MAC,
  STONE_MARKS,
  STONE_STYLES,
  TERRITORY_STYLES,
  UI_THEMES,
  appearanceOf,
  evalPalette,
} from "../theme";
import { Field, Modal, NumberInput } from "./common";
import { STYLE_KEYS } from "../../core/themeFile";
import { customTheme, importTheme, loadThemes, removeTheme } from "../../state/themes";
import { KatagoBuildField } from "./KatagoBuilds";
import { KatagoFallback } from "./KatagoFallback";

export function SettingsDialog() {
  const config = useStore((s) => s.config);
  const [draft, setDraft] = useState<AppConfig>(() => structuredClone(config));
  const close = () => openDialog(null);
  const edit = (f: (c: AppConfig) => void) =>
    setDraft((d) => {
      const c = structuredClone(d);
      f(c);
      return c;
    });
  const e = draft.engine;
  const backend = resolveEngineBackend(e);
  const tr = draft.trainer;
  const appearance = appearanceOf(draft.ui.appearance);
  const themes = useStore((s) => s.themes.list);
  const images = customTheme(appearance.theme, themes)?.images;
  const engine = getEngine();
  const remoteOnly = !!platform.remoteEngineOnly?.();
  const localEngineDead = backend === "local" && !!engine && engine.state === "dead";
  const browseKatago = async () => {
    const path = await platform.pickFile({ title: t("engine:katago") });
    if (path) edit((c) => void (c.engine.katago = path));
  };
  const browseConfig = async () => {
    const path = await platform.pickFile({
      title: t("engine:config"),
      filterName: "KataGo config",
      extensions: ["cfg"],
    });
    if (path) edit((c) => void (c.engine.config = path));
  };
  const browseWatchFolder = async () => {
    const path = await platform.pickFolder(t("watch:folder"));
    if (path) edit((c) => void (c.general.watch_folder = path));
  };
  // Closing with unsaved changes asks first, instead of silently dropping them.
  const saved = (c: AppConfig) => JSON.stringify([c.general, c.engine, c.trainer, c.ui.appearance]);
  const dirty = saved(draft) !== saved(config);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    setDialogCloseGuard(() => {
      if (dirty) setConfirming(true);
      return dirty;
    });
    return () => setDialogCloseGuard(null);
  }, [dirty]);
  const apply = () => {
    close();
    // applying also retries an engine that has stopped, even with unchanged settings
    updateConfig(
      (c) => {
        c.general = draft.general;
        c.engine = draft.engine;
        c.trainer = draft.trainer;
        c.ui.appearance = draft.ui.appearance;
      },
      { restartDeadEngine: true },
    );
  };
  const footer = (
    <div className="modal-actions">
      {confirming && (
        <>
          <span className="unsaved">{t("settings:unsaved")}</span>
          <button className="text-button" onClick={close}>
            {t("settings:discard")}
          </button>
        </>
      )}
      <button className="primary" onClick={apply}>
        {t("update settings")}
      </button>
    </div>
  );
  return (
    <Modal title={t("general settings title")} onClose={requestCloseDialog} footer={footer}>
      <h3>{t("general settings")}</h3>
      <Field label={t("menu:lang")}>
        <select value={draft.general.lang} onChange={(ev) => edit((c) => void (c.general.lang = ev.target.value))}>
          {LANGUAGES.map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("load sgf rewind")}>
        <input
          type="checkbox"
          checked={draft.general.load_sgf_rewind}
          onChange={(ev) => edit((c) => void (c.general.load_sgf_rewind = ev.target.checked))}
        />
      </Field>
      <Field label={t("load sgf fast analysis")}>
        <input
          type="checkbox"
          checked={draft.general.load_fast_analysis}
          onChange={(ev) => edit((c) => void (c.general.load_fast_analysis = ev.target.checked))}
        />
      </Field>
      <Field label={t("touch:confirm")} hint={t("touch:confirm:hint")}>
        <input
          type="checkbox"
          checked={draft.general.touch_confirm}
          onChange={(ev) => edit((c) => void (c.general.touch_confirm = ev.target.checked))}
        />
      </Field>
      <Field label={t("general:anim_pv_moves")}>
        <NumberInput
          min={0}
          step={1}
          value={draft.general.anim_pv_moves}
          onValue={(v) => edit((c) => void (c.general.anim_pv_moves = Math.max(0, Math.round(v))))}
        />
      </Field>
      <Field label={t("general:anim_pv_time")}>
        <NumberInput
          min={0.05}
          step={0.1}
          value={draft.general.anim_pv_time}
          onValue={(v) => edit((c) => void (c.general.anim_pv_time = Math.max(0.05, v)))}
        />
      </Field>
      <Field label={t("replay:seconds")}>
        <NumberInput
          min={0.1}
          step={0.5}
          value={draft.general.replay_seconds}
          onValue={(v) => edit((c) => void (c.general.replay_seconds = Math.max(0.1, v)))}
        />
      </Field>
      <Field label={t("general:debug_level")} hint={t("debug:hint")}>
        <select
          value={draft.general.debug_level}
          onChange={(ev) => edit((c) => void (c.general.debug_level = Number(ev.target.value)))}
        >
          {[0, 1, 2].map((level) => (
            <option key={level} value={level}>
              {t(`debug:${level}`)}
            </option>
          ))}
        </select>
      </Field>
      {platform.isDesktop && (
        <Field label={t("check for updates")}>
          <input
            type="checkbox"
            checked={draft.general.check_for_updates}
            onChange={(ev) => edit((c) => void (c.general.check_for_updates = ev.target.checked))}
          />
        </Field>
      )}
      {platform.isDesktop && (
        <Field label={t("watch:folder")} hint={t("watch:folder:hint")}>
          <span className="input-with-browse">
            <input
              value={draft.general.watch_folder}
              placeholder={t("watch:off")}
              onChange={(ev) => edit((c) => void (c.general.watch_folder = ev.target.value))}
              spellCheck={false}
            />
            <button type="button" className="text-button small" onClick={() => void browseWatchFolder()}>
              {t("settings:browse")}
            </button>
            {draft.general.watch_folder && (
              <button
                type="button"
                className="text-button small"
                onClick={() => edit((c) => void (c.general.watch_folder = ""))}
              >
                {t("watch:stop")}
              </button>
            )}
          </span>
        </Field>
      )}

      <h3>{t("appearance")}</h3>
      <ThemeField theme={appearance.theme} edit={edit} />
      <Field label={t("appearance:board")}>
        <select
          value={appearance.board}
          onChange={(ev) => edit((c) => void (c.ui.appearance.board = ev.target.value as typeof appearance.board))}
        >
          {BOARD_STYLES.map((v) => (
            <option key={v} value={v}>
              {t(`appearance:board:${v}`)}
            </option>
          ))}
          {(images?.board || appearance.board === "theme") && (
            <option value="theme">{t("appearance:board:theme")}</option>
          )}
        </select>
      </Field>
      <Field label={t("appearance:stones")}>
        <select
          value={appearance.stones}
          onChange={(ev) => edit((c) => void (c.ui.appearance.stones = ev.target.value as typeof appearance.stones))}
        >
          {STONE_STYLES.map((v) => (
            <option key={v} value={v}>
              {t(`appearance:stones:${v}`)}
            </option>
          ))}
          {(images?.black || appearance.stones === "theme") && (
            <option value="theme">{t("appearance:stones:theme")}</option>
          )}
        </select>
      </Field>
      <Field label={t("appearance:territory")}>
        <select
          value={appearance.territory}
          onChange={(ev) =>
            edit((c) => void (c.ui.appearance.territory = ev.target.value as typeof appearance.territory))
          }
        >
          {TERRITORY_STYLES.map((v) => (
            <option key={v} value={v}>
              {t(`appearance:territory:${v}`)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("appearance:stone-marks")} hint={t("appearance:stone-marks:hint")}>
        <select
          value={appearance.stoneMarks}
          onChange={(ev) =>
            edit((c) => void (c.ui.appearance.stoneMarks = ev.target.value as typeof appearance.stoneMarks))
          }
        >
          {STONE_MARKS.map((v) => (
            <option key={v} value={v}>
              {t(`appearance:stone-marks:${v}`)}
            </option>
          ))}
        </select>
      </Field>

      <h3>{t("engine settings")}</h3>
      {/* a phone, a tablet or a browser only connects to a KataGo server */}
      {!remoteOnly && (
        <div className="backend-tabs">
          <div className="tabs" role="tablist">
            {ENGINE_BACKENDS.map((b) => (
              <button
                key={b}
                role="tab"
                aria-selected={backend === b}
                className={backend === b ? "active" : ""}
                onClick={() => edit((c) => void (c.engine.backend = b))}
              >
                {t(`engine:tab:${b}`)}
              </button>
            ))}
          </div>
          <span className="backend-note">{t("engine:backend:note")}</span>
        </div>
      )}
      {backend === "local" && (
        <>
          {platform.isDesktop && !IS_MAC && localEngineDead && (
            <KatagoFallback path={e.katago} onDownloaded={(path) => edit((c) => void (c.engine.katago = path))} />
          )}
          {platform.isDesktop && !IS_MAC && (
            <KatagoBuildField path={e.katago} onPath={(path) => edit((c) => void (c.engine.katago = path))} />
          )}
          <Field label={t("engine:katago")} hint={t("engine:katago:hint")}>
            <span className="input-with-browse">
              <input
                value={e.katago}
                onChange={(ev) => edit((c) => void (c.engine.katago = ev.target.value))}
                spellCheck={false}
              />
              {platform.isDesktop && (
                <button type="button" className="text-button small" onClick={() => void browseKatago()}>
                  {t("settings:browse")}
                </button>
              )}
            </span>
          </Field>
          <ModelPicker
            model={e.model}
            humanlikeModel={e.humanlike_model}
            onModel={(v) => edit((c) => void (c.engine.model = v))}
            onHumanlikeModel={(v) => edit((c) => void (c.engine.humanlike_model = v))}
          />
          {!platform.isDesktop && (
            <>
              <Field label={t("engine:model")}>
                <input
                  value={e.model}
                  onChange={(ev) => edit((c) => void (c.engine.model = ev.target.value))}
                  spellCheck={false}
                />
              </Field>
              <Field label={t("engine:humanlike_model")}>
                <input
                  value={e.humanlike_model}
                  onChange={(ev) => edit((c) => void (c.engine.humanlike_model = ev.target.value))}
                  spellCheck={false}
                />
              </Field>
            </>
          )}
          <Field label={t("engine:config")}>
            <span className="input-with-browse">
              <input
                value={e.config}
                onChange={(ev) => edit((c) => void (c.engine.config = ev.target.value))}
                spellCheck={false}
              />
              {platform.isDesktop && (
                <button type="button" className="text-button small" onClick={() => void browseConfig()}>
                  {t("settings:browse")}
                </button>
              )}
            </span>
          </Field>
        </>
      )}
      {backend === "remote" && (
        <Field
          label={t("engine:remote_url")}
          hint={t(
            platform.isMobile
              ? "engine:remote_url:mobile"
              : remoteOnly
                ? "engine:remote_url:web"
                : "engine:remote_url:hint",
          )}
        >
          <input
            value={e.remote_url ?? ""}
            placeholder="wss://"
            onChange={(ev) => edit((c) => void (c.engine.remote_url = ev.target.value))}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            inputMode="url"
            // where a phone, a tablet or the web version starts, until it knows a KataGo server
            autoFocus={remoteOnly && !(e.remote_url ?? "").trim()}
          />
        </Field>
      )}
      {backend === "custom" && (
        <Field label={t("engine:altcommand")} hint={t("engine:altcommand:hint")}>
          <input
            value={e.altcommand}
            onChange={(ev) => edit((c) => void (c.engine.altcommand = ev.target.value))}
            spellCheck={false}
          />
        </Field>
      )}
      <Field label={t("engine:max_visits")}>
        <NumberInput
          min={1}
          value={e.max_visits}
          onValue={(v) => edit((c) => void (c.engine.max_visits = Math.max(1, Math.round(v))))}
        />
      </Field>
      <Field label={t("engine:fast_visits")}>
        <NumberInput
          min={1}
          value={e.fast_visits}
          onValue={(v) => edit((c) => void (c.engine.fast_visits = Math.max(1, Math.round(v))))}
        />
      </Field>
      <Field label={t("engine:max_time")} hint={t("engine:time:hint")}>
        <NumberInput
          min={0.1}
          step={0.5}
          value={e.max_time}
          onValue={(v) => edit((c) => void (c.engine.max_time = v))}
        />
      </Field>
      <Field label={t("engine:wide_root_noise")} hint={t("engine:wide_root_noise:hint")}>
        <NumberInput
          min={0}
          step={0.01}
          value={e.wide_root_noise}
          onValue={(v) => edit((c) => void (c.engine.wide_root_noise = v))}
        />
      </Field>

      <h3>{t("teacher settings")}</h3>
      <Field label={t("lock:ai")} hint={t("lock:ai:hint")}>
        <input
          type="checkbox"
          checked={tr.lock_ai}
          onChange={(ev) => edit((c) => void (c.trainer.lock_ai = ev.target.checked))}
        />
      </Field>
      <Field label={t("theme")}>
        <select value={tr.theme} onChange={(ev) => edit((c) => void (c.trainer.theme = ev.target.value))}>
          {Object.keys(EVAL_COLORS).map((k) => (
            <option key={k} value={k}>
              {t(k)}
            </option>
          ))}
        </select>
      </Field>
      <div className="threshold-table">
        <span>{t("point loss threshold")}</span>
        <span>{t("dot color")}</span>
        <span>{t("show dots")}</span>
        <span>{t("save dots")}</span>
        <span>{t("num undos").replace(/\s*\n\s*/g, " ")}</span>
        {tr.eval_thresholds.map((thr, i) => (
          <ThresholdRow key={i} i={i} thr={thr} draft={draft} edit={edit} />
        ))}
      </div>
      <Field label={t("show last n dots")}>
        <NumberInput
          min={0}
          value={tr.eval_on_show_last}
          onValue={(v) => edit((c) => void (c.trainer.eval_on_show_last = Math.max(0, Math.round(v))))}
        />
      </Field>
      <Field label={t("show ai dots")}>
        <input
          type="checkbox"
          checked={tr.eval_show_ai}
          onChange={(ev) => edit((c) => void (c.trainer.eval_show_ai = ev.target.checked))}
        />
      </Field>
      <Field label={t("show move numbers")}>
        <input
          type="checkbox"
          checked={tr.show_move_numbers}
          onChange={(ev) => edit((c) => void (c.trainer.show_move_numbers = ev.target.checked))}
        />
      </Field>
      <Field label={t("stats on top move")}>
        <span className="pair">
          {(["top_moves_show", "top_moves_show_secondary"] as const).map((key) => (
            <select key={key} value={tr[key]} onChange={(ev) => edit((c) => void (c.trainer[key] = ev.target.value))}>
              {TOP_MOVE_OPTIONS.map((o) => (
                <option key={o} value={o}>
                  {t(o)}
                </option>
              ))}
            </select>
          ))}
        </span>
      </Field>
      <Field label={t("show stats if")}>
        <NumberInput
          min={0}
          value={tr.low_visits}
          onValue={(v) => edit((c) => void (c.trainer.low_visits = Math.max(0, Math.round(v))))}
        />
      </Field>
      <Field label={t("show two digits for point loss near zero")}>
        <input
          type="checkbox"
          checked={tr.extra_precision}
          onChange={(ev) => edit((c) => void (c.trainer.extra_precision = ev.target.checked))}
        />
      </Field>
      <Field label={t("cache analysis to sgf")}>
        <input
          type="checkbox"
          checked={tr.save_analysis}
          onChange={(ev) => edit((c) => void (c.trainer.save_analysis = ev.target.checked))}
        />
      </Field>
      <p className="muted">
        {platform.isDesktop
          ? t("config file path") + " config.json"
          : t(platform.isMobile ? "settings:stored:app" : "settings:stored:browser")}
      </p>
    </Modal>
  );
}

function ThresholdRow({
  i,
  thr,
  draft,
  edit,
}: {
  i: number;
  thr: number;
  draft: AppConfig;
  edit: (f: (c: AppConfig) => void) => void;
}) {
  const colors = evalPalette(draft.trainer.theme, draft.ui.appearance.theme);
  return (
    <>
      <NumberInput
        step={0.5}
        min={0}
        value={thr}
        onValue={(v) => edit((c) => void (c.trainer.eval_thresholds[i] = Math.max(0, v)))}
      />
      <span className="swatch" style={{ background: colors[i] }} />
      <input
        type="checkbox"
        checked={draft.trainer.show_dots[i]}
        onChange={(ev) => edit((c) => void (c.trainer.show_dots[i] = ev.target.checked))}
      />
      <input
        type="checkbox"
        checked={draft.trainer.save_feedback[i]}
        onChange={(ev) => edit((c) => void (c.trainer.save_feedback[i] = ev.target.checked))}
      />
      <NumberInput
        step={0.1}
        min={0}
        value={draft.trainer.num_undo_prompts[i] ?? 0}
        onValue={(v) => edit((c) => void (c.trainer.num_undo_prompts[i] = Math.max(0, v)))}
      />
    </>
  );
}

/**
 * The UI theme: the built-in ones, then the theme files (THEMES.md), which can be imported here, and on the desktop
 * also put in the themes folder. Choosing a theme file that names a board or stone style chooses those too.
 */
function ThemeField({ theme, edit }: { theme: string; edit: (f: (c: AppConfig) => void) => void }) {
  const { list, folder } = useStore((s) => s.themes);
  const chosen = customTheme(theme, list);
  const choose = (value: string) =>
    edit((c) => {
      c.ui.appearance.theme = value as AppConfig["ui"]["appearance"]["theme"];
      const custom = customTheme(value); // the themes as they are now, an imported one included
      const a = c.ui.appearance;
      // its own pictures, unless it names a style; those of the theme before are gone with it
      if (custom?.images?.board) a.board = "theme";
      else if (a.board === "theme") a.board = BOARD_STYLES[0];
      if (custom?.images?.black) a.stones = "theme";
      else if (a.stones === "theme") a.stones = STONE_STYLES[0];
      for (const key of STYLE_KEYS) if (custom?.[key]) Object.assign(a, { [key]: custom[key] });
    });
  const missing = theme.startsWith("custom:") && !chosen;
  return (
    <Field label={t("appearance:theme")} hint={folder ? tf("theme:folder", { folder }) : t("theme:files")}>
      <span className="input-with-browse">
        <select value={theme} onChange={(ev) => choose(ev.target.value)}>
          {UI_THEMES.map((v) => (
            <option key={v} value={v}>
              {t(`appearance:theme:${v}`)}
            </option>
          ))}
          {list.map((custom) => (
            <option key={custom.id} value={`custom:${custom.id}`}>
              {custom.name}
            </option>
          ))}
          {missing && <option value={theme}>{tf("theme:missing", { name: theme.slice("custom:".length) })}</option>}
        </select>
        <button
          type="button"
          onClick={async () => {
            const id = await importTheme();
            if (id) choose(`custom:${id}`);
          }}
        >
          {t("theme:import")}
        </button>
        {chosen?.source === "imported" && (
          <button
            type="button"
            onClick={async () => {
              await removeTheme(chosen.id);
              choose("dark");
            }}
          >
            {t("theme:remove")}
          </button>
        )}
        {folder && (
          <button
            type="button"
            title={t("theme:reload")}
            aria-label={t("theme:reload")}
            onClick={() => void loadThemes()}
          >
            ↻
          </button>
        )}
      </span>
    </Field>
  );
}
