import type { ConnectionWithKey } from "@thelazyinn/core";
import { Check, KeyRound, Plus, RefreshCw, Trash2, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { describeError, type ErrorText } from "../../lib/errors";
import { go } from "../../lib/nav";
import { useSettings } from "../../lib/settings";
import { isSyncOn } from "../../lib/sync";
import { Button } from "../../ui/controls";
import { EmptyState, ErrorState, Loading, Section } from "../../ui/layout";
import { Sheet, useFeedback } from "../../ui/overlays";
import { abilityWords } from "./abilities";
import { ConnectionForm } from "./ConnectionForm";
import { KeysCard } from "./KeysCard";

type Test = { when: number; result: { models: number } | ErrorText };
/** Lasts until the page closes: the engine doesn't keep test results. */
const tests = new Map<string, Test>();

export function ConnectionsSection() {
  const {
    data: connections,
    error,
    reload,
  } = useQuery("connections.list", undefined, ["connections"]);
  const [editing, setEditing] = useState<ConnectionWithKey | "new">();
  const { confirm, toast } = useFeedback();

  const connected = async (models: number) => {
    const isNew = editing === "new";
    setEditing(undefined);
    const offers = `The service offers ${models} ${models === 1 ? "model" : "models"}.`;
    if (!isNew) return toast(`Saved. ${offers}`);
    const yes = await confirm({
      title: "Connected",
      text: `${offers} Do you want to choose the one that writes your stories now?`,
      yes: "Choose a model",
      no: "Not now",
    });
    if (yes) go("settings", "models");
  };

  if (error) return <ErrorState error={error} onRetry={() => void reload()} />;
  if (!connections) return <Loading />;

  const addButton = (
    <Button look="primary" size="sm" data-tour="connect" onClick={() => setEditing("new")}>
      <Plus aria-hidden />
      Add a connection
    </Button>
  );

  return (
    <>
      <KeysCard />
      <Section title="AI services" help="Your story is sent only to the provider you choose.">
        {connections.length === 0 ? (
          <EmptyState
            icon={<KeyRound />}
            title="No connection yet"
            text="Add an AI service with your API key or local server to bring characters to life."
            action={addButton}
          />
        ) : (
          <>
            {connections.map((connection) => (
              <ConnectionRow
                key={connection.id}
                connection={connection}
                onEdit={() => setEditing(connection)}
              />
            ))}
            <div className="pt-1">{addButton}</div>
          </>
        )}
      </Section>
      <Sheet
        isOpen={editing !== undefined}
        onClose={() => setEditing(undefined)}
        title={editing === "new" ? "Add a connection" : "Edit connection"}
      >
        {editing && (
          <ConnectionForm
            existing={editing === "new" ? undefined : editing}
            onDone={(_, models) => void connected(models)}
            onCancel={() => setEditing(undefined)}
          />
        )}
      </Sheet>
    </>
  );
}

function ConnectionRow({
  connection,
  onEdit,
}: {
  connection: ConnectionWithKey;
  onEdit: () => void;
}) {
  const { attempt, confirm } = useFeedback();
  const settings = useSettings();
  const { data: models } = useQuery("models.list", { connectionId: connection.id }, ["models"]);
  const { data: isKeySync } = useQuery("sync.secrets", undefined, ["settings"]);
  const [test, setTest] = useState(tests.get(connection.id));
  const [isBusy, setIsBusy] = useState(false);

  const runTest = async () => {
    setIsBusy(true);
    let next: Test;
    try {
      next = { when: Date.now(), result: await ask("connections.test", { id: connection.id }) };
    } catch (error) {
      next = { when: Date.now(), result: describeError(error) };
    }
    tests.set(connection.id, next);
    setTest(next);
    setIsBusy(false);
  };

  const remove = async () => {
    let stories = 0;
    const counted = await attempt(async () => {
      stories = await ask("library.usedBy", { kind: "connections", id: connection.id });
    });
    if (!counted) return;
    const at = (ref: { connectionId: string } | null | undefined) =>
      ref?.connectionId === connection.id;
    const roles = [
      at(settings?.mainModel) && "your main model",
      at(settings?.helperModel) && "your helper model",
      at(settings?.decisionModel) && "your decision model",
      at(settings?.picturePainter) && "what paints your pictures",
      at(settings?.speechModel) && "your voice",
      at(settings?.scriptModel) && "what writes your performed readings",
      at(settings?.dictationModel) && "what writes down your dictation",
      [
        settings?.talkModel,
        settings?.talkSpeechModel,
        settings?.talkDictationModel,
        settings?.talkPainter,
      ].some(at) && "voice mode",
    ].filter(Boolean);
    const uses = [
      stories > 0 && `${stories} ${stories === 1 ? "story uses" : "stories use"} it`,
      roles.length > 0 && `it is ${roles.join(" and ")}`,
    ].filter(Boolean);
    const said = uses.join(", and ");
    const yes = await confirm({
      title: `Delete ${connection.name}?`,
      text: `${
        said
          ? `${said.charAt(0).toUpperCase()}${said.slice(1)}. Those will need another model. `
          : ""
      }The saved key is deleted from this device. Your stories stay.`,
      yes: "Delete connection",
      isShared: true,
      isDanger: true,
    });
    if (yes) {
      tests.delete(connection.id);
      await attempt(() => ask("connections.delete", { id: connection.id }));
    }
  };

  return (
    <div className="flex flex-col gap-2 border-b border-hairline pb-4 last:border-0 last:pb-0">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1 touch:pl-1.5">
          <p className="truncate text-sm font-medium text-text">{connection.name}</p>
          <p className="truncate text-xs text-muted">{connection.baseUrl}</p>
        </div>
        <Button look="quiet" size="xs" onClick={onEdit} aria-label={`Edit ${connection.name}`}>
          Edit
        </Button>
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted touch:px-1.5">
        <li>
          {!connection.usesKey ? "No key needed" : connection.hasKey ? "Key saved" : "Key missing"}
          {connection.usesKey && !connection.hasKey && isSyncOn() && (
            <span className="block">
              {isKeySync
                ? "Key sync is on. The key comes from your other device when it next syncs, or enter it here."
                : "Key sync is off. Turn it on in Settings, Sync to bring keys from your other device."}
            </span>
          )}
        </li>
        <li>{abilityWords(connection.can)}</li>
        <li className="tabular-nums">{models ? `${models.length} models` : "Models unknown"}</li>
      </ul>
      {test && (
        <p
          role="status"
          className={`flex items-start gap-1.5 text-label ${"models" in test.result ? "text-primary" : "text-danger"}`}
        >
          {"models" in test.result ? (
            <Check className="mt-0.5 size-4 shrink-0" aria-hidden />
          ) : (
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          )}
          <span className="min-w-0">
            {"models" in test.result ? (
              `Worked at ${new Date(test.when).toLocaleTimeString()}. ${test.result.models} models found.`
            ) : (
              <>
                {test.result.title}. {test.result.help}
                {test.result.service && (
                  <span className="block break-words text-muted">
                    The service said: {test.result.service}
                  </span>
                )}
              </>
            )}
          </span>
        </p>
      )}
      <div className="flex flex-wrap gap-2 pt-0.5">
        <Button size="sm" isBusy={isBusy} onClick={() => void runTest()}>
          <RefreshCw aria-hidden />
          Test & refresh models
        </Button>
        <Button size="sm" look="danger" onClick={() => void remove()}>
          <Trash2 aria-hidden />
          Delete
        </Button>
      </div>
    </div>
  );
}
