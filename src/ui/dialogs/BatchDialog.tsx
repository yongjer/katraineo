// Analyzing many games (src/state/library.ts): a folder of them or the new games of OGS accounts, and how deep to
// analyze, then how far it got.

import { useEffect, useState } from "react";
import { t, tf } from "../../core/i18n";
import type { BatchSettings } from "../../core/library";
import { ogsUsernames } from "../../core/ogs";
import { platform, type OpenedFile } from "../../state/platform";
import {
  cancelBatch,
  clearBatch,
  hasHumanModel,
  loadLibrary,
  openDialog,
  setOgsAccounts,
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
  // the OGS usernames as typed (null: those of the library)
  const [ogsText, setOgsText] = useState<string | null>(null);
  const ogsNames = ogsText ?? library?.ogsAccounts.map((a) => a.username).join(", ") ?? "";
  const [lookingUp, setLookingUp] = useState(false);
  const [ogsError, setOgsError] = useState<string | null>(null);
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
    const listing = batch.stage === "listing";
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
        <p>
          {listing
            ? tf("batch:listing", { name: batch.current ?? "" })
            : tf("batch:progress", { done: batch.done, total: batch.total })}
        </p>
        {listing ? (
          <progress className="batch-progress" />
        ) : (
          <progress className="batch-progress" value={batch.done} max={Math.max(1, batch.total)} />
        )}
        {batch.current && !listing && (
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

  const ogs = settings?.source === "ogs";
  const ready =
    !!settings &&
    !lookingUp &&
    (ogs ? ogsUsernames(ogsNames).length > 0 : platform.isDesktop ? !!settings.folder.trim() : !!picked?.length);
  const start = async () => {
    if (!settings || !ready) return;
    if (!ogs) return void startBatch(settings, platform.isDesktop ? null : picked);
    setOgsError(null);
    setLookingUp(true);
    try {
      const missing = await setOgsAccounts(ogsUsernames(ogsNames));
      if (missing.length) return setOgsError(tf("batch:ogs-missing", { names: missing.join(", ") }));
    } catch (e) {
      return setOgsError(tf("batch:failed", { error: e instanceof Error ? e.message : String(e) }));
    } finally {
      setLookingUp(false);
    }
    setOgsText(null);
    void startBatch(settings);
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
          <button className="primary" disabled={!ready} onClick={() => void start()}>
            {t(lookingUp ? "batch:ogs-looking" : "batch:start")}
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
            void start();
          }}
        >
          <div className="tabs batch-sources" role="radiogroup" aria-label={t("batch:source")}>
            {(["folder", "ogs"] as const).map((source) => (
              <button
                type="button"
                key={source}
                role="radio"
                aria-checked={settings.source === source}
                className={settings.source === source ? "active" : ""}
                onClick={() => edit({ source })}
              >
                {t(source === "folder" ? "batch:source-folder" : "batch:source-ogs")}
              </button>
            ))}
          </div>
          {ogs ? (
            <>
              <Field label={t("batch:ogs-names")} hint={t("batch:ogs-names:hint")}>
                <input
                  value={ogsNames}
                  onChange={(e) => {
                    setOgsText(e.target.value);
                    setOgsError(null);
                  }}
                  spellCheck={false}
                  autoComplete="off"
                />
              </Field>
              <Field label={t("batch:ogs-recent")} hint={t("batch:ogs-recent:hint")}>
                <NumberInput
                  min={1}
                  max={500}
                  step={10}
                  value={settings.ogsRecent}
                  onValue={(v) => edit({ ogsRecent: Math.min(500, Math.max(1, Math.round(v))) })}
                />
              </Field>
              {ogsError && (
                <p className="batch-error" role="alert">
                  {ogsError}
                </p>
              )}
            </>
          ) : platform.isDesktop ? (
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
          {platform.isDesktop && !ogs && (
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
