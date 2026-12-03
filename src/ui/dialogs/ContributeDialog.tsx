// Contributing to KataGo's distributed training (src/state/contribute.ts): the katagotraining.org account, how many
// games at once, and showing and saving them; while KataGo contributes, how it goes.

import { useEffect, useState } from "react";
import { t } from "../../core/i18n";
import { canContributeWith } from "../../core/katagoBuilds";
import { CONTRIBUTE_SIGNUP_URL } from "../../core/links";
import type { ContributeSettings } from "../../state/config";
import { platform } from "../../state/platform";
import {
  forgetPassword,
  openDialog,
  passwordSaved,
  startContributing,
  updateConfig,
  useStore,
  watchGames,
} from "../../state/store";
import { ContributeActions, contributeSummary, MoveSpeedSelect } from "../ContributeBar";
import { Field, Modal, NumberInput } from "./common";

export function ContributeDialog() {
  const status = useStore((s) => s.contribute);
  const saved = useStore((s) => s.config.contribute);
  const canContribute = useStore((s) => canContributeWith(s.config.engine.katago));
  const [settings, setSettings] = useState<ContributeSettings>(() => structuredClone(saved));
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  // whether the keychain has a password for a username
  const [keychain, setKeychain] = useState<{ username: string; saved: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const username = settings.username.trim();
  /** whether the keychain has a password for the username: null while finding out */
  const inKeychain = keychain?.username === username ? keychain.saved : null;
  const checkKeychain = (name: string) => passwordSaved(name).then((saved) => setKeychain({ username: name, saved }));
  useEffect(() => {
    let current = true;
    const timer = setTimeout(
      () => void passwordSaved(username).then((saved) => current && setKeychain({ username, saved })),
      300,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [username]);
  const close = () => openDialog(null);
  const edit = (change: Partial<ContributeSettings>) => setSettings((s) => ({ ...s, ...change }));
  const browse = async () => {
    const path = await platform.pickFolder(t("contribute:savepath"));
    if (path) edit({ savepath: path });
  };

  if (status) {
    return (
      <Modal
        title={t("contribute settings title")}
        onClose={close}
        footer={
          <div className="modal-actions">
            <ContributeActions />
            <button
              className="primary"
              disabled={!status.shown}
              onClick={() => {
                close();
                watchGames();
              }}
            >
              {t("contribute:watch")}
            </button>
          </div>
        }
      >
        <p className="contribute-status" role="status">
          {contributeSummary(status)}
        </p>
        {status.message && <p className="dialog-note">{status.message}</p>}
        <Field label={t("contribute:movespeed")} hint={t("contribute:movespeed:hint")}>
          <MoveSpeedSelect />
        </Field>
      </Modal>
    );
  }

  const start = async () => {
    if (!username) return setError(t("contribute:no-username"));
    if (!password && !inKeychain) return setError(t("contribute:no-password"));
    setError(null);
    setStarting(true);
    updateConfig((c) => void (c.contribute = { ...settings, username }));
    const started = await startContributing(password || null, remember);
    setStarting(false);
    if (started) close();
    else setError(useStore.getState().status?.message ?? null);
  };
  const folderMissing = settings.savesgf && !settings.savepath.trim();
  return (
    <Modal
      title={t("contribute settings title")}
      onClose={close}
      footer={
        <div className="modal-actions">
          <button className="text-button" onClick={close}>
            {t("unsaved:cancel")}
          </button>
          <button
            className="primary"
            disabled={starting || folderMissing || !canContribute}
            onClick={() => void start()}
          >
            {t("contribute:start")}
          </button>
        </div>
      }
    >
      <p className="dialog-note contribute-note">{t("contribute:intro")}</p>
      {!canContribute && (
        <p className="batch-error" role="alert">
          {t("contribute:onnx")}
        </p>
      )}
      <h3>{t("contribute:login")}</h3>
      <Field label={t("contribute:username")}>
        <span className="input-with-browse">
          <input
            value={settings.username}
            onChange={(e) => edit({ username: e.target.value })}
            spellCheck={false}
            autoComplete="username"
          />
          <button
            type="button"
            className="text-button small"
            onClick={() => void platform.openUrl(CONTRIBUTE_SIGNUP_URL)}
          >
            {t("contribute:register")}
          </button>
        </span>
      </Field>
      <Field
        label={t("contribute:password")}
        hint={t(inKeychain ? "contribute:password:saved" : "contribute:password:hint")}
      >
        <span className="input-with-browse">
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
          {inKeychain && (
            <button
              type="button"
              className="text-button small"
              onClick={() => void forgetPassword(username).then(() => checkKeychain(username))}
            >
              {t("contribute:forget")}
            </button>
          )}
        </span>
      </Field>
      <Field label={t("contribute:remember")}>
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
      </Field>
      <h3>{t("contribute:games")}</h3>
      <Field label={t("contribute:maxgames")} hint={t("contribute:maxgames:hint")}>
        <NumberInput
          min={1}
          max={256}
          value={settings.maxgames}
          onValue={(v) => edit({ maxgames: Math.min(256, Math.max(1, Math.round(v))) })}
        />
      </Field>
      <Field label={t("contribute:ownership")} hint={t("contribute:ownership:hint")}>
        <input type="checkbox" checked={settings.ownership} onChange={(e) => edit({ ownership: e.target.checked })} />
      </Field>
      <Field label={t("contribute:savesgf")} hint={t("contribute:savepath:hint")}>
        <input type="checkbox" checked={settings.savesgf} onChange={(e) => edit({ savesgf: e.target.checked })} />
      </Field>
      {settings.savesgf && (
        <Field label={t("contribute:savepath")}>
          <span className="input-with-browse">
            <input value={settings.savepath} onChange={(e) => edit({ savepath: e.target.value })} spellCheck={false} />
            <button type="button" className="text-button small" onClick={() => void browse()}>
              {t("settings:browse")}
            </button>
          </span>
        </Field>
      )}
      <p className="dialog-note contribute-note">{t("contribute:engine-note")}</p>
      {error && (
        <p className="batch-error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}
