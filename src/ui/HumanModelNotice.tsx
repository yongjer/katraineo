// A human-like AI is chosen but the local KataGo has no human-like model: say so, with a button that sets one up
// (src/state/humanModel.ts), and the download's progress.

import { t } from "../core/i18n";
import { cancelHumanModelSetup, HUMAN_MODEL, humanModelState, setUpHumanModel } from "../state/humanModel";
import { useStore } from "../state/store";

const mb = (n: number) => `${(n / 1e6).toFixed(0)} MB`;

export function HumanModelNotice() {
  const config = useStore((s) => s.config);
  const setup = useStore((s) => s.humanModelSetup);
  if (humanModelState(config) !== "missing") return null;
  return (
    <div className="human-model-notice warning" role="status">
      <span>{t("human-model:missing")}</span>
      {setup ? (
        <span className="human-model-progress">
          <progress max={setup.total ?? undefined} value={setup.total ? setup.received : undefined} />
          <span>{setup.total ? `${mb(setup.received)} / ${mb(setup.total)}` : "…"}</span>
          <button
            className="text-button small"
            onClick={cancelHumanModelSetup}
            aria-label={t("unsaved:cancel")}
            title={t("unsaved:cancel")}
          >
            ✕
          </button>
        </span>
      ) : (
        <button
          className="text-button small"
          onClick={() => void setUpHumanModel()}
          title={`${HUMAN_MODEL.name} · ${HUMAN_MODEL.sizeMb} MB`}
        >
          {t("human-model:set-up")}
        </button>
      )}
    </div>
  );
}
