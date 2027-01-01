import { uiText } from "~/i18n";
import { useScratchProject } from "../../hooks/useScratchProject";
import { PocketProjectForm } from "./PocketProjectForm";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  deriveLogicalProjectKeyFromSettings,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";
import { BotIcon, CheckIcon, ChevronDownIcon, FolderIcon, SearchIcon } from "lucide-react";
import { useId, useState } from "react";
import { type DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { getClientSettings } from "../../hooks/useSettings";
import { seedDraftModelSelection } from "../../lib/seedDraftModelSelection";
import { type ProviderInstanceEntry, providerInstanceEntriesFor } from "../../providerInstances";
import {
  readEnvironment,
  readEnvironmentProviders,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import type { Project } from "../../types";
import {
  pocketCreateDraft,
  canOpenPocketProject,
  useKeepPocketDraft,
  usePocketProjects,
} from "./PocketStart";

export function pocketAgents(entries: readonly ProviderInstanceEntry[]) {
  return entries.flatMap((entry) => {
    if (
      !entry.enabled ||
      !entry.installed ||
      !entry.isAvailable ||
      !entry.snapshot.enabled ||
      entry.snapshot.auth.status === "unauthenticated" ||
      (entry.status !== "ready" && entry.status !== "warning")
    )
      return [];
    const models = entry.models.filter(
      (model) =>
        !model.subProvider ||
        !entry.snapshot.subProviders?.some(
          (s) => s.name === model.subProvider && s.unavailableReason !== undefined,
        ),
    );
    return models.length
      ? [{ instanceId: entry.instanceId, label: entry.displayName, models }]
      : [];
  });
}

export function canUsePocketAgent(project: Project, instance: ProviderInstanceId, model?: string) {
  const id = project.environmentId;
  const config = readEnvironment(id)?.serverConfig;
  if (!config || !canOpenPocketProject(project)) return false;
  const entries = providerInstanceEntriesFor(
    resolveProvidersForCwd(readEnvironmentProviders(id) ?? [], project.workspaceRoot),
    config.settings,
    project.id,
  );
  return pocketAgents(entries).some(
    (agent) =>
      agent.instanceId === instance && (!model || agent.models.some((m) => m.slug === model)),
  );
}

type Agent = ReturnType<typeof pocketAgents>[number];
interface PocketControlsProps {
  draftId: DraftId;
  environmentId: EnvironmentId;
  project: Project | null;
  agents: readonly Agent[];
  selected: ProviderInstanceId | null;
  disabled: boolean;
  canChange: () => boolean;
  onAgent: (id: ProviderInstanceId, model: string) => void;
}

const toggle =
  "flex w-full min-w-0 items-center gap-2 rounded-xl border border-border bg-background px-3 py-2 text-left hover:bg-muted aria-expanded:bg-accent disabled:opacity-60";
const row =
  "flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-muted aria-pressed:bg-accent";

export function PocketDraftControls({
  draftId,
  environmentId,
  project,
  agents,
  selected,
  disabled,
  canChange,
  onAgent,
}: PocketControlsProps) {
  const primary = usePrimaryEnvironmentId();
  const { projects, issue: reason, ready: available, scratch } = usePocketProjects(environmentId);
  const issue = available ? "" : reason;
  const { openScratchProject } = useScratchProject();
  const [making, setMaking] = useState(pocketCreateDraft === draftId);
  const [waiting, setWaiting] = useState(false);
  const keep = useKeepPocketDraft();
  const [open, setOpen] = useState<"project" | "agent" | null>(
    pocketCreateDraft === draftId ? "project" : null,
  );
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const menuId = useId();
  const blocked =
    primary !== environmentId ? uiText("The computer changed. Reopen the conversation.") : issue;
  const current =
    scratch && scratch.id === project?.id
      ? scratch
      : projects.find((item) => item.id === project?.id);
  const agent = agents.find((item) => item.instanceId === selected);
  const warning =
    blocked ||
    error ||
    (!current
      ? uiText("The original project is unavailable. Choose another project.")
      : !agents.length
        ? uiText(
            "No model is available for this project. Switch projects or computers, or choose an operation target on a computer with a model.",
          )
        : !agent
          ? uiText("Select an available agent on this computer.")
          : "");
  const show = (next: typeof open) => {
    setMaking(false);
    setOpen(next === open ? null : next);
    setSearch("");
    setError("");
  };
  const ready = () => {
    const session = useComposerDraftStore.getState().getDraftSession(draftId);
    return (
      !disabled &&
      !blocked &&
      session &&
      !session.promotedTo &&
      session.environmentId === environmentId &&
      (!project || session.projectId === project.id) &&
      canChange()
    );
  };
  const changeProject = (next: Project) => {
    if (!ready() || !canOpenPocketProject(next)) {
      setError(uiText("The project changed or a message is being sent. Choose again."));
      return;
    }
    if (next.id !== project?.id) {
      const store = useComposerDraftStore.getState();
      const ref = scopeProjectRef(environmentId, next.id);
      const key = deriveLogicalProjectKeyFromSettings(
        next,
        selectProjectGroupingSettings(getClientSettings()),
      );
      const previous = store.getDraftSessionByLogicalProjectKey(key);
      // Move the current draft in place, including unsent input and its operation target.
      store.setLogicalProjectDraftThreadId(key, ref, draftId, {
        environmentSelection: "manual",
        loadBalancedEnvironmentId: null,
        envMode: "local",
        startFromOrigin: false,
        preservePreviousDraft: !!previous && keep(previous.draftId),
      });
      seedDraftModelSelection(draftId, ref);
    }
    show(null);
  };
  const changeAgent = (next: Agent) => {
    const model = (next.models.find((m) => m.isDefault) ?? next.models[0])?.slug;
    if (!ready() || !current || !model || !canUsePocketAgent(current, next.instanceId, model)) {
      setError(uiText("The agent changed or a message is being sent. Choose again."));
      return;
    }
    if (next.instanceId !== selected) onAgent(next.instanceId, model);
    show(null);
  };
  const query = search.trim().toLocaleLowerCase();
  const options =
    open === "project"
      ? projects
          .filter((p) => p.title.toLocaleLowerCase().includes(query))
          .map((item) => ({
            id: item.id,
            label: item.title,
            selected: item.id === current?.id,
            detail: projects.some((p) => p.id !== item.id && p.title === item.title)
              ? item.workspaceRoot.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~")
              : "",
            onClick: () => changeProject(item),
          }))
      : open === "agent"
        ? agents
            .filter((a) => a.label.toLocaleLowerCase().includes(query))
            .map((item) => ({
              id: item.instanceId,
              label: item.label,
              selected: item.instanceId === selected,
              detail: agents.some((a) => a.instanceId !== item.instanceId && a.label === item.label)
                ? item.instanceId
                : "",
              onClick: () => changeAgent(item),
            }))
        : [];

  return (
    <div
      data-pocket-controls=""
      className="w-full min-w-0 space-y-2 text-foreground"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.preventDefault();
          show(null);
        }
      }}
    >
      {available && !making && (
        <div
          role="group"
          aria-label={uiText("Conversation location")}
          className="flex rounded-xl bg-muted p-1"
        >
          <button
            type="button"
            disabled={disabled || waiting}
            aria-pressed={!!current && scratch?.id === current.id}
            className="min-h-10 flex-1 rounded-lg text-sm aria-pressed:bg-background aria-pressed:font-semibold"
            onClick={async () => {
              if (!ready()) return;
              setWaiting(true);
              try {
                const dest = scratch ?? (await openScratchProject(environmentId));
                if (dest) changeProject(dest);
                else setError(uiText("This computer cannot start a temporary conversation."));
              } catch {
                setError(uiText("This computer cannot start a temporary conversation."));
              }
              setWaiting(false);
            }}
          >
            {uiText("Temporary conversation")}
          </button>
          <button
            type="button"
            disabled={disabled || waiting}
            aria-pressed={!!current && current.id !== scratch?.id}
            className="min-h-10 flex-1 rounded-lg text-sm aria-pressed:bg-background aria-pressed:font-semibold"
            onClick={() => show("project")}
          >
            {uiText("Project conversation")}
          </button>
        </div>
      )}
      <div className="grid w-full min-w-0 grid-cols-2 gap-2">
        {(["project", "agent"] as const).map((kind) => {
          const isProject = kind === "project";
          const Icon = isProject ? FolderIcon : BotIcon;
          const label = isProject ? uiText("Project") : uiText("Agent");
          const value = isProject
            ? current && scratch?.id === current.id
              ? uiText("Temporary conversation")
              : (current?.title ?? uiText("Choose project"))
            : (agent?.label ??
              (agents.length ? uiText("Choose agent") : uiText("No available model")));
          return (
            <button
              key={kind}
              type="button"
              className={toggle}
              disabled={disabled || !!blocked || (!isProject && (!current || !agents.length))}
              aria-expanded={open === kind}
              aria-controls={open === kind ? menuId : undefined}
              onClick={() => show(kind)}
            >
              <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block text-xs text-muted-foreground">{label}</span>
                <span className="block truncate text-sm font-medium">{value}</span>
              </span>
              <ChevronDownIcon aria-hidden className="size-4 shrink-0" />
            </button>
          );
        })}
      </div>
      {open && !blocked && !disabled && (
        <div id={menuId} className="min-w-0 rounded-xl border border-border bg-background p-1.5">
          {open === "project" && (
            <div className="space-y-1">
              {making ? (
                <PocketProjectForm
                  id={environmentId}
                  valid={() => !!ready()}
                  done={changeProject}
                  cancel={() => setMaking(false)}
                />
              ) : (
                <div className="flex gap-1">
                  <button
                    type="button"
                    className={row}
                    disabled={waiting}
                    onClick={() => setMaking(true)}
                  >
                    {uiText("Create or import")}
                  </button>
                </div>
              )}
            </div>
          )}
          {!making && (open === "project" || agents.length > 5) && (
            <label className="flex min-h-10 items-center gap-2 rounded-lg bg-muted px-3">
              <SearchIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <input
                aria-label={
                  open === "project" ? uiText("Search projects") : uiText("Search agents")
                }
                placeholder={
                  open === "project" ? uiText("Search projects") : uiText("Search agents")
                }
                type="search"
                className="w-full min-w-0 bg-transparent py-2 text-base"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
          )}
          <div className="max-h-[min(30dvh,14rem)] overflow-y-auto overscroll-contain">
            {!making &&
              options.map((option) => (
                <button
                  type="button"
                  key={option.id}
                  className={row}
                  aria-pressed={option.selected}
                  onClick={option.onClick}
                >
                  <span className="min-w-0 flex-1 break-words">
                    {option.label}
                    {option.detail && (
                      <span className="block truncate text-xs text-muted-foreground">
                        {option.detail}
                      </span>
                    )}
                  </span>
                  {option.selected && <CheckIcon aria-hidden className="size-4 shrink-0" />}
                </button>
              ))}
            {!making && !options.length && (
              <p role="status" className="px-2 py-3 text-sm text-muted-foreground">
                {uiText("No matches")}
              </p>
            )}
          </div>
        </div>
      )}
      {warning && (
        <p role="status" className="px-1 text-sm leading-5 text-muted-foreground">
          {warning}
        </p>
      )}
    </div>
  );
}
