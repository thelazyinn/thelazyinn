import type { EngineErrorData, StoredMessage } from "@thelazyinn/core";
import { TriangleAlert } from "lucide-react";
import { useQuery } from "../../lib/engine";
import { describeError } from "../../lib/errors";
import { Button } from "../../ui/controls";
import { useActions } from "./actions";

const LINKS = {
  connections: ["#/settings/connections", "Open connections"],
  unlock: ["#/settings/connections", "Unlock your keys"],
  sync: ["#/settings/backup", "Open sync"],
  backup: ["#/settings/backup", "Open backup"],
  addons: ["#/addons", "Open addons"],
} as const;

/** What went wrong with a reply, in plain words, with the button that helps. */
export function ReplyProblem({
  error,
  message,
  isLatest,
}: {
  error: unknown;
  message?: StoredMessage;
  isLatest: boolean;
}) {
  const actions = useActions();
  const { title, help, service, action } = describeError(error);
  const code = (error as EngineErrorData | null)?.code;
  const link = action && action in LINKS ? LINKS[action as keyof typeof LINKS] : undefined;
  const fixes = {
    chooseModel: "Choose a model",
    memory: "Open memory",
    cast: "Choose a replacement",
  } as const;
  const isWithoutModel = action === "chooseModel";
  const connections = useQuery("connections.list", isWithoutModel ? undefined : null, [
    "connections",
  ]);
  const needsConnection =
    isWithoutModel && connections.data?.some((row) => row.can.includes("text")) === false;
  const fix = action && action in fixes && !needsConnection ? action : undefined;
  return (
    <div
      role="alert"
      className="mt-2 rounded-control border border-danger/40 bg-danger/5 p-3 font-sans text-sm touch:p-4"
    >
      <p className="flex items-center gap-2 font-medium">
        <TriangleAlert className="size-4 shrink-0 text-danger" aria-hidden />
        {title}
      </p>
      {help && (
        <p className="mt-1 text-muted">
          {needsConnection
            ? "Connect a service that has one. Your message is kept, and gets its reply right after."
            : help}
        </p>
      )}
      {service && (
        <p className="mt-1 break-words text-xs text-muted">The service said: {service}</p>
      )}
      {isLatest && (
        <div className="mt-2 flex flex-wrap gap-2">
          {code === "STORAGE_FULL" && (
            <Button look="primary" onClick={actions.saveAgain}>
              Save again
            </Button>
          )}
          {action === "continue" && message && (
            <Button look="primary" onClick={() => actions.continueReply(message)}>
              Continue
            </Button>
          )}
          {needsConnection && (
            <Button look="primary" onClick={() => actions.connect(message)}>
              Connect an AI
            </Button>
          )}
          {fix && (
            <Button look="primary" onClick={() => actions.fix(fix, message)}>
              {fixes[fix as keyof typeof fixes]}
            </Button>
          )}
          {link && (
            <a
              href={link[0]}
              className="inline-flex min-h-11 items-center rounded-button bg-primary px-4 text-sm font-medium text-on-primary pointer-fine:min-h-9"
            >
              {link[1]}
            </a>
          )}
          {!needsConnection && action !== "cast" && action !== "backup" && action !== "addons" && (
            <Button onClick={() => (message ? actions.regenerate(message) : actions.fix("retry"))}>
              Try again
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
