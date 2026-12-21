import { useRef, useState } from "react";
import { ArrowDownToLine, ArrowUpFromLine } from "lucide-react";
import { download } from "./download";
import { backupLimit, exportWorkspace, parseWorkspace, restoreWorkspace } from "./workspaceBackup.js";

type Props = {
  note: string;
  recording: boolean;
  onRestored: () => void;
  history: () => unknown[];
};

export default function WorkspaceBackup({note, onRestored, history, recording}: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<{ text: string; summary: string }>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  function error(cause: unknown) {
    setMessage(cause instanceof Error ? cause.message : "Unable to access the workspace.");
  }

  function backup() {
    try {
      const text = exportWorkspace(localStorage, {note, history:history()});
      download(`turboworld-workspace-${new Date().toISOString().slice(0,10)}.json`, text, "application/json");
      setMessage("Workspace backup prepared for download.");
    } catch (cause) { error(cause); }
  }

  async function preview(file?: File) {
    if (!file) return;
    setBusy(true);
    setMessage("");
    setPending(undefined);
    try {
      if (file.size > backupLimit) throw new Error("Choose a workspace file no larger than 10 MB.");
      const text = await file.text();
      const { data, createdAt } = parseWorkspace(text);
      const stats = [
        [data.watchIds, "saved items"], [data.fences, "zones"], [data.cameras, "custom cameras"],
        [data.director, "scenes"], [data.imported, "imported points"], [data.history, "history records"],
        [data.note, "notebook characters"]
      ].map(([values, name]) => {
        const count = values?.length ?? 0;
        return `${count.toLocaleString()} ${count === 1 ? name.slice(0,-1) : name}`;
      });
      setPending({text, summary: [new Date(createdAt).toLocaleString(), ...stats].join(" · ")});
    } catch (cause) { error(cause); }
    finally { setBusy(false); }
  }

  function confirm() {
    if (!pending || recording) return;
    try {
      restoreWorkspace(localStorage, pending.text);
      onRestored();
    } catch (cause) { error(cause); }
  }

  return <section className="tw-ext-settings-card tw-backup" aria-label="Workspace backup">
    <h3>Workspace backup</h3>
    <p>Keep your notebook, saved items, zones, history, Director scenes and settings together. Backups include camera URLs. Keep the file private and restore only trusted files.</p>
    <div className="tw-backup-actions">
      <button className="tw-ext-primary" onClick={backup}><ArrowDownToLine size={16}/>Download backup</button>
      <button className="tw-ext-secondary" disabled={busy} onClick={() => input.current?.click()}>
        <ArrowUpFromLine size={16}/>{busy ? "Checking…" : "Choose backup"}
      </button>
      <small>JSON · 10 MB limit</small>
      <input ref={input} hidden aria-label="Workspace JSON file" type="file" accept=".json,application/json"
        onChange={event => { void preview(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }}/>
    </div>
    {recording && <p role="status">Stop and download the camera recording before restoring a workspace.</p>}
    {pending && <div className="tw-backup-confirm">
      <p>{pending.summary}</p>
      <p>Restoring will replace this browser’s TurboWorld workspace, including unsaved changes, and reload the app. Download your current backup first if needed.</p>
      <div className="tw-backup-actions">
        <button className="tw-ext-primary" onClick={confirm} disabled={recording}>Restore workspace</button>
        <button className="tw-ext-secondary" onClick={() => {setPending(undefined);setMessage("");}}>Cancel</button>
      </div>
    </div>}
    {message && <p role="status">{message}</p>}
  </section>;
}
