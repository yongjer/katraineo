// Analyzing a folder of games (src/state/library.ts): the folder and how deep to analyze, then how far it got.

import { useEffect, useState } from "react";
import { t, tf } from "../../core/i18n";
import type { BatchSettings } from "../../core/library";
import { platform, type OpenedFile } from "../../state/platform";
import {
  cancelBatch,
  clearBatch,
  hasHumanModel,
  loadLibrary,
  openDialog,
  startBatch,
  useStore,
} from "../../state/store";
import { Field, Modal, NumberInput } from "./common";

export function BatchDialog() {
  const batch = useStore((s) => s.batch);
  const library = useStore((s) => s.library);
  // the settings of the last run, with the changes made here
  const [changes, setChanges] = useState<Partial<BatchSettings>>({});
  const settings: BatchSettings | null = library ? { ...library.batch, ...changes } : null;
  const [picked, setPicked] = useState<OpenedFile[] | null>(null);
  useEffect(() => {
    void loadLibrary();
  }, []);
  const close = () => openDialog(null);
  const edit = (change: Partial<BatchSettings>) => setChanges((c) => ({ ...c, ...change }));
  const browse = async (key: "folder" | "outputFolder") => {
    const path = await platform.pickFolder(t(key === "folder" ? "batch:folder" : "batch:output"));
    if (path) edit({ [key]: path });
  };
  const choose = async () => setPicked((await platform.pickGameFiles()) ?? picked);

  if (batch?.running) {
    const [done, total] = batch.positions;
    return (
      <Modal
        title={t("batch:title")}
        onClose={close}
        footer={
          <div className="modal-actions">
            <button className="text-button" onClick={cancelBatch}>
              {t("batch:cancel")}
            </button>
            <button className="primary" onClick={close}>
              {t("batch:background")}
            </button>
          </div>
        }
      >
        <p>{tf("batch:progress", { done: batch.done, total: batch.total })}</p>
        <progress className="batch-progress" value={batch.done} max={Math.max(1, batch.total)} />
        {batch.current && (
          <p className="dialog-note">
            {tf(batch.stage === "ranks" ? "batch:current-ranks" : "batch:current", {
              name: batch.current,
              done,
              total: total || "…",
            })}
          </p>
        )}
        <BatchCounts />
      </Modal>
    );
  }

  const ready = !!settings && (platform.isDesktop ? !!settings.folder.trim() : !!picked?.length);
  const start = () => {
    if (!settings || !ready) return;
    void startBatch(settings, platform.isDesktop ? null : picked);
  };
  return (
    <Modal
      title={t("batch:title")}
      onClose={close}
      footer={
        <div className="modal-actions">
          {library?.games.length ? (
            <button className="text-button" onClick={() => openDialog("progress")}>
              {t("progress:title")}
            </button>
          ) : null}
          <button className="primary" disabled={!ready} onClick={start}>
            {t("batch:start")}
          </button>
        </div>
      }
    >
      {batch && (
        <div className="batch-summary">
          <BatchCounts />
          <button className="icon-button small" aria-label={t("a11y:close")} onClick={clearBatch}>
            ✕
          </button>
        </div>
      )}
      {settings && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            start();
          }}
        >
          {platform.isDesktop ? (
            <>
              <Field label={t("batch:folder")} hint={t("batch:folder:hint")}>
                <span className="input-with-browse">
                  <input
                    value={settings.folder}
                    onChange={(e) => edit({ folder: e.target.value })}
                    spellCheck={false}
                  />
                  <button type="button" className="text-button small" onClick={() => void browse("folder")}>
                    {t("settings:browse")}
                  </button>
                </span>
              </Field>
              <Field label={t("batch:recursive")}>
                <input
                  type="checkbox"
                  checked={settings.recursive}
                  onChange={(e) => edit({ recursive: e.target.checked })}
                />
              </Field>
            </>
          ) : (
            <Field label={t("batch:folder")} hint={t("batch:folder:hint")}>
              <span className="input-with-browse">
                <button type="button" className="text-button small" onClick={() => void choose()}>
                  {t("batch:choose")}
                </button>
                {picked && <span>{tf("batch:chosen", { count: picked.length })}</span>}
              </span>
            </Field>
          )}
          <Field label={t("batch:visits")} hint={t("batch:visits:hint")}>
            <NumberInput
              min={1}
              step={50}
              value={settings.visits}
              onValue={(v) => edit({ visits: Math.max(1, Math.round(v)) })}
            />
          </Field>
          <Field label={t("batch:skip")}>
            <input
              type="checkbox"
              checked={settings.skipAnalyzed}
              onChange={(e) => edit({ skipAnalyzed: e.target.checked })}
            />
          </Field>
          <Field label={t("batch:deck")} hint={t(library?.myNames.length ? "batch:deck:hint" : "batch:deck:names")}>
            <input
              type="checkbox"
              checked={settings.addToDeck}
              onChange={(e) => edit({ addToDeck: e.target.checked })}
            />
          </Field>
          <Field label={t("batch:ranks")} hint={t(hasHumanModel() ? "batch:ranks:hint" : "batch:ranks:no-model")}>
            <input
              type="checkbox"
              checked={settings.estimateRank && hasHumanModel()}
              disabled={!hasHumanModel()}
              onChange={(e) => edit({ estimateRank: e.target.checked })}
            />
          </Field>
          {platform.isDesktop && (
            <Field label={t("batch:output")} hint={t("batch:output:hint")}>
              <span className="input-with-browse">
                <input
                  value={settings.outputFolder}
                  placeholder={t("batch:output:none")}
                  onChange={(e) => edit({ outputFolder: e.target.value })}
                  spellCheck={false}
                />
                <button type="button" className="text-button small" onClick={() => void browse("outputFolder")}>
                  {t("settings:browse")}
                </button>
              </span>
            </Field>
          )}
          <button type="submit" hidden />
        </form>
      )}
    </Modal>
  );
}

/** How many records were analyzed, left out and failed, and what went wrong. */
function BatchCounts() {
  const batch = useStore((s) => s.batch);
  if (!batch) return null;
  return (
    <div className="batch-counts">
      <p>{tf("batch:counts", { analyzed: batch.analyzed, skipped: batch.skipped, failed: batch.failed.length })}</p>
      {batch.failed.length > 0 && (
        <ul className="batch-failed">
          {batch.failed.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
