// New game, "set up position", and editing the game info of the game on screen.

import { useState } from "react";
import { t } from "../../core/i18n";
import { canEditGameInfo, editGameInfo, gameInfoOf, type GameInfo } from "../../state/gameInfo";
import { openDialog, requestNewGame, requestSetupPosition, updateConfig, useStore } from "../../state/store";
import { Field, Modal } from "./common";

type Mode = "newgame" | "setupposition" | "editgame";

const RULES = ["japanese", "chinese", "korean", "aga", "tromp-taylor", "new zealand", "stone_scoring"];

export function NewGameDialog() {
  const cfg = useStore((s) => s.config.game);
  const game = useStore((s) => s.game);
  const editable = canEditGameInfo(game);
  const [mode, setMode] = useState<Mode>("newgame");
  const [info, setInfo] = useState<GameInfo | null>(() => (editable ? gameInfoOf(game) : null));
  const [infoKomi, setInfoKomi] = useState(info ? String(info.komi) : "");
  const [setupMove, setSetupMove] = useState(String(cfg.setup_move));
  const [setupScore, setSetupScore] = useState(String(cfg.setup_advantage));
  const [setupRandom, setSetupRandom] = useState(cfg.setup_random);
  const [size, setSize] = useState(String(cfg.size));
  const [komi, setKomi] = useState(String(cfg.komi));
  const [handicap, setHandicap] = useState(String(cfg.handicap));
  const [rules, setRules] = useState(cfg.rules);
  const [clearCache, setClearCache] = useState(cfg.clear_cache);
  const close = () => openDialog(null);
  const valid =
    /^\d{1,2}(:\d{1,2})?$/.test(size.trim()) &&
    size.split(":").every((v) => +v >= 2 && +v <= 52) &&
    !Number.isNaN(parseFloat(komi));
  const setupValid = mode !== "setupposition" || (parseInt(setupMove, 10) > 0 && !Number.isNaN(parseFloat(setupScore)));
  const infoValid = !Number.isNaN(parseFloat(infoKomi));
  const modes: Mode[] = editable ? ["newgame", "setupposition", "editgame"] : ["newgame", "setupposition"];
  const settings = () => ({ size: size.trim(), komi: parseFloat(komi), handicap: parseInt(handicap, 10), rules });
  return (
    <Modal title={t("New Game title")} onClose={close}>
      <div className="tabs" role="tablist">
        {modes.map((m) => (
          <button
            key={m}
            role="tab"
            aria-selected={mode === m}
            className={mode === m ? "active" : ""}
            onClick={() => setMode(m)}
          >
            {t(m)}
          </button>
        ))}
      </div>
      {mode === "editgame" && info ? (
        <GameInfoFields info={info} onChange={setInfo} komi={infoKomi} onKomi={setInfoKomi} />
      ) : (
        <>
          <Field label={t("board size")} hint={t("non square board hint")}>
            <input value={size} onChange={(e) => setSize(e.target.value)} list="board-sizes" />
            <datalist id="board-sizes">
              {["9", "13", "19"].map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </Field>
          <Field label={t("handicap")}>
            <select value={handicap} onChange={(e) => setHandicap(e.target.value)}>
              {Array.from({ length: 10 }, (_, i) => i)
                .filter((i) => i !== 1)
                .map((i) => (
                  <option key={i} value={i}>
                    {i}
                  </option>
                ))}
            </select>
          </Field>
          <Field label={t("komi")}>
            <input type="number" step={0.5} value={komi} onChange={(e) => setKomi(e.target.value)} />
          </Field>
          <Field label={t("ruleset")}>
            <select value={rules} onChange={(e) => setRules(e.target.value)}>
              {RULES.map((r) => (
                <option key={r} value={r}>
                  {t(r)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("clear cache")} hint={t("avoids replaying").replace(/\s+/g, " ")}>
            <input type="checkbox" checked={clearCache} onChange={(e) => setClearCache(e.target.checked)} />
          </Field>
        </>
      )}
      {mode === "setupposition" && (
        <>
          <p className="muted">{t("setup position explanation")}</p>
          <Field label={t("setup position move number")}>
            <input type="number" min={1} value={setupMove} onChange={(e) => setSetupMove(e.target.value)} />
          </Field>
          <Field label={t("setup:random")} hint={t("setup:random-hint")}>
            <input type="checkbox" checked={setupRandom} onChange={(e) => setSetupRandom(e.target.checked)} />
          </Field>
          <Field label={t(setupRandom ? "setup:random-range" : "setup position black score")}>
            <input
              type="number"
              step={0.5}
              min={setupRandom ? 0 : undefined}
              value={setupScore}
              onChange={(e) => setSetupScore(e.target.value)}
            />
          </Field>
        </>
      )}
      <div className="modal-actions">
        <button
          className="primary"
          disabled={mode === "editgame" ? !infoValid : !valid || !setupValid}
          onClick={() => {
            close();
            if (mode === "editgame") {
              if (info) void editGameInfo({ ...info, komi: parseFloat(infoKomi) });
              return;
            }
            if (clearCache !== cfg.clear_cache) updateConfig((c) => void (c.game.clear_cache = clearCache));
            if (mode === "newgame") requestNewGame(settings());
            else {
              const score = parseFloat(setupScore);
              requestSetupPosition(
                settings(),
                parseInt(setupMove, 10),
                setupRandom ? Math.abs(score) : score,
                setupRandom,
              );
            }
          }}
        >
          {t(mode)}
        </button>
      </div>
    </Modal>
  );
}

/** The game info of the game on screen: the players and their ranks, the komi, the rules and the game's name. */
function GameInfoFields({
  info,
  onChange,
  komi,
  onKomi,
}: {
  info: GameInfo;
  onChange: (info: GameInfo) => void;
  komi: string;
  onKomi: (komi: string) => void;
}) {
  const text = (key: keyof GameInfo) => ({
    value: String(info[key]),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChange({ ...info, [key]: e.target.value }),
  });
  // rules from a record that the menu does not name (KataGo's JSON rules) stay a choice
  const rules = RULES.includes(info.rules) ? RULES : [...RULES, info.rules];
  return (
    <>
      {(["black", "white"] as const).map((player) => (
        <Field key={player} label={t(`gameinfo:${player}`)}>
          <span className="pair player-info">
            <input {...text(player)} placeholder={t("gameinfo:name")} aria-label={t("gameinfo:name")} />
            <input
              {...text(player === "black" ? "blackRank" : "whiteRank")}
              placeholder={t("gameinfo:rank")}
              aria-label={t("gameinfo:rank")}
            />
          </span>
        </Field>
      ))}
      <Field label={t("komi")} hint={t("gameinfo:hint")}>
        <input type="number" step={0.5} value={komi} onChange={(e) => onKomi(e.target.value)} />
      </Field>
      <Field label={t("ruleset")}>
        <select value={info.rules} onChange={(e) => onChange({ ...info, rules: e.target.value })}>
          {rules.map((r) => (
            <option key={r} value={r}>
              {RULES.includes(r) ? t(r) : r}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("gameinfo:title")}>
        <input {...text("name")} />
      </Field>
    </>
  );
}
