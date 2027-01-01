import { AuthOrchestrationOperateScope, resolveEnvironmentMachineKind } from "@t3tools/contracts";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { availableScratchWorkspaceRoot } from "@t3tools/client-runtime/operations/projects";
import {
  ArrowLeftIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FolderIcon,
  MessageSquarePlusIcon,
  ScaleIcon,
} from "lucide-react";
import { useState } from "react";
import { useUiText } from "~/i18n/useUiText";
import { useProjects } from "../../state/entities";
import { useEnvironments, useEnvironmentProviders } from "../../state/environments";
import { readEnvironmentScope } from "../../state/session";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import type { EnvironmentOption } from "../BranchToolbar.logic";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

interface DraftMachinePickerProps {
  current: EnvironmentId;
  matching: readonly EnvironmentOption[];
  automaticLabel?: string | undefined;
  onAuto?: (() => void) | undefined;
  onChoose: (id: EnvironmentId, folder?: { projectId: ProjectId | null }) => void;
  busy: boolean;
}

// A folder on another computer must be chosen explicitly. Never infer a shared
// checkout from two equal names and never copy files to change a draft's target.
export function DraftMachinePicker({
  current,
  matching,
  automaticLabel,
  onAuto,
  onChoose,
  busy,
}: DraftMachinePickerProps) {
  const text = useUiText();
  const { environments } = useEnvironments();
  const providers = useEnvironmentProviders();
  const projects = useProjects();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<EnvironmentId | null>(null);
  const [search, setSearch] = useState("");
  const close = () => {
    setOpen(false);
    setTarget(null);
    setSearch("");
  };
  const options = environments.map((env) => {
    const id = env.environmentId;
    const connected = env.connection.phase === "connected" && env.serverConfig !== null;
    const allowed = connected && readEnvironmentScope(id, AuthOrchestrationOperateScope);
    const matchingFolder = matching.find((m) => m.environmentId === id);
    const label = environments.some(
      (other) => other.environmentId !== id && other.label === env.label,
    )
      ? env.label + " · " + id.slice(0, 8)
      : env.label;
    const available = providers
      .get(id)
      ?.some(
        (p) =>
          p.enabled &&
          p.installed &&
          p.status !== "error" &&
          p.auth.status !== "unauthenticated" &&
          p.availability !== "unavailable",
      );
    const note = !connected
      ? text("This computer is offline")
      : !allowed
        ? text("No permission to run tasks")
        : available === false
          ? text("No available model detected")
          : matchingFolder
            ? text("Current project available")
            : text("Pick a working folder");
    return {
      id,
      label,
      allowed,
      matchingFolder,
      note,
      connected,
      available,
      kind: resolveEnvironmentMachineKind(env.serverConfig),
      scratch: availableScratchWorkspaceRoot(env.connection.phase, env.serverConfig),
    };
  });
  const selected = options.find((m) => m.id === current);
  const focus = options.find((m) => m.id === target);
  const folders = focus
    ? projects.filter(
        (p) =>
          p.environmentId === focus.id &&
          p.archivedAt == null &&
          !isScratchProject(p, focus.scratch) &&
          (p.title + " " + p.workspaceRoot).toLowerCase().includes(search.trim().toLowerCase()),
      )
    : [];
  const chooseFolder = (projectId: ProjectId | null) => {
    if (!focus?.allowed || busy) return;
    onChoose(focus.id, { projectId });
    close();
  };
  const title = text("Run on {machine}", {
    machine: automaticLabel ?? selected?.label ?? text("Local machine"),
  });
  const row =
    "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-accent focus-visible:bg-accent disabled:pointer-events-none disabled:opacity-60";
  return (
    <Popover
      open={open}
      onOpenChange={(v) => {
        if (v) setOpen(true);
        else close();
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={title}
            data-composer-shortcut="composer.host"
            data-composer-context-control
            disabled={busy}
            className="inline-flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-lg px-2 text-xs text-foreground hover:bg-muted data-[popup-open]:bg-muted"
          />
        }
      >
        {automaticLabel ? (
          <ScaleIcon className="size-3.5 shrink-0" />
        ) : (
          <EnvironmentMachineIcon kind={selected?.kind ?? "server"} className="size-3.5 shrink-0" />
        )}
        <span className="max-w-60 truncate">{title}</span>
        <ChevronDownIcon className="size-3 shrink-0" />
      </PopoverTrigger>
      <PopoverPopup
        side="top"
        align="end"
        padding="none"
        className="w-[min(22rem,calc(100vw-24px))]"
      >
        <div className="p-2">
          {focus ? (
            <>
              <div className="flex items-center gap-2 px-1 pb-1">
                <button
                  type="button"
                  aria-label={text("Back")}
                  className="rounded-md p-1 hover:bg-accent"
                  onClick={() => {
                    setTarget(null);
                    setSearch("");
                  }}
                >
                  <ArrowLeftIcon className="size-4" />
                </button>
                <span className="truncate text-sm font-medium">{focus.label}</span>
              </div>
              <p className="px-2.5 pb-1 text-xs text-muted-foreground">
                {text("No project files will be copied. Only the unsent text follows you.")}
              </p>
              {focus.scratch !== null && (
                <button
                  className={row}
                  type="button"
                  disabled={!focus.allowed}
                  onClick={() => chooseFolder(null)}
                >
                  <MessageSquarePlusIcon className="size-4 shrink-0" />
                  {text("Open a temporary conversation here")}
                </button>
              )}
              <div className="mx-2 my-1 h-px bg-border" />
              <p className="px-2.5 py-1 text-xs font-medium text-muted-foreground">
                {text("Use a folder on this computer")}
              </p>
              <input
                className="mb-1 w-full rounded-md bg-muted px-2.5 py-1.5 text-sm"
                placeholder={text("Search folders")}
                aria-label={text("Search folders")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <div className="max-h-[min(34vh,280px)] overflow-y-auto">
                {folders.map((p) => (
                  <button
                    type="button"
                    key={p.id}
                    onClick={() => chooseFolder(p.id)}
                    disabled={!focus.allowed}
                    className={row}
                  >
                    <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0">
                      <span className="block truncate">{p.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {p.workspaceRoot.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~")}
                      </span>
                    </span>
                  </button>
                ))}
                {!folders.length && (
                  <p className="p-2 text-xs text-muted-foreground">
                    {search ? text("No matching folders") : text("No working folders available")}
                  </p>
                )}
              </div>
            </>
          ) : (
            <>
              <p className="px-2.5 pt-1 pb-2 text-xs font-medium text-muted-foreground">
                {text("Choose a computer")}
              </p>
              <div className="max-h-[min(50vh,360px)] overflow-y-auto">
                {onAuto && (
                  <button
                    type="button"
                    className={row}
                    onClick={() => {
                      onAuto();
                      close();
                    }}
                  >
                    <ScaleIcon className="size-4" />
                    {automaticLabel ?? text("Auto balance")}
                  </button>
                )}
                {options.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={row}
                    disabled={!m.allowed || busy}
                    onClick={() => {
                      if (m.matchingFolder) {
                        onChoose(m.id);
                        close();
                      } else setTarget(m.id);
                    }}
                  >
                    <EnvironmentMachineIcon kind={m.kind} className="size-4 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate">{m.label}</span>
                        <span
                          className={
                            m.connected
                              ? "size-1.5 shrink-0 rounded-full bg-success"
                              : "size-1.5 shrink-0 rounded-full bg-muted-foreground"
                          }
                        />
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">{m.note}</span>
                    </span>
                    {m.id === current && !automaticLabel ? (
                      <CheckIcon className="size-4 shrink-0 text-primary" />
                    ) : m.allowed && !m.matchingFolder ? (
                      <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
                    ) : null}
                  </button>
                ))}
              </div>
              <div className="mx-2 my-1 h-px bg-border" />
              <p className="px-2.5 py-1 text-xs text-muted-foreground">
                {text("Choose a machine before sending.")}
              </p>
            </>
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
