import { useSidebarCategories } from "~/hooks/useSidebarCategories";
import { useUiText } from "~/i18n/useUiText";

import { useAtomValue } from "@effect/atom-react";
import {
  scopedProjectKey,
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import {
  deriveLogicalProjectKeyFromSettings,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FolderIcon,
  FolderPlusIcon,
  SearchIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { openCommandPalette } from "../../commandPaletteBus";
import {
  type DraftId,
  composerDraftHasUserContent,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useProjectPin } from "../../hooks/useProjectGroupUpdate";
import { useScratchProject } from "../../hooks/useScratchProject";
import { useClientSettings } from "../../hooks/useSettings";
import { shortcutLabelForCommand } from "../../keybindings";
import { projectGroupsSpanEnvironments } from "../../sidebarProjectGrouping";
import { useProjects, useThreadShells } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { primaryServerKeybindingsAtom } from "../../state/server";
import {
  carryDraftCategory,
  takeCarriedDraftCategory,
  setThreadCategory,
  threadCategoryById,
} from "../../threadCategories";
import type { Project } from "../../types";
import { draftFolderSections, folderDisplayName } from "./draftFolderSections";
import { useSortedProjectGroups } from "../CommandPaletteLookups";
import { ProjectFavicon } from "../ProjectFavicon";
import { isProjectPinShortcut, ProjectPinButton } from "../ProjectPinButton";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { toastManager } from "../ui/toast";

const compactPath = (path: string) => path.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");

/**
 * The draft's "where does this go" chip: the sidebar category (optional, otherwise the
 * title rules decide) and the folder the assistant works in.
 */
export function DraftWorkspaceNotice({
  draftId,
  project,
  workspacePath,
  canChange,
  environmentControl,
}: {
  draftId: DraftId;
  project: Project;
  workspacePath: string;
  canChange: () => boolean;
  environmentControl?: ReactNode;
}) {
  const uiText = useUiText();
  // This menu changes folders on the selected computer. Cross-machine changes
  // must go through the machine picker and its draft/attachment checks.
  const projects = useProjects().filter((entry) => entry.environmentId === project.environmentId);
  const threads = useThreadShells();
  const settings = useClientSettings(selectProjectGroupingSettings);
  const { environments } = useEnvironments();
  const { overrides, categories, groups } = useSidebarCategories();
  const openProjectDraft = useNewThreadHandler();
  const { scratchWorkspaceRootFor, openScratchProject } = useScratchProject();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { canPinProjectGroup, toggleProjectGroupPin } = useProjectPin();
  const session = useComposerDraftStore((store) => store.getDraftSession(draftId));
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"folders" | "categories">("folders");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<"all" | "temporary" | null>(null);
  // Fixed when the list opens, so pinning a row does not move it from under the pointer.
  const [pinnedOnOpen, setPinnedOnOpen] = useState<ReadonlySet<string>>(new Set());

  const scratchRootFor = (environmentId: string) =>
    environments.find((e) => e.environmentId === environmentId)?.serverConfig?.scratchWorkspaceRoot;
  const isScratch = isScratchProject(project, scratchRootFor(project.environmentId));
  const folderName = folderDisplayName(project, isScratch);
  const threadKey = session
    ? scopedThreadKey(scopeThreadRef(session.environmentId, session.threadId))
    : null;
  const manualCategory = threadKey ? overrides[threadKey] : undefined;
  const categoryLabel = manualCategory
    ? threadCategoryById(manualCategory, categories).label
    : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one-shot handoff of a category picked on the empty draft this one replaced
  useEffect(() => {
    if (!threadKey || !session) return;
    const carried = takeCarriedDraftCategory(`${session.environmentId}:${session.projectId}`);
    if (carried && !overrides[threadKey]) setThreadCategory(threadKey, carried);
  }, [threadKey, session, overrides]);

  const environmentLabelById = new Map(
    environments.map((environment) => [environment.environmentId, environment.label] as const),
  );
  const projectGroups = useSortedProjectGroups(environmentLabelById);
  const showMachine = projectGroupsSpanEnvironments(projectGroups);
  const groupByProject = new Map(
    projectGroups.flatMap((group) =>
      group.memberProjectRefs.map((ref) => [scopedProjectKey(ref), group] as const),
    ),
  );
  const projectKey = (candidate: Project) =>
    scopedProjectKey(scopeProjectRef(candidate.environmentId, candidate.id));
  const groupOf = (candidate: Project) => groupByProject.get(projectKey(candidate));

  // The temporary chat keeps a fixed row, so it stays reachable before its project exists.
  const temporaryEnvironmentId =
    scratchWorkspaceRootFor(project.environmentId) === null ? null : project.environmentId;
  const temporaryProject = projects.find(
    (candidate) =>
      candidate.archivedAt == null &&
      isScratchProject(candidate, scratchRootFor(candidate.environmentId)),
  );
  const sections = draftFolderSections({
    projects: projects.filter(
      (candidate) => candidate !== temporaryProject || (!!query && temporaryEnvironmentId !== null),
    ),
    threads,
    query,
    isScratch: (candidate) => isScratchProject(candidate, scratchRootFor(candidate.environmentId)),
    isPinned: (candidate) => pinnedOnOpen.has(projectKey(candidate)),
  });

  const chooseCategory = (categoryId: string | null) => {
    if (!threadKey) return;
    if (!setThreadCategory(threadKey, categoryId))
      toastManager.add({
        type: "error",
        title: uiText("Could not save the category. Check available local storage."),
      });
    setView("folders");
  };

  const currentDraft = () => {
    const store = useComposerDraftStore.getState();
    const current = store.getDraftSession(draftId);
    return canChange() &&
      current &&
      !current.promotedTo &&
      current.projectId === project.id &&
      current.environmentId === project.environmentId
      ? current
      : null;
  };
  const chooseFolder = async (target: Project) => {
    setOpen(false);
    const current = currentDraft();
    if (!current || current.environmentId !== target.environmentId || target.archivedAt != null) {
      return;
    }
    if (current.projectId === target.id) return;
    const store = useComposerDraftStore.getState();
    const ref = scopeProjectRef(target.environmentId, target.id);
    try {
      const key = deriveLogicalProjectKeyFromSettings(target, settings);
      const existing = store.getDraftSessionByLogicalProjectKey(key);
      const hasContent = composerDraftHasUserContent(store.getComposerDraft(draftId));
      if (
        existing &&
        existing.draftId !== draftId &&
        (hasContent || existing.environmentId !== current.environmentId) &&
        composerDraftHasUserContent(store.getComposerDraft(existing.draftId))
      ) {
        toastManager.add({
          type: "error",
          title: uiText("This folder already has a draft. Open it from the project list first."),
        });
        return;
      }
      // An empty draft opens the target project's own draft, so no project loses its draft.
      if (!hasContent) {
        if (manualCategory) {
          carryDraftCategory(`${target.environmentId}:${target.id}`, manualCategory);
        }
        const opened = await openProjectDraft(ref);
        if (opened && !existing && current.environmentSelection === "manual") {
          const next = store.getDraftSession(opened.draftId);
          if (
            next &&
            !next.promotedTo &&
            next.environmentId === current.environmentId &&
            next.projectId === target.id
          ) {
            store.setDraftThreadContext(opened.draftId, {
              environmentSelection: "manual",
              loadBalancedEnvironmentId: null,
            });
          }
        }
        return;
      }
      store.setLogicalProjectDraftThreadId(key, ref, draftId);
    } catch {
      toastManager.add({ type: "error", title: uiText("Could not switch folders. Try again.") });
    }
  };

  const chooseTemporary = async () => {
    if (temporaryEnvironmentId === null || !currentDraft()) return;
    setOpen(false);
    const opened = await openScratchProject(temporaryEnvironmentId);
    // The user may have picked another machine while this request was in flight.
    if (opened && opened.environmentId === temporaryEnvironmentId) await chooseFolder(opened);
  };

  const row = (input: {
    key: string;
    selected: boolean;
    icon: ReactNode;
    title: string;
    detail: string;
    onChoose: () => void;
    pinGroup?: ReturnType<typeof groupOf>;
  }) => {
    const { pinGroup } = input;
    return (
      <div
        key={input.key}
        className="group/project-row flex min-w-0 items-center rounded-lg pr-1 hover:bg-accent"
      >
        <button
          type="button"
          role="option"
          aria-selected={input.selected}
          data-draft-folder-row
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left"
          onClick={input.onChoose}
          onKeyDown={(event) => {
            if (!pinGroup || !isProjectPinShortcut(event, keybindings)) return;
            event.preventDefault();
            event.stopPropagation();
            toggleProjectGroupPin(pinGroup);
          }}
        >
          <span className="flex size-4 shrink-0 items-center justify-center text-primary">
            {input.selected ? <CheckIcon className="size-3.5" /> : null}
          </span>
          <span className="flex size-[22px] shrink-0 items-center justify-center rounded-md bg-muted">
            {input.icon}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm text-foreground">{input.title}</span>
            <span className="block truncate text-2xs text-muted-foreground">{input.detail}</span>
          </span>
        </button>
        {pinGroup ? (
          <ProjectPinButton
            name={pinGroup.displayName}
            pinned={pinGroup.pinned}
            shortcutLabel={shortcutLabelForCommand(keybindings, "thread.pin")}
            onToggle={() => toggleProjectGroupPin(pinGroup)}
          />
        ) : null}
      </div>
    );
  };

  const folderIcon = <FolderIcon className="size-3.5 text-muted-foreground" strokeWidth={1.6} />;

  const folderRow = (candidate: Project) => {
    const scratch = isScratchProject(candidate, scratchRootFor(candidate.environmentId));
    const group = scratch ? undefined : groupOf(candidate);
    const icon = candidate.projectIcon;
    const hasImage =
      candidate.faviconPath || (icon && icon.kind !== "emoji" && icon.kind !== "monogram");
    const machine = showMachine ? environmentLabelById.get(candidate.environmentId) : undefined;
    return row({
      key: projectKey(candidate),
      selected: candidate.id === project.id && candidate.environmentId === project.environmentId,
      icon: hasImage ? <ProjectFavicon project={candidate} className="size-3.5" /> : folderIcon,
      title: folderDisplayName(candidate, scratch),
      detail: [
        machine,
        scratch
          ? uiText("Temporary thread · Each task has its own folder")
          : compactPath(candidate.workspaceRoot),
      ]
        .filter(Boolean)
        .join(" · "),
      onChoose: () => void chooseFolder(candidate),
      ...(group && canPinProjectGroup(group) ? { pinGroup: group } : {}),
    });
  };

  const temporaryRow = () =>
    temporaryEnvironmentId === null
      ? null
      : temporaryProject
        ? folderRow(temporaryProject)
        : row({
            key: "temporary",
            selected: false,
            icon: folderIcon,
            title: uiText("Temporary conversation"),
            detail: uiText("Temporary thread · Each task has its own folder"),
            onChoose: () => void chooseTemporary(),
          });

  const disclosure = (key: "all" | "temporary", label: string, rows: readonly Project[]) =>
    rows.length ? (
      <div>
        <button
          type="button"
          aria-expanded={expanded === key}
          className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-accent"
          onClick={() => setExpanded((value) => (value === key ? null : key))}
        >
          <span className="size-4 shrink-0" />
          <span className="flex-1">
            {uiText("{label} ({count})", { label, count: rows.length })}
          </span>
          <ChevronRightIcon
            className={`size-3.5 transition-transform ${expanded === key ? "rotate-90" : ""}`}
          />
        </button>
        {expanded === key ? (
          <div className="max-h-56 overflow-y-auto">{rows.map(folderRow)}</div>
        ) : null}
      </div>
    ) : null;

  return (
    <div
      data-draft-workspace-notice
      className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground"
    >
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next && !canChange()) return;
          setOpen(next);
          if (next) {
            setPinnedOnOpen(
              new Set(projects.filter((entry) => groupOf(entry)?.pinned).map(projectKey)),
            );
          } else {
            setView("folders");
            setQuery("");
            setExpanded(null);
          }
        }}
      >
        <PopoverTrigger
          render={
            <button
              type="button"
              aria-label={uiText("Location: {folder}", {
                folder: [categoryLabel, folderName, compactPath(workspacePath)]
                  .filter(Boolean)
                  .join(" · "),
              })}
              className="inline-flex h-7 min-w-0 items-center gap-1.5 rounded-lg px-2 text-xs text-foreground hover:bg-muted data-[popup-open]:bg-muted"
            />
          }
        >
          <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.6} />
          <span className="max-w-56 truncate">
            {categoryLabel ? (
              <span className="text-muted-foreground">{categoryLabel} · </span>
            ) : null}
            {folderName}
          </span>
          <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" />
        </PopoverTrigger>
        <PopoverPopup side="top" align="start" padding="none" className="w-[22rem]">
          {view === "categories" ? (
            <div className="p-2" data-draft-category-view>
              <div className="mb-1 flex items-center gap-1">
                <button
                  type="button"
                  aria-label={uiText("Back")}
                  className="flex size-7 items-center justify-center rounded-md hover:bg-accent"
                  onClick={() => setView("folders")}
                >
                  <ChevronLeftIcon className="size-4" />
                </button>
                <span className="text-sm font-medium">{uiText("Category for this task")}</span>
              </div>
              <div className="max-h-[min(50vh,420px)] space-y-2.5 overflow-y-auto px-1 pb-1">
                <button
                  type="button"
                  aria-pressed={!manualCategory}
                  className="w-full rounded-lg px-2 py-1.5 text-left text-sm hover:bg-accent aria-pressed:bg-accent"
                  onClick={() => chooseCategory(null)}
                >
                  {uiText("Automatic filing")}
                  <span className="block text-2xs text-muted-foreground">
                    {uiText("File this thread automatically by title")}
                  </span>
                </button>
                {groups.map((group) => (
                  <section key={group} aria-label={group}>
                    {group ? (
                      <h3 className="mb-1 px-1 text-2xs text-muted-foreground">{group}</h3>
                    ) : null}
                    <div className="flex flex-wrap gap-1.5 px-1">
                      {categories
                        .filter((category) => (category.group ?? "") === group)
                        .map((category) => (
                          <button
                            key={category.id}
                            type="button"
                            aria-pressed={manualCategory === category.id}
                            className="rounded-md border px-2 py-0.5 text-xs hover:bg-accent aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                            onClick={() => chooseCategory(category.id)}
                          >
                            {category.label}
                          </button>
                        ))}
                    </div>
                  </section>
                ))}
              </div>
            </div>
          ) : (
            <div className="p-1.5" data-draft-folder-view>
              <button
                type="button"
                className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left hover:bg-accent"
                onClick={() => setView("categories")}
                disabled={!threadKey}
              >
                <span className="size-4 shrink-0" />
                <span className="flex-1 text-sm">{uiText("Categories")}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {categoryLabel ?? uiText("Automatic filing")}
                </span>
                <ChevronRightIcon className="size-3.5 text-muted-foreground" />
              </button>
              <div className="mx-2 my-1 h-px bg-border" />
              <label className="mx-1 mb-1 flex items-center gap-2 rounded-lg bg-muted px-2 py-1.5 text-muted-foreground">
                <SearchIcon className="size-3.5" />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={uiText("Search folders")}
                  aria-label={uiText("Search folders")}
                  className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
                />
              </label>
              <div
                role="listbox"
                aria-label={uiText("Working folder")}
                className="max-h-[min(50vh,420px)] overflow-y-auto"
              >
                {query ? (
                  sections.matches.length ? (
                    sections.matches.map(folderRow)
                  ) : (
                    <p className="px-3 py-3 text-xs text-muted-foreground">
                      {uiText("No matching folders")}
                    </p>
                  )
                ) : (
                  <>
                    {temporaryRow()}
                    {sections.pinned.length ? (
                      <>
                        <p className="px-3 pt-1.5 pb-0.5 text-2xs text-muted-foreground">
                          {uiText("Pinned")}
                        </p>
                        {sections.pinned.map(folderRow)}
                      </>
                    ) : null}
                    {sections.recent.length ? (
                      <p className="px-3 pt-1.5 pb-0.5 text-2xs text-muted-foreground">
                        {uiText("Recently used")}
                      </p>
                    ) : null}
                    {sections.recent.map(folderRow)}
                    {disclosure("all", uiText("All folders"), sections.all)}
                    {disclosure("temporary", uiText("Older temporary folders"), sections.temporary)}
                  </>
                )}
              </div>
              <div className="mx-2 my-1 h-px bg-border" />
              <button
                type="button"
                className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-accent"
                onClick={() => {
                  setOpen(false);
                  openCommandPalette({ open: "add-project" });
                }}
              >
                <span className="size-4 shrink-0" />
                <FolderPlusIcon className="size-3.5" />
                {uiText("Add project")}
              </button>
            </div>
          )}
        </PopoverPopup>
      </Popover>
      {environmentControl}
    </div>
  );
}
