import { useState } from "react";
import { useI18n } from "../i18n.tsx";
import { cacheAllMedia, useInstall } from "../pwa.ts";

/** Home screen panel: install the app on a phone or computer, and download the images for offline play. */
export function InstallPanel() {
  const { t } = useI18n();
  const s = t.shell;
  const install = useInstall();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  if (!install.offlineReady) return null;
  const finished = progress && progress.done >= progress.total;
  return (
    <section className="panel install-panel">
      <h3>{s.installTitle}</h3>
      {install.standalone ? (
        <p className="muted small">{s.installDone}</p>
      ) : install.canPrompt ? (
        <button className="btn primary" onClick={() => void install.prompt()}>
          {s.installButton}
        </button>
      ) : (
        <p className="muted small">{install.ios ? s.installIos : s.installOther}</p>
      )}
      <div className="install-row">
        <button
          className="btn"
          disabled={!!progress && !finished}
          onClick={() => void cacheAllMedia((done, total) => setProgress({ done, total })).then((ok) => ok && setProgress({ done: 0, total: 1 }))}
        >
          {s.offlineButton}
        </button>
        {progress && <span className="muted small">{finished ? s.offlineDone : s.offlineProgress(progress.done, progress.total)}</span>}
      </div>
    </section>
  );
}
