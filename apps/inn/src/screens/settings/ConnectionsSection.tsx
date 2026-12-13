import type { ConnectionWithKey } from "@thelazyinn/core";
import { Check, KeyRound, Plus, RefreshCw, Trash2, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { describeError, type ErrorText } from "../../lib/errors";
import { useSettings } from "../../lib/settings";
import { Button } from "../../ui/controls";
import { EmptyState, ErrorState, Loading, Section } from "../../ui/layout";
import { Sheet, useFeedback } from "../../ui/overlays";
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

  if (error) return <ErrorState error={error} onRetry={() => void reload()} />;
  if (!connections) return <Loading />;
  return (
    <>
      <KeysCard />
      <Section
        title="Connections"
        help="A connection is an AI service you have an account with. The inn sends your story only to the one you choose."
      >
        {connections.length === 0 && (
          <EmptyState
            icon={<KeyRound />}
            title="No connection yet"
            text="Add a service to let the characters talk back."
          />
        )}
        {connections.map((connection) => (
          <ConnectionRow
            key={connection.id}
            connection={connection}
            onEdit={() => setEditing(connection)}
          />
        ))}
        <Button look="primary" className="self-start" onClick={() => setEditing("new")}>
          <Plus className="size-4" aria-hidden />
          Add a connection
        </Button>
      </Section>
      <Sheet
        isOpen={editing !== undefined}
        onClose={() => setEditing(undefined)}
        title={editing === "new" ? "Add a connection" : "Edit connection"}
      >
        {editing && (
          <ConnectionForm
            existing={editing === "new" ? undefined : editing}
            onDone={() => undefined}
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
    const roles = [
      settings?.mainModel?.connectionId === connection.id && "your main model",
      settings?.helperModel?.connectionId === connection.id && "your helper model",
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
      isDanger: true,
    });
    if (yes) {
      tests.delete(connection.id);
      await attempt(() => ask("connections.delete", { id: connection.id }));
    }
  };

  return (
    <div className="flex flex-col gap-2 border-b border-line pb-4 last:border-0 last:pb-0">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{connection.name}</p>
          <p className="truncate text-sm text-muted">{connection.baseUrl}</p>
        </div>
        <Button look="quiet" onClick={onEdit} aria-label={`Edit ${connection.name}`}>
          Edit
        </Button>
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
        <li>
          {!connection.usesKey ? "No key needed" : connection.hasKey ? "Key saved" : "Key missing"}
        </li>
        <li>{models ? `${models.length} models` : "Models unknown"}</li>
      </ul>
      {test && (
        <p
          role="status"
          className={`flex items-start gap-1.5 text-sm ${"models" in test.result ? "text-primary" : "text-danger"}`}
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
      <div className="flex flex-wrap gap-2">
        <Button isBusy={isBusy} onClick={() => void runTest()}>
          <RefreshCw className="size-4" aria-hidden />
          Test and refresh models
        </Button>
        <Button look="danger" onClick={() => void remove()}>
          <Trash2 className="size-4" aria-hidden />
          Delete
        </Button>
      </div>
    </div>
  );
}
