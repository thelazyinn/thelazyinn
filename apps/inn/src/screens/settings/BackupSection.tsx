import type { StartResult } from "@thelazyinn/core";
import { Download, History, Upload } from "lucide-react";
import { useState } from "react";
import { ask, platform, useQuery } from "../../lib/engine";
import { saveSettings, useSettings } from "../../lib/settings";
import { Button } from "../../ui/controls";
import { ErrorState, Loading, Section } from "../../ui/layout";
import { Sheet, useFeedback } from "../../ui/overlays";
import { describeCounts, formatBytes } from "./backupText";
import { daysSince, REMIND_BACKUP_AFTER_DAYS } from "./usage";

type Inspected = Awaited<ReturnType<typeof inspect>>;
const inspect = (file: Blob) => ask("backup.inspect", { file });

const REASONS: Record<string, string> = {
  setup: "First setup",
  migration: "Before an update",
  restore: "Before a restore",
  sync: "Before syncing",
};

const dateText = (time: number) =>
  new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function BackupSection({ onReplaced }: { onReplaced: (result: StartResult) => void }) {
  return (
    <>
      <MakeBackup />
      <RestoreBackup onReplaced={onReplaced} />
      <SafetyCopies onReplaced={onReplaced} />
    </>
  );
}

function MakeBackup() {
  const settings = useSettings();
  const { attempt, toast } = useFeedback();
  const [isBusy, setIsBusy] = useState(false);
  if (!settings) return <Loading />;
  const days = daysSince(settings.lastBackupAt, Date.now());
  const isDue = days === null || days >= REMIND_BACKUP_AFTER_DAYS;

  const make = async () => {
    setIsBusy(true);
    await attempt(async () => {
      const file = await ask("backup.create");
      const saved = await platform.saveFile(file);
      if (saved === "cancelled") return;
      await saveSettings({ lastBackupAt: Date.now() });
      toast(saved === "saved" ? "Backup saved" : "Backup made. Look in your downloads.");
    });
    setIsBusy(false);
  };

  return (
    <Section
      title="Back up"
      help="One file with your stories, characters, themes and settings. Keys are never included, so you enter them again after restoring."
    >
      <p className="text-sm">
        {settings.lastBackupAt === null
          ? "You haven't made a backup yet."
          : `Last backup: ${dateText(settings.lastBackupAt)}.`}
      </p>
      {isDue && (
        <p role="status" className="text-sm text-muted">
          {days === null
            ? "A backup protects your stories if this device is lost or cleared."
            : `It has been ${days} days since your last backup. A fresh one takes a moment.`}
        </p>
      )}
      <Button look="primary" className="self-start" isBusy={isBusy} onClick={() => void make()}>
        <Download className="size-4" aria-hidden />
        Make a backup
      </Button>
    </Section>
  );
}

function RestoreBackup({ onReplaced }: { onReplaced: (result: StartResult) => void }) {
  const { attempt } = useFeedback();
  const [found, setFound] = useState<Inspected>();
  const [isBusy, setIsBusy] = useState(false);

  const pick = () =>
    attempt(async () => {
      const [file] = await platform.pickFiles({ accept: [".zip"] });
      if (file) setFound(await inspect(file.content));
    });

  const restore = async () => {
    if (!found) return;
    setIsBusy(true);
    const done = await attempt(async () => {
      const result = await ask("backup.restore", { id: found.id });
      setFound(undefined);
      onReplaced(result);
    });
    if (!done) setIsBusy(false);
  };

  return (
    <Section
      title="Restore"
      variant="plain"
      help="Choose a backup file. You see what is inside before anything changes."
    >
      <Button className="self-start" onClick={() => void pick()}>
        <Upload className="size-4" aria-hidden />
        Choose a backup file
      </Button>
      <Sheet
        isOpen={found !== undefined}
        onClose={() => !isBusy && setFound(undefined)}
        title="Restore this backup?"
        footer={
          <>
            <Button look="quiet" disabled={isBusy} onClick={() => setFound(undefined)}>
              Cancel
            </Button>
            <Button look="danger" isBusy={isBusy} onClick={() => void restore()}>
              Replace everything
            </Button>
          </>
        }
      >
        {found && (
          <div className="flex flex-col gap-4 text-sm">
            <div>
              <h3 className="text-label font-medium">In the backup</h3>
              <p className="text-muted">Made {dateText(found.createdAt)}.</p>
              <p>{describeCounts(found.counts).join(", ") || "Nothing"}</p>
            </div>
            <div>
              <h3 className="text-sm font-medium text-danger">
                On this device now: will be replaced
              </h3>
              <p>{describeCounts(found.replaces).join(", ") || "Nothing"}</p>
            </div>
            <p className="text-muted">
              A safety copy of what you have now is kept, so you can come back to it. Saved keys are
              not part of a backup, so enter them again afterwards.
            </p>
          </div>
        )}
      </Sheet>
    </Section>
  );
}

function SafetyCopies({ onReplaced }: { onReplaced: (result: StartResult) => void }) {
  const { data: copies, error, reload } = useQuery("safetyCopies.list", undefined);
  const { attempt, confirm, toast } = useFeedback();
  if (error) return <ErrorState error={error} onRetry={() => void reload()} />;
  if (!copies) return <Loading />;

  const restore = async (id: string, createdAt: number) => {
    const yes = await confirm({
      title: "Go back to this copy?",
      text: `Everything now is replaced by how the inn was on ${dateText(createdAt)}.`,
      yes: "Go back",
      isDanger: true,
    });
    if (yes) await attempt(async () => onReplaced(await ask("safetyCopies.restore", { id })));
  };
  const remove = async (id: string) => {
    const yes = await confirm({
      title: "Delete this safety copy?",
      text: "It can't be brought back.",
      yes: "Delete safety copy",
      isDanger: true,
    });
    if (yes && (await attempt(() => ask("safetyCopies.delete", { id })))) {
      toast("Safety copy deleted");
      await reload();
    }
  };

  return (
    <Section
      title="Safety copies"
      help="The inn keeps a copy before it restores a backup, updates how stories are saved, or first syncs with another device."
      variant={copies.length === 0 ? "plain" : "card"}
    >
      {copies.length === 0 ? (
        <p className="text-label leading-normal text-muted">There are none right now.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {copies.map((copy) => (
            <li key={copy.id} className="flex flex-wrap items-center gap-2">
              <History className="size-4 shrink-0 text-muted" aria-hidden />
              <span className="min-w-0 flex-1 text-sm">
                {dateText(copy.createdAt)}
                <span className="block text-muted">
                  {REASONS[copy.reason] ?? copy.reason}, {formatBytes(copy.bytes)}
                </span>
              </span>
              <Button onClick={() => void restore(copy.id, copy.createdAt)}>Go back to it</Button>
              <Button look="danger" onClick={() => void remove(copy.id)}>
                Delete
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
