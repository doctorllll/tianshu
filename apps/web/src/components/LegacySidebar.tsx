import { inboxLabel } from "~/i18n/inboxLabel";
import { ThreadCategorySuggestions } from "./sidebar/ThreadCategorySuggestions";
import { useAutoThreadCategories } from "./sidebar/useAutoThreadCategories";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useSidebarCategories } from "~/hooks/useSidebarCategories";
import type { SidebarCategorySettings } from "@t3tools/contracts/settings";
import { useUiText } from "~/i18n/useUiText";
import { TaskBoardDot } from "./TaskBoardPanel";
import { uiText } from "~/i18n";
import { SidebarTaskProgress } from "./sidebar/SidebarTaskProgress";
import { useStableCallback } from "../hooks/useStableCallback";
import { pendingSidebarRouteReveal, completeSidebarRouteReveal } from "./sidebar/routeReveal";
import { useSupportsMultiplePullRequests } from "~/hooks/useSupportsMultiplePullRequests";
import { resolveThreadCurrentPullRequestLink } from "@t3tools/client-runtime/thread-pull-requests";
import { Spinner } from "~/components/ui/spinner";
import {
  ArchiveIcon,
  GitForkIcon,
  ArrowUpDownIcon,
  ChevronRightIcon,
  ChevronsDownUpIcon,
  FolderPlusIcon,
  Globe2Icon,
  SearchIcon,
  SquarePenIcon,
  TriangleAlertIcon,
} from "lucide-react";
import {
  ChangeRequestStatusIcon,
  prStatusIndicator,
  PrStatusTooltipContent,
  ThreadTerminalStatusButton,
  ThreadStatusLabel,
  ThreadWorktreeIndicator,
  useLinkedThreadPullRequest,
} from "./ThreadStatusIndicators";
import { SidebarArchiveMenuItem, SidebarProjectTools } from "./sidebar/SidebarProjectTools";
import { StickyProjectsTrigger } from "./sidebar/StickyProjectsPanel";
import { useStickyProjectsStore } from "./sidebar/stickyProjectsStore";
import { isProjectSticky } from "./sidebar/stickyProjects.logic";
import { SIDEBAR_CAP_CLASS } from "./sidebar/sectionRows";
import { EnvironmentMachineIcon } from "./EnvironmentMachineIcon";
import { ProjectFavicon } from "./ProjectFavicon";
import { ProviderInstanceIcon } from "./chat/ProviderInstanceIcon";
import { useAtomValue } from "@effect/atom-react";
import { observeSidebarList } from "../lib/sidebarListMotion";
import {
  sortCategorySections,
  useStableCategoryOrder,
  type CategorySection,
} from "../sidebarCategoryActivity";
import React, {
  createContext,
  useEffect,
  memo,
  useContext,
  useRef,
  useInsertionEffect,
  useState,
} from "react";
import { cn } from "~/lib/utils";
import { useShallow } from "zustand/react/shallow";
import {
  DndContext,
  type DragCancelEvent,
  type CollisionDetection,
  PointerSensor,
  type DragStartEvent,
  closestCorners,
  pointerWithin,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { restrictToFirstScrollableAncestor, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { CSS } from "@dnd-kit/utilities";
import {
  AuthOrchestrationOperateScope,
  AuthPreviewOperateScope,
  type ContextMenuItem,
  type EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  type ScopedThreadRef,
  type ResolvedKeybindingsConfig,
  type SidebarProjectGroupingMode,
  resolveEnvironmentMachineKind,
  ThreadId,
} from "@t3tools/contracts";
import {
  parseScopedThreadKey,
  scopedProjectKey,
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { safeErrorLogAttributes } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { threadRuntimeCanArchive } from "@t3tools/client-runtime/state/models";
import { Link, useNavigate, useParams, useRouter } from "@tanstack/react-router";
import {
  MAX_SIDEBAR_THREAD_PREVIEW_COUNT,
  MIN_SIDEBAR_THREAD_PREVIEW_COUNT,
  type SidebarProjectSortOrder,
  type SidebarThreadPreviewCount,
  type SidebarThreadSortOrder,
} from "@t3tools/contracts/settings";
import { isDesktopLocalConnectionTarget, isWslConnectionTarget } from "../connection/desktopLocal";
import { useDesktopLocalBootstraps } from "../connection/useDesktopLocalBootstraps";
import { isElectron } from "../env";
import { useTerminalFocus } from "../hooks/useTerminalFocus";
import { useOpenPrLink } from "../lib/openPullRequestLink";
import { releaseProjectDraftUploads } from "../lib/composerDraftUploads";
import { isTerminalFocused } from "../lib/terminalFocus";
import { isMacPlatform } from "../lib/utils";
import { useSidebarPendingFileDropStore } from "../sidebarPendingFileDropStore";
import { makeWorkspaceFileDropHandlers } from "./chat/workspaceFileDrop";
import {
  readThreadShell,
  readProjects,
  useProjects,
  useQuietThreadShells,
  useThreadShell,
  waitForProjectRemoval,
} from "../state/entities";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import { useThreadRunningTerminalIds } from "../state/terminalSessions";
import { useThreadDiscoveredPorts } from "../portDiscoveryState";
import { isCompositionKey } from "../lib/keyboardComposition";
import { openDiscoveredPort } from "./preview/openDiscoveredPort";
import { useAtomCommand } from "../state/use-atom-command";
import {
  ORCHESTRATION_OPERATE_DENIED_MESSAGE,
  useOrchestrationCommand,
} from "../state/use-orchestration-command";
import { previewEnvironment } from "../state/preview";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import {
  legacyProjectCwdPreferenceKey,
  resolveProjectExpanded,
  useUiStateStore,
} from "../uiStateStore";
import {
  resolveShortcutCommand,
  shortcutLabelForCommand,
  shouldShowThreadJumpHintsForModifiers,
  threadJumpCommandForIndex,
  threadJumpIndexFromCommand,
  threadTraversalDirectionFromCommand,
} from "../keybindings";
import { isModelPickerOpen } from "../modelPickerVisibility";
import { useShortcutModifierState } from "../shortcutModifierState";
import { ensureLocalApi, readLocalApi } from "../localApi";
import { useComposerDraftStore } from "../composerDraftStore";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { useDesktopUpdateState } from "../state/desktopUpdate";
import { useThreadActions } from "../hooks/useThreadActions";
import { projectEnvironment } from "../state/projects";
import { threadEnvironment, useEnvironmentThread } from "../state/threads";
import { readUnloadedThreadCount } from "../state/olderSettledShelf";
import { useEnvironment, useEnvironments, usePrimaryEnvironmentId } from "../state/environments";
import { useSidebarRoomSnapshots } from "../state/collabRooms";
import { ProjectRoomRows, ProjectRoomGroups } from "./rooms/ProjectRoomRows";
import "./sidebar/projectRows.css";
import {
  sidebarRoomIndex,
  roomsByProject,
  latestRoomActivity,
  type SidebarRoom,
} from "./rooms/sidebarRoomIndex";
import { useDynamicWorkflowThreadKeys } from "../state/dynamicWorkflows";
import { useSwarmThreadKeys } from "../state/swarms";
import { CollabRoomsSidebarSection } from "./rooms/CollabRoomsSidebarSection";
import { NativeSidebarRow } from "../herdr/NativeChatList";
import { useNativeChatRows } from "../herdr/nativeChatSurfaceStore";
import { mergeChronologicalRows, type NativeChatRow } from "../herdr/nativeSidebar.logic";
import type { HerdrTerminal } from "@t3tools/contracts";
import {
  buildThreadRouteParams,
  resolveActiveThreadRouteRef,
  resolveThreadRouteTarget,
} from "../threadRoutes";
import { stackedThreadToast, toastManager } from "./ui/toast";
import { Kbd } from "./ui/kbd";
import {
  getArm64IntelBuildWarningDescription,
  isDesktopUpdateButtonDisabled,
  resolveDesktopUpdateButtonAction,
  shouldShowArm64IntelBuildWarning,
} from "./desktopUpdate.logic";
import { updateAndRestartLocal } from "./sidebar/SidebarUpdatePill";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "./ui/alert";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/dialog";
import { Input } from "./ui/input";
import { Menu, MenuGroup, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "./ui/menu";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "./ui/number-field";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/select";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./ui/tooltip";
import {
  SidebarContent,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "./ui/sidebar";
import {
  getThreadKeysToDeselectAfterDelete,
  useThreadSelectionStore,
} from "../threadSelectionStore";
import { isCommandPaletteOpen, openCommandPalette } from "../commandPaletteBus";
import {
  archiveSelectedThreadEntries,
  buildMultiSelectThreadContextMenuItems,
  deleteSelectedThreadEntries,
  getSidebarThreadIdsToPrewarm,
  resolveAdjacentThreadId,
  isContextMenuPointerDown,
  isSidebarNestedLinkClick,
  isTrailingDoubleClick,
  resolveProjectStatusIndicator,
  resolveThreadLastVisitedAt,
  resolveThreadStatusPill,
  orderItemsByPreferredIds,
  shouldClearThreadSelectionOnMouseDown,
  sortProjectsForSidebar,
  useSidebarRowSubscriptionLease,
  useThreadJumpHintsVisible,
  ThreadStatusPill,
  threadProjectLabels,
  threadProjectNames,
} from "./LegacySidebar.logic";
import {
  projectTagColors,
  useProjectColorSlots,
  type ProjectTagColors,
} from "../sidebarProjectColors";
import { sortThreads, getThreadSortTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import { SidebarChromeFooter, SidebarChromeHeader } from "./sidebar/SidebarChrome";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useProjectPin } from "~/hooks/useProjectGroupUpdate";
import { useIsMobile } from "~/hooks/useMediaQuery";
import { CommandDialogTrigger } from "./ui/command";
import { useClientSettings, updateClientSettings } from "~/hooks/useSettings";
import { primaryServerKeybindingsAtom } from "../state/server";
import { environmentPresentations } from "../state/presentation";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { canShareWithGuestAtom } from "./chat/guestShareAvailability";
import { openGuestShareDialog } from "./chat/guestShareDialogState";
import {
  providerExpansionKey,
  prioritizeUserThreads,
  threadProviderLabel,
} from "../sidebarProviderGrouping";
import {
  FLAT_THREAD_PREVIEW_COUNT,
  buildFlatThreadsRow,
  getPinnedProjects,
  isFlatThreadsRow,
  isProjectFirst,
  PROJECT_FIRST_LABEL,
  mergeSnapshotsByProject,
  partitionProjects,
  projectPinKey,
  setSidebarGrouping,
  sidebarProjectBuildOptions,
  togglePinnedProjectKey,
  usePinnedProjects,
  useSidebarGrouping,
  type ProjectSections,
  type SidebarGrouping,
} from "../sidebarProjectFirst";
import {
  derivePhysicalProjectKey,
  deriveProjectGroupingOverrideKey,
  getProjectOrderKey,
  selectProjectGroupingSettings,
} from "../logicalProject";
import type { SidebarThreadSummary } from "../types";
import {
  buildPhysicalToLogicalProjectKeyMap,
  buildSidebarProjectSnapshots,
  type SidebarProjectGroupMember,
  type SidebarProjectSnapshot,
  resolveSidebarProjectScopeKey,
} from "../sidebarProjectGrouping";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useArchivedThreadSnapshots } from "../lib/archivedThreadsState";
import { SidebarSubtasksContext } from "../sidebarSubtasksContext";
import {
  buildSubtaskTree,
  filterSidebarOrchestrationThreads,
  groupSidebarWithSubtasks,
  subtaskThreadKey,
  mutateSubtasks,
} from "../sidebarSubtasks";
import {
  defaultProjectMember,
  projectMemberMenu,
  readDefaultMember,
  rememberDefaultMember,
} from "../projectMemberSelection";
import { InboxStatusMark } from "./sidebar/InboxStatusMark";
import { InboxGroupBadge } from "./sidebar/InboxGroupBadge";
import {
  attentionReason,
  groupAttentionCounts,
  sidebarPreviewThreads,
  sidebarRelativeTime,
} from "../sidebarInboxPresentation";
import { useWorkbenchInboxStore } from "../workbenchInboxStore";
import { WorkbenchInbox } from "./sidebar/WorkbenchInbox";
import { activeWorkStatus } from "../sidebarActiveWork";
import {
  type AutoCategoryAssignments,
  type AutoFileCandidate,
  CATEGORY_PROJECT_KEY_PREFIX,
  isCategoryProjectKey,
  openThreadCategoryPicker,
  resolveThreadCategory,
  type ThreadCategory,
  UNSORTED_CATEGORY_ID,
} from "../threadCategories";
import { ThreadCategoryPickerDialog } from "./sidebar/ThreadCategoryPicker";
import { THREAD_PLACEMENT_DRAG_TYPE, useThreadPlacementStore } from "../sidebarThreadPlacement";
import { DailyNotesNavRow } from "../dailyNotes/ui/DailyNotesNavRow";
import { useAlmaGo, useAlmaLayout, useWorkbenchLayout } from "../workbenchMode";
import {
  ThreadMoveProvider,
  ThreadProjectDropTarget,
  useThreadMove,
} from "./sidebar/ThreadMoveProvider";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";

import {
  type SidebarRouteReveal,
  useActiveRowReveal,
  scrollSidebarRowNearest,
  markSidebarOverviewNavigation,
} from "./sidebar/routeReveal";
const SIDEBAR_SORT_LABELS: Record<SidebarProjectSortOrder, string> = {
  get updated_at() {
    return uiText("Last user message");
  },
  get created_at() {
    return uiText("Created at");
  },
  get manual() {
    return uiText("Manual");
  },
};
const SIDEBAR_THREAD_SORT_LABELS: Record<SidebarThreadSortOrder, string> = {
  get updated_at() {
    return uiText("Last user message");
  },
  get created_at() {
    return uiText("Created at");
  },
};
const EMPTY_THREAD_JUMP_LABELS = new Map<string, string>();
const PROJECT_GROUPING_MODE_LABELS: Record<SidebarProjectGroupingMode, string> = {
  get repository() {
    return uiText("Group by repository");
  },
  get repository_path() {
    return uiText("Group by repository path");
  },
  get separate() {
    return uiText("Keep separate");
  },
};
const SIDEBAR_ICON_ACTION_BUTTON_CLASS =
  "inline-flex h-6 min-w-6 cursor-pointer items-center justify-center rounded-md px-0.75 text-icon-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring";
function SidebarThreadDetailPrewarmer({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  useEnvironmentThread(threadRef.environmentId, threadRef.threadId);
  return null;
}
function clampSidebarThreadPreviewCount(value: number): SidebarThreadPreviewCount {
  return Math.min(
    MAX_SIDEBAR_THREAD_PREVIEW_COUNT,
    Math.max(MIN_SIDEBAR_THREAD_PREVIEW_COUNT, value),
  ) as SidebarThreadPreviewCount;
}
function formatProjectMemberActionLabel(
  member: SidebarProjectGroupMember,
  groupedProjectCount: number,
): string {
  if (groupedProjectCount <= 1) {
    return member.title;
  }
  return member.environmentLabel
    ? `${member.title} · ${member.environmentLabel}: ${member.workspaceRoot}`
    : `${member.title}: ${member.workspaceRoot}`;
}
function projectExpansionPreferenceKeys(project: SidebarProjectSnapshot): string[] {
  if (project.providerLabel) return [project.projectKey];
  return [
    project.projectKey,
    ...project.memberProjects.map((member) => member.physicalProjectKey),
    ...project.memberProjects.map((member) => legacyProjectCwdPreferenceKey(member.workspaceRoot)),
  ];
}
function projectGroupingModeDescription(mode: SidebarProjectGroupingMode): string {
  switch (mode) {
    case "repository":
      return uiText("Projects from the same repository share one sidebar row.");
    case "repository_path":
      return uiText("Projects group only when both the repository and repo-relative path match.");
    case "separate":
      return uiText("Every project path gets its own sidebar row.");
  }
}
function buildThreadJumpLabelMap(input: {
  keybindings: ResolvedKeybindingsConfig;
  platform: string;
  terminalOpen: boolean;
  threadJumpCommandByKey: ReadonlyMap<
    string,
    NonNullable<ReturnType<typeof threadJumpCommandForIndex>>
  >;
}): ReadonlyMap<string, string> {
  if (input.threadJumpCommandByKey.size === 0) {
    return EMPTY_THREAD_JUMP_LABELS;
  }
  const shortcutLabelOptions = {
    platform: input.platform,
    context: {
      terminalFocus: false,
      terminalOpen: input.terminalOpen,
    },
  } as const;
  const mapping = new Map<string, string>();
  for (const [threadKey, command] of input.threadJumpCommandByKey) {
    const label = shortcutLabelForCommand(input.keybindings, command, shortcutLabelOptions);
    if (label) {
      mapping.set(threadKey, label);
    }
  }
  return mapping.size > 0 ? mapping : EMPTY_THREAD_JUMP_LABELS;
}
interface SidebarThreadRowProps {
  subtaskControl?: React.ReactNode;
  indent?: number;
  thread: SidebarThreadSummary;
  orderedProjectThreadKeys: readonly string[];
  isActive: boolean;
  openPullRequestsInRightPanel: boolean;
  jumpLabel: string | null;
  appSettingsConfirmThreadArchive: boolean;
  renamingThreadKey: string | null;
  renamingTitle: string;
  setRenamingTitle: (title: string) => void;
  startThreadRename: (threadKey: string, title: string) => void;
  renamingInputRef: React.RefObject<HTMLInputElement | null>;
  renamingCommittedRef: React.RefObject<boolean>;
  confirmingArchiveThreadKey: string | null;
  setConfirmingArchiveThreadKey: React.Dispatch<React.SetStateAction<string | null>>;
  confirmArchiveButtonRefs: React.RefObject<Map<string, HTMLButtonElement>>;
  handleThreadClick: (
    event: React.MouseEvent,
    threadRef: ScopedThreadRef,
    orderedProjectThreadKeys: readonly string[],
  ) => void;
  navigateToThread: (threadRef: ScopedThreadRef) => Promise<void>;
  handleMultiSelectContextMenu: (position: { x: number; y: number }) => Promise<void>;
  handleThreadContextMenu: (
    threadRef: ScopedThreadRef,
    position: {
      x: number;
      y: number;
    },
  ) => Promise<void>;
  clearSelection: () => void;
  commitRename: (
    threadRef: ScopedThreadRef,
    newTitle: string,
    originalTitle: string,
  ) => Promise<void>;
  cancelRename: () => void;
  attemptArchiveThread: (threadRef: ScopedThreadRef) => Promise<void>;
  openPrLink: (
    event: React.MouseEvent<HTMLElement>,
    prUrl: string,
    threadRef?: ScopedThreadRef,
  ) => boolean;
  onFileDropThreads: (threadRef: ScopedThreadRef, files: File[]) => void;
}
function checkTaskPermission(environmentId: EnvironmentId): boolean {
  if (readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return true;
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title: uiText("Action unavailable"),
      description: ORCHESTRATION_OPERATE_DENIED_MESSAGE,
    }),
  );
  return false;
}
// The active row reports itself, so a route change scrolls to it once it mounts.
const RevealActiveRowContext = createContext<(row: HTMLElement | null, threadKey: string) => void>(
  () => {},
);
/** Project-first rows identify their provider in the trailing status group. */
type ThreadProviderDisplay = {
  readonly label: string;
  readonly driverKind: ProviderDriverKind;
  readonly displayName: string;
};
const ThreadProviderLabelContext = createContext<ReadonlyMap<string, ThreadProviderDisplay> | null>(
  null,
);
/** The tag a by-category row wears: its project's name, in that project's colour. */
type ThreadProjectTag = {
  readonly label: string;
  readonly colors: ProjectTagColors | null;
  /** The flat list sets the tag at the row's lower right instead of under the title. */
  readonly alignEnd?: boolean;
};
/** By-category rows name the project each thread comes from, by thread key; null elsewhere. */
const ThreadProjectTagContext = createContext<ReadonlyMap<string, ThreadProjectTag> | null>(null);
const MORE_PROJECTS_EXPANSION_KEY = "project-first:more";
const SidebarThreadRow = memo(function SidebarThreadRow(props: SidebarThreadRowProps) {
  const uiText = useUiText();
  const alma = useAlmaLayout();
  // The sidebar arranges rows from quiet shells, which hold still while a thread
  // streams; reading the live shell here re-renders only this row per tick.
  const thread =
    useThreadShell(scopeThreadRef(props.thread.environmentId, props.thread.id)) ?? props.thread;
  const {
    orderedProjectThreadKeys,
    isActive,
    openPullRequestsInRightPanel,
    jumpLabel,
    appSettingsConfirmThreadArchive,
    renamingThreadKey,
    renamingTitle,
    setRenamingTitle,
    startThreadRename,
    renamingInputRef,
    renamingCommittedRef,
    confirmingArchiveThreadKey,
    setConfirmingArchiveThreadKey,
    confirmArchiveButtonRefs,
    handleThreadClick,
    navigateToThread,
    handleMultiSelectContextMenu,
    handleThreadContextMenu,
    clearSelection,
    commitRename,
    cancelRename,
    attemptArchiveThread,
    openPrLink,
    onFileDropThreads,
  } = props;
  const canOperateThread = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const canOperatePreview = useEnvironmentScope(thread.environmentId, AuthPreviewOperateScope);
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const threadKey = scopedThreadKey(threadRef);
  const providerChipLabel = useContext(ThreadProviderLabelContext)?.get(threadKey);
  const projectTagOfThread = useContext(ThreadProjectTagContext)?.get(threadKey);
  const go = useAlmaGo();
  // A subtask sits under its root conversation, which already names the project.
  const projectTag = props.indent || alma ? undefined : projectTagOfThread;
  const movedTo = useThreadPlacementStore((state) => state.placements[threadKey]);
  const originalWorkspace = useThreadMove().workspacePath(threadKey);
  const [isFileDragOver, setIsFileDragOver] = useState(false);
  const revealActiveRow = useContext(RevealActiveRowContext);
  const fileDropHandlers = (() =>
    makeWorkspaceFileDropHandlers({
      setDragActive: setIsFileDragOver,
      addFiles: (files) => {
        onFileDropThreads(threadRef, files);
      },
      addFolders: () => {},
    }))();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Clear the drop highlight when the browser ends a file drag outside the row.
  useEffect(() => {
    if (!isFileDragOver) return;
    const clearFileDrag = () => setIsFileDragOver(false);
    window.addEventListener("dragend", clearFileDrag);
    return () => window.removeEventListener("dragend", clearFileDrag);
  }, [isFileDragOver]);
  const { leaseLiveStatus, rowRef } = useSidebarRowSubscriptionLease(isActive);
  const localLastVisitedAt = useUiStateStore((state) => state.threadLastVisitedAtById[threadKey]);
  const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, localLastVisitedAt);
  const isSelected = useThreadSelectionStore((state) => state.selectedThreadKeys.has(threadKey));
  const runningTerminalIds = useThreadRunningTerminalIds({
    environmentId: thread.environmentId,
    threadId: thread.id,
  });
  const isMobile = useIsMobile();
  const [portsHovered, setPortsHovered] = useState(false);
  const [portsFocused, setPortsFocused] = useState(false);
  const discoveredPorts = useThreadDiscoveredPorts({
    environmentId: portsHovered || portsFocused ? thread.environmentId : null,
    threadId: thread.id,
  });
  const openPreview = useAtomCommand(previewEnvironment.open, {
    reportFailure: false,
  });
  const environment = useEnvironment(thread.environmentId);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  // No primary (the hosted app) means every thread is remote, and the machine
  // glyph is what tells the environments apart.
  const isRemoteThread = thread.environmentId !== primaryEnvironmentId;
  const remoteEnvLabel = environment?.label ?? null;
  const remoteMachine = resolveEnvironmentMachineKind(environment?.serverConfig ?? null);
  // Desktop-local secondary backends use the local glyph rather than a cloud.
  const isDesktopLocalThread =
    environment !== null && isDesktopLocalConnectionTarget(environment.entry.target);
  const threadEnvironmentLabel = isRemoteThread
    ? (remoteEnvLabel ?? (isDesktopLocalThread ? "Local" : uiText("Remote")))
    : null;
  const isHighlighted = isActive || isSelected;
  const handleOpenDiscoveredPort = (event: React.MouseEvent<HTMLButtonElement>) => {
    const port = discoveredPorts[0];
    if (!port || !canOperatePreview) return;
    event.preventDefault();
    event.stopPropagation();
    navigateToThread(threadRef);
    void (async () => {
      const result = await openDiscoveredPort({ threadRef, port, openPreview });
      if (result._tag === "Success" || isAtomCommandInterrupted(result)) {
        return;
      }
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: uiText("Unable to open preview"),
          description:
            error instanceof Error ? error.message : uiText("The preview could not be opened."),
        }),
      );
    })();
  };
  const acknowledgedErrors = useWorkbenchInboxStore((state) => state.acknowledgedErrors);
  const rowAttention = attentionReason(thread, acknowledgedErrors, lastVisitedAt ?? undefined);
  const urgentRowReason =
    rowAttention === "\u5F85\u6388\u6743" ||
    rowAttention === "\u5F85\u56DE\u7B54" ||
    rowAttention === "\u8FD0\u884C\u5931\u8D25"
      ? rowAttention
      : null;
  const isThreadRunning = !threadRuntimeCanArchive(thread.runtime);
  const threadStatus = resolveThreadStatusPill({
    thread: {
      ...thread,
      lastVisitedAt,
    },
  });
  const linkedPullRequestStatus = useLinkedThreadPullRequest(
    thread.environmentId,
    thread.linkedPullRequest,
    leaseLiveStatus,
    thread.pullRequests,
    thread.branchPullRequest,
  );
  const pr = linkedPullRequestStatus?.pr ?? null;
  const supportsMultiplePullRequests = useSupportsMultiplePullRequests(thread.environmentId);
  const currentLinkedPr = supportsMultiplePullRequests
    ? resolveThreadCurrentPullRequestLink(thread.pullRequests)
    : null;
  const prStatus = prStatusIndicator(pr, linkedPullRequestStatus?.sourceControlProvider);
  const isConfirmingArchive =
    canOperateThread && confirmingArchiveThreadKey === threadKey && !isThreadRunning;
  const threadMetaClassName = isConfirmingArchive
    ? "pointer-events-none opacity-0"
    : canOperateThread && !isThreadRunning
      ? "pointer-events-none transition-opacity duration-150 max-sm:pr-6 group-hover/menu-sub-item:opacity-0 group-focus-within/menu-sub-item:opacity-0"
      : "pointer-events-none";
  const clearConfirmingArchive = () => {
    setConfirmingArchiveThreadKey((current) => (current === threadKey ? null : current));
  };
  const handleMouseLeave = () => {
    clearConfirmingArchive();
  };
  const handleBlurCapture = (event: React.FocusEvent<HTMLLIElement>) => {
    const currentTarget = event.currentTarget;
    requestAnimationFrame(() => {
      if (currentTarget.contains(document.activeElement)) {
        return;
      }
      clearConfirmingArchive();
    });
  };
  const handleRowClick = (event: React.MouseEvent) => {
    handleThreadClick(event, threadRef, orderedProjectThreadKeys);
  };
  const handleRowDoubleClick = (event: React.MouseEvent) => {
    if (!readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)) return;
    // Already renaming this row: a double-click on the row chrome (outside the
    // input) must not restart and discard the in-progress edit.
    if (renamingThreadKey === threadKey) return;
    // Mobile navigation closes the sidebar on the first tap, so rename stays in the context menu.
    if (isMobile) return;
    // cmd/ctrl/shift double-clicks are multi-select intent, not rename.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    // Ignore double-clicks bubbling from nested controls (PR status, port,
    // archive buttons): only the row body should enter inline rename.
    if ((event.target as HTMLElement).closest("button, a")) return;
    event.preventDefault();
    startThreadRename(threadKey, thread.title);
  };
  const handleRowKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    navigateToThread(threadRef);
  };
  const handleRowContextMenu = (event: React.MouseEvent) => {
    event.preventDefault();
    const hasSelection = useThreadSelectionStore.getState().hasSelection();
    if (hasSelection && isSelected) {
      void (async () => {
        const result = await settlePromise(() =>
          handleMultiSelectContextMenu({
            x: event.clientX,
            y: event.clientY,
          }),
        );
        if (result._tag === "Failure") {
          const error = squashAtomCommandFailure(result);
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: uiText("Thread action failed"),
              description: error instanceof Error ? error.message : uiText("An error occurred."),
            }),
          );
        }
      })();
      return;
    }
    if (hasSelection) {
      clearSelection();
    }
    void (async () => {
      const result = await settlePromise(() =>
        handleThreadContextMenu(threadRef, {
          x: event.clientX,
          y: event.clientY,
        }),
      );
      if (result._tag === "Failure") {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: uiText("Thread action failed"),
            description: error instanceof Error ? error.message : uiText("An error occurred."),
          }),
        );
      }
    })();
  };
  const handlePrClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    const url = prStatus?.url ?? currentLinkedPr?.url;
    if (!url) return;
    const openedInRightPanel = openPrLink(
      event,
      url,
      openPullRequestsInRightPanel ? threadRef : undefined,
    );
    if (openedInRightPanel && openPullRequestsInRightPanel && !isActive) {
      navigateToThread(threadRef);
    }
  };
  const handleRenameInputRef = (element: HTMLInputElement | null) => {
    if (element && renamingInputRef.current !== element) {
      renamingInputRef.current = element;
      element.focus();
      element.select();
    }
  };
  const handleRenameInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setRenamingTitle(event.target.value);
  };
  const handleRenameInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (isCompositionKey(event)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      renamingCommittedRef.current = true;
      void commitRename(threadRef, renamingTitle, thread.title);
    } else if (event.key === "Escape") {
      event.preventDefault();
      renamingCommittedRef.current = true;
      cancelRename();
    }
  };
  const handleRenameInputBlur = () => {
    if (!renamingCommittedRef.current) {
      void commitRename(threadRef, renamingTitle, thread.title);
    }
  };
  // Keep clicks/double-clicks inside the rename input from bubbling to the row.
  // Without stopping `dblclick`, double-clicking to select a word would re-fire
  // the row's rename handler and reset the in-progress edit back to the title.
  const handleRenameInputClick = (event: React.MouseEvent<HTMLInputElement>) => {
    event.stopPropagation();
  };
  const handleConfirmArchiveRef = (element: HTMLButtonElement | null) => {
    if (element) {
      confirmArchiveButtonRefs.current.set(threadKey, element);
    } else {
      confirmArchiveButtonRefs.current.delete(threadKey);
    }
  };
  const stopPropagationOnPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    event.stopPropagation();
  };
  const handleConfirmArchiveClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    clearConfirmingArchive();
    void attemptArchiveThread(threadRef);
  };
  const handleStartArchiveConfirmation = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!checkTaskPermission(thread.environmentId)) return;
    setConfirmingArchiveThreadKey(threadKey);
    requestAnimationFrame(() => {
      confirmArchiveButtonRefs.current.get(threadKey)?.focus();
    });
  };
  const handleArchiveImmediateClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    void attemptArchiveThread(threadRef);
  };
  return (
    <SidebarMenuSubItem
      ref={rowRef}
      className="w-full"
      style={props.indent ? { paddingLeft: props.indent * 12 } : undefined}
      data-thread-item
      {...fileDropHandlers}
      onMouseLeave={handleMouseLeave}
      onBlurCapture={handleBlurCapture}
    >
      {/* A thread row is the legacy sidebar's own control (a focusable div that hosts nested
              links and buttons), not a SidebarMenuSubButton, so it owns its look here. */}
      <div
        ref={isActive ? (node) => revealActiveRow(node, threadKey) : undefined}
        role="button"
        tabIndex={0}
        data-active={isActive}
        data-slot="sidebar-menu-sub-button"
        data-sidebar="menu-sub-button"
        data-size="sm"
        data-testid={`thread-row-${thread.id}`}
        data-thread-key={threadKey}
        data-alma-thread={alma || undefined}
        draggable={renamingThreadKey !== threadKey}
        onDragStart={(event) => {
          if ((event.target as HTMLElement).closest("input, button, a")) {
            event.preventDefault();
            return;
          }
          event.stopPropagation();
          event.dataTransfer.setData(THREAD_PLACEMENT_DRAG_TYPE, threadKey);
          event.dataTransfer.effectAllowed = "move";
        }}
        className={cn(
          projectTag ? "h-10" : "h-8",
          "relative isolate flex w-full min-w-0 cursor-pointer select-none items-center gap-2 overflow-hidden rounded-md px-2 text-left text-xs outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring group-data-[collapsible=icon]:hidden [&>span:last-child]:truncate [&>svg:not([class*='size-'])]:size-4 [&>svg]:shrink-0 [&>svg]:text-sidebar-muted-foreground",
          isActive
            ? "bg-sidebar-row-active font-medium text-sidebar-foreground hover:bg-sidebar-row-active"
            : isSelected
              ? "bg-sidebar-row-selected text-sidebar-foreground hover:bg-sidebar-row-active"
              : "text-sidebar-muted-foreground/80 hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
          isFileDragOver && "ring-1 ring-inset ring-primary/70",
        )}
        onClick={handleRowClick}
        onDoubleClick={handleRowDoubleClick}
        onKeyDown={handleRowKeyDown}
        onContextMenu={handleRowContextMenu}
        onPointerEnter={() => setPortsHovered(true)}
        onPointerLeave={() => setPortsHovered(false)}
        onFocus={() => setPortsFocused(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setPortsFocused(false);
        }}
      >
        <div className="flex min-w-0 flex-1 flex-col justify-center text-left">
          <div className="flex min-w-0 items-center gap-1.5" data-thread-title-line="">
            <span className="contents" data-thread-marks="">
              {prStatus && pr && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <a
                        href={prStatus.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={prStatus.tooltip}
                        className={`inline-flex items-center justify-center ${prStatus.colorClass} cursor-pointer rounded-sm outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring`}
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={handlePrClick}
                      >
                        <ChangeRequestStatusIcon
                          state={pr.state}
                          isDraft={pr.isDraft}
                          className="size-3"
                        />
                      </a>
                    }
                  />
                  <TooltipPopup side="top">
                    <PrStatusTooltipContent status={prStatus} />
                  </TooltipPopup>
                </Tooltip>
              )}
              {!pr && currentLinkedPr ? (
                <a
                  href={currentLinkedPr.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={handlePrClick}
                  className="text-muted-foreground"
                  aria-label={uiText("PR #{0}, status pending", { "0": currentLinkedPr.number })}
                >
                  <PullRequestGlyph.pullRequest className="size-3" />
                </a>
              ) : null}
              <TaskBoardDot cwd={thread.worktreePath ?? originalWorkspace} threadId={thread.id} />
              {urgentRowReason ? (
                <InboxStatusMark reason={urgentRowReason} />
              ) : threadStatus ? (
                <ThreadStatusLabel
                  status={threadStatus}
                  compact={alma || threadStatus.label === "Working"}
                />
              ) : null}
            </span>
            {canOperateThread && renamingThreadKey === threadKey ? (
              <input
                ref={handleRenameInputRef}
                className="min-w-0 flex-1 truncate rounded border border-ring bg-transparent px-0.5 text-sm outline-none"
                value={renamingTitle}
                onChange={handleRenameInputChange}
                onKeyDown={handleRenameInputKeyDown}
                onBlur={handleRenameInputBlur}
                onClick={handleRenameInputClick}
                onDoubleClick={handleRenameInputClick}
              />
            ) : (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate text-sm text-sidebar-foreground/85",
                        isActive ? "font-medium" : "font-normal",
                      )}
                      data-testid={`thread-title-${thread.id}`}
                    >
                      {thread.archivedAt ? uiText("[Archived] ") : ""}
                      {thread.title}
                    </span>
                  }
                />
                <TooltipPopup side="top">
                  {alma && projectTagOfThread ? projectTagOfThread.label + " · " : null}
                  {thread.title}
                </TooltipPopup>
              </Tooltip>
            )}
            {go && !props.indent && projectTagOfThread && renamingThreadKey !== threadKey ? (
              <span data-go-project="" className="truncate">
                {projectTagOfThread.label}
              </span>
            ) : null}
          </div>
          {projectTag ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <span
                    className={cn(
                      "mt-0.5 w-fit max-w-full truncate rounded px-1 text-3xs leading-4",
                      projectTag.alignEnd && "self-end",
                      projectTag.colors
                        ? "bg-(--project-tag-bg) text-(--project-tag-fg) dark:bg-(--project-tag-bg-dark) dark:text-(--project-tag-fg-dark)"
                        : "bg-sidebar-foreground/6 text-sidebar-muted-foreground",
                    )}
                    style={
                      projectTag.colors
                        ? ({
                            "--project-tag-bg": projectTag.colors.light.background,
                            "--project-tag-fg": projectTag.colors.light.foreground,
                            "--project-tag-bg-dark": projectTag.colors.dark.background,
                            "--project-tag-fg-dark": projectTag.colors.dark.foreground,
                          } as React.CSSProperties)
                        : undefined
                    }
                    data-testid={`thread-project-${thread.id}`}
                  />
                }
              >
                {projectTag.label}
              </TooltipTrigger>
              <TooltipPopup side="top">{projectTag.label}</TooltipPopup>
            </Tooltip>
          ) : null}
        </div>
        <div
          className="ml-auto flex shrink-0 items-center gap-1.5"
          data-thread-tools=""
          data-alma-thread-tools={
            (alma &&
              !isConfirmingArchive &&
              !jumpLabel &&
              !isRemoteThread &&
              !props.subtaskControl &&
              !discoveredPorts.length &&
              !movedTo) ||
            undefined
          }
        >
          {providerChipLabel ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <span
                    role="img"
                    aria-label={providerChipLabel.label}
                    className={cn(
                      "inline-flex size-3.5 shrink-0 items-center justify-center",
                      // One status mark and the time stay; the provider shows on hover or focus.
                      !isActive &&
                        "opacity-0 transition-opacity duration-150 group-hover/menu-sub-item:opacity-100 group-focus-within/menu-sub-item:opacity-100 max-sm:opacity-100",
                    )}
                    data-thread-provider=""
                    data-testid={`thread-provider-${thread.id}`}
                  />
                }
              >
                <ProviderInstanceIcon
                  driverKind={providerChipLabel.driverKind}
                  displayName={providerChipLabel.displayName}
                  size="compact"
                  className="size-3.5"
                  iconClassName="size-3.5"
                />
              </TooltipTrigger>
              <TooltipPopup side="top">{providerChipLabel.label}</TooltipPopup>
            </Tooltip>
          ) : null}
          {canOperatePreview && discoveredPorts.length > 0 && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={uiText("Open localhost:{0}", {
                      "0": discoveredPorts[0]?.port ?? "",
                    })}
                    className="inline-flex cursor-pointer items-center justify-center text-success-foreground outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                    onClick={handleOpenDiscoveredPort}
                  />
                }
              >
                <Globe2Icon className="size-3" />
              </TooltipTrigger>
              <TooltipPopup side="top">
                {uiText("Open localhost:")}
                {discoveredPorts[0]?.port}
                {discoveredPorts.length > 1 ? ` (+${discoveredPorts.length - 1})` : ""}
              </TooltipPopup>
            </Tooltip>
          )}
          {movedTo && (
            <Tooltip>
              <TooltipTrigger
                render={<span className="shrink-0 text-3xs text-sidebar-muted-foreground" />}
              >
                {uiText("Original folder")}
              </TooltipTrigger>
              <TooltipPopup side="top">
                {uiText("Working directory:")}
                {originalWorkspace ?? uiText("Original project folder")}
                {uiText("(Sidebar categories leave the working directory as is.)")}
              </TooltipPopup>
            </Tooltip>
          )}
          {props.subtaskControl}
          <span
            className={cn(
              "inline-flex empty:hidden",
              !isActive &&
                "opacity-0 transition-opacity duration-150 group-hover/menu-sub-item:opacity-100 group-focus-within/menu-sub-item:opacity-100 max-sm:opacity-100",
            )}
          >
            <ThreadWorktreeIndicator thread={thread} />
          </span>
          <ThreadTerminalStatusButton
            threadRef={threadRef}
            terminalIds={runningTerminalIds}
            onThreadActivate={navigateToThread}
          />
          <div
            data-thread-time=""
            className={`flex min-w-12 justify-end ${isRemoteThread ? "max-sm:min-w-24" : "max-sm:min-w-20"}`}
          >
            {isConfirmingArchive ? (
              <button
                ref={handleConfirmArchiveRef}
                type="button"
                data-thread-selection-safe
                data-testid={`thread-archive-confirm-${thread.id}`}
                aria-label={uiText("Confirm archive {0}", { "0": thread.title })}
                className="absolute top-1/2 right-1 inline-flex h-5 -translate-y-1/2 cursor-pointer items-center rounded-md bg-destructive/12 px-2 text-3xs font-medium text-destructive transition-colors hover:bg-destructive/18 focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-destructive/40"
                onPointerDown={stopPropagationOnPointerDown}
                onClick={handleConfirmArchiveClick}
              >
                {uiText("Confirm")}
              </button>
            ) : canOperateThread && !isThreadRunning ? (
              appSettingsConfirmThreadArchive ? (
                <div className="pointer-events-none absolute top-1/2 right-0.5 -translate-y-1/2 opacity-0 transition-opacity duration-150 max-sm:pointer-events-auto max-sm:opacity-100 group-hover/menu-sub-item:pointer-events-auto group-hover/menu-sub-item:opacity-100 group-focus-within/menu-sub-item:pointer-events-auto group-focus-within/menu-sub-item:opacity-100">
                  <button
                    type="button"
                    data-thread-selection-safe
                    data-testid={`thread-archive-${thread.id}`}
                    aria-label={uiText("Archive {0}", { "0": thread.title })}
                    className={SIDEBAR_ICON_ACTION_BUTTON_CLASS}
                    onPointerDown={stopPropagationOnPointerDown}
                    onClick={handleStartArchiveConfirmation}
                  >
                    <ArchiveIcon className="size-3.5" />
                  </button>
                </div>
              ) : (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <div className="pointer-events-none absolute top-1/2 right-0.5 -translate-y-1/2 opacity-0 transition-opacity duration-150 max-sm:pointer-events-auto max-sm:opacity-100 group-hover/menu-sub-item:pointer-events-auto group-hover/menu-sub-item:opacity-100 group-focus-within/menu-sub-item:pointer-events-auto group-focus-within/menu-sub-item:opacity-100">
                        <button
                          type="button"
                          data-thread-selection-safe
                          data-testid={`thread-archive-${thread.id}`}
                          aria-label={uiText("Archive {0}", { "0": thread.title })}
                          className={SIDEBAR_ICON_ACTION_BUTTON_CLASS}
                          onPointerDown={stopPropagationOnPointerDown}
                          onClick={handleArchiveImmediateClick}
                        >
                          <ArchiveIcon className="size-3.5" />
                        </button>
                      </div>
                    }
                  />
                  <TooltipPopup side="top">{uiText("Archive")}</TooltipPopup>
                </Tooltip>
              )
            ) : null}
            <span className={cn(threadMetaClassName, urgentRowReason && "hidden")}>
              <span className="inline-flex items-center gap-1">
                {isRemoteThread && !isDesktopLocalThread && (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <span
                          aria-label={threadEnvironmentLabel ?? uiText("Remote")}
                          className="inline-flex items-center justify-center"
                        />
                      }
                    >
                      <EnvironmentMachineIcon
                        kind={remoteMachine}
                        className="size-3 text-secondary-label"
                      />
                    </TooltipTrigger>
                    <TooltipPopup side="top">{threadEnvironmentLabel}</TooltipPopup>
                  </Tooltip>
                )}
                {jumpLabel ? (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <span
                          aria-label={jumpLabel}
                          className="inline-flex h-5 items-center rounded-full border border-border/80 bg-background/90 px-1.5 font-mono text-3xs font-medium tracking-tight text-foreground shadow-sm"
                        />
                      }
                    >
                      {jumpLabel}
                    </TooltipTrigger>
                    <TooltipPopup side="top">{jumpLabel}</TooltipPopup>
                  </Tooltip>
                ) : (
                  <span
                    className={`text-3xs tabular-nums ${isHighlighted ? "text-foreground" : "text-secondary-label"}`}
                  >
                    {sidebarRelativeTime(
                      thread.latestUserMessageAt ?? thread.updatedAt ?? thread.createdAt,
                    )}
                  </span>
                )}
              </span>
            </span>
          </div>
        </div>
      </div>
      {isActive ? <SidebarTaskProgress key={threadKey} threadRef={threadRef} /> : null}
    </SidebarMenuSubItem>
  );
});
function SidebarSubtaskControl({
  thread,
  expanded,
  onToggle,
}: {
  thread: SidebarThreadSummary;
  expanded: boolean;
  onToggle: () => void;
}) {
  const tree = useContext(SidebarSubtasksContext);
  const { unarchiveThread } = useThreadActions();
  const children = tree.children.get(subtaskThreadKey(thread)) ?? [];
  const count = children.filter((child) => !child.archivedAt).length;
  const archived = tree.descendants(thread, true);
  if (!children.length) return null;
  const openMenu = async (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const api = readLocalApi();
    if (!api) return;
    try {
      const clicked = await api.contextMenu.show(
        [
          {
            id: "restore-subtasks",
            label: uiText("Restore subtasks ({count})", { count: archived.length }),
            disabled: !archived.length,
          },
        ],
        { x: event.clientX, y: event.clientY },
      );
      if (clicked !== "restore-subtasks") return;
      const failures = await mutateSubtasks(
        archived,
        (child) => unarchiveThread(scopeThreadRef(child.environmentId, child.id)),
        (result) => result._tag === "Failure",
      );
      if (failures.length)
        toastManager.add({
          type: "error",
          title:
            failures.length === 1
              ? uiText("Couldn’t restore {count} subtask", { count: failures.length })
              : uiText("Couldn’t restore {count} subtasks", { count: failures.length }),
          description: failures.map(({ thread }) => thread.title).join(uiText(", ")),
        });
    } catch {
      toastManager.add({
        type: "error",
        title: uiText("Couldn’t open the subtask menu"),
      });
    }
  };
  return (
    <span className="inline-flex shrink-0 items-center" data-thread-selection-safe>
      <button
        type="button"
        className={SIDEBAR_ICON_ACTION_BUTTON_CLASS}
        aria-label={uiText("Subtask {count}", { count })}
        aria-expanded={expanded}
        onClick={(event) => {
          event.stopPropagation();
          onToggle();
        }}
        onContextMenu={(event) => void openMenu(event)}
      >
        <GitForkIcon className="size-3" />
        <span className="text-xs tabular-nums">{count}</span>
      </button>
      {archived.length ? (
        <button
          type="button"
          className={SIDEBAR_ICON_ACTION_BUTTON_CLASS}
          aria-label={uiText("Subtask menu")}
          onClick={(event) => void openMenu(event)}
        >
          <ChevronRightIcon className="size-3 rotate-90" />
        </button>
      ) : null}
    </span>
  );
}
interface SidebarProjectThreadListProps {
  roomEntries: readonly SidebarRoom[] | undefined;
  projectKey: string;
  projectExpanded: boolean;
  hasOverflowingThreads: boolean;
  hiddenThreadStatus: ThreadStatusPill | null;
  hiddenThreadCount: number;
  orderedProjectThreadKeys: readonly string[];
  renderedThreads: readonly SidebarThreadSummary[];
  showEmptyThreadState: boolean;
  shouldShowThreadPanel: boolean;
  isThreadListExpanded: boolean;
  activeRouteThreadKey: string | null;
  openPullRequestsInRightPanel: boolean;
  threadJumpLabelByKey: ReadonlyMap<string, string>;
  appSettingsConfirmThreadArchive: boolean;
  renamingThreadKey: string | null;
  renamingTitle: string;
  setRenamingTitle: (title: string) => void;
  startThreadRename: (threadKey: string, title: string) => void;
  renamingInputRef: React.RefObject<HTMLInputElement | null>;
  renamingCommittedRef: React.RefObject<boolean>;
  confirmingArchiveThreadKey: string | null;
  setConfirmingArchiveThreadKey: React.Dispatch<React.SetStateAction<string | null>>;
  confirmArchiveButtonRefs: React.RefObject<Map<string, HTMLButtonElement>>;
  attachThreadListAutoAnimateRef: (node: HTMLElement | null) => void;
  handleThreadClick: (
    event: React.MouseEvent,
    threadRef: ScopedThreadRef,
    orderedProjectThreadKeys: readonly string[],
  ) => void;
  navigateToThread: (threadRef: ScopedThreadRef) => Promise<void>;
  onFileDropThreads: (threadRef: ScopedThreadRef, files: File[]) => void;
  handleMultiSelectContextMenu: (position: { x: number; y: number }) => Promise<void>;
  handleThreadContextMenu: (
    threadRef: ScopedThreadRef,
    position: {
      x: number;
      y: number;
    },
  ) => Promise<void>;
  clearSelection: () => void;
  commitRename: (
    threadRef: ScopedThreadRef,
    newTitle: string,
    originalTitle: string,
  ) => Promise<void>;
  cancelRename: () => void;
  attemptArchiveThread: (threadRef: ScopedThreadRef) => Promise<void>;
  openPrLink: (
    event: React.MouseEvent<HTMLElement>,
    prUrl: string,
    threadRef?: ScopedThreadRef,
  ) => boolean;
  expandThreadListForProject: (projectKey: string) => void;
  collapseThreadListForProject: (projectKey: string) => void;
  nativeRows?: readonly NativeChatRow[] | undefined;
  showNativeProjectLabel?: boolean | undefined;
  activeNativeAddress?: string | null | undefined;
  onSelectNative?: ((terminal: HerdrTerminal) => void) | null | undefined;
}
const SidebarProjectThreadList = memo(function SidebarProjectThreadList(
  props: SidebarProjectThreadListProps,
) {
  const alma = useAlmaLayout();
  const {
    projectKey,
    projectExpanded,
    hasOverflowingThreads,
    hiddenThreadStatus,
    hiddenThreadCount,
    orderedProjectThreadKeys,
    renderedThreads,
    showEmptyThreadState,
    shouldShowThreadPanel,
    isThreadListExpanded,
    activeRouteThreadKey,
    openPullRequestsInRightPanel,
    threadJumpLabelByKey,
    appSettingsConfirmThreadArchive,
    renamingThreadKey,
    renamingTitle,
    setRenamingTitle,
    startThreadRename,
    renamingInputRef,
    renamingCommittedRef,
    confirmingArchiveThreadKey,
    setConfirmingArchiveThreadKey,
    confirmArchiveButtonRefs,
    attachThreadListAutoAnimateRef,
    handleThreadClick,
    navigateToThread,
    onFileDropThreads,
    handleMultiSelectContextMenu,
    handleThreadContextMenu,
    clearSelection,
    commitRename,
    cancelRename,
    attemptArchiveThread,
    openPrLink,
    expandThreadListForProject,
    collapseThreadListForProject,
    nativeRows = [],
    showNativeProjectLabel = false,
    activeNativeAddress = null,
    onSelectNative = null,
  } = props;
  const tree = useContext(SidebarSubtasksContext);
  const [expandedSubtasks, setExpandedSubtasks] = useState<ReadonlySet<string>>(() => new Set());
  const effectiveExpandedSubtasks = new Set(expandedSubtasks);
  let activeParent = activeRouteThreadKey ? tree.parentByKey.get(activeRouteThreadKey) : undefined;
  while (activeParent) {
    effectiveExpandedSubtasks.add(subtaskThreadKey(activeParent));
    activeParent = tree.parentByKey.get(subtaskThreadKey(activeParent));
  }
  const rows: {
    thread: SidebarThreadSummary;
    depth: number;
  }[] = [];
  const append = (thread: SidebarThreadSummary, depth: number) => {
    rows.push({ thread, depth });
    if (effectiveExpandedSubtasks.has(subtaskThreadKey(thread)))
      for (const child of tree.children.get(subtaskThreadKey(thread)) ?? [])
        if (tree.needed.has(subtaskThreadKey(child))) append(child, depth + 1);
  };
  for (const thread of renderedThreads) append(thread, 0);
  const showMoreButtonRender = (() => <button type="button" />)();
  const showLessButtonRender = (() => <button type="button" />)();
  const visibleNativeRows = shouldShowThreadPanel
    ? nativeRows
    : activeNativeAddress
      ? nativeRows.filter((row) => row.terminal.address === activeNativeAddress)
      : [];
  const mergedEntries = shouldShowThreadPanel
    ? mergeChronologicalRows(
        rows,
        visibleNativeRows,
        (entry) => Date.parse(entry.thread.updatedAt) || 0,
      )
    : visibleNativeRows.map((item) => ({ kind: "native" as const, item }));
  return (
    <SidebarMenuSub
      ref={attachThreadListAutoAnimateRef}
      variant={alma ? "flat" : "nested"}
      className={
        alma
          ? "my-0 w-full overflow-visible"
          : "mx-0.5 my-0 w-full translate-x-0 overflow-hidden sm:mx-1"
      }
    >
      {projectExpanded && props.roomEntries?.length ? (
        <SidebarMenuSubItem className="w-full" data-thread-selection-safe>
          <ProjectRoomRows entries={props.roomEntries} />
        </SidebarMenuSubItem>
      ) : null}
      {shouldShowThreadPanel &&
      showEmptyThreadState &&
      !props.roomEntries?.length &&
      nativeRows.length === 0 ? (
        <SidebarMenuSubItem className="w-full" data-thread-selection-safe>
          <div
            data-thread-selection-safe
            data-project-empty=""
            className="flex h-8 w-full translate-x-0 items-center px-2 text-left text-xs text-sidebar-muted-foreground/75"
          >
            <span>{uiText("No conversations yet")}</span>
          </div>
        </SidebarMenuSubItem>
      ) : null}
      {mergedEntries.map((entry) => {
        if (entry.kind === "native") {
          const nativeRow = entry.item;
          return (
            <SidebarMenuSubItem key={`herdr:${nativeRow.key}`} className="w-full">
              <NativeSidebarRow
                row={nativeRow}
                active={activeNativeAddress === nativeRow.terminal.address}
                showProjectLabel={showNativeProjectLabel}
                onSelect={(terminal) => onSelectNative?.(terminal)}
              />
            </SidebarMenuSubItem>
          );
        }
        const { thread, depth } = entry.item;
        const threadKey = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
        return (
          <SidebarThreadRow
            key={threadKey}
            thread={thread}
            indent={depth}
            subtaskControl={
              tree.children.get(threadKey)?.length ? (
                <SidebarSubtaskControl
                  thread={thread}
                  expanded={effectiveExpandedSubtasks.has(threadKey)}
                  onToggle={() =>
                    setExpandedSubtasks((current) => {
                      const next = new Set(current);
                      if (next.has(threadKey)) next.delete(threadKey);
                      else next.add(threadKey);
                      return next;
                    })
                  }
                />
              ) : null
            }
            orderedProjectThreadKeys={orderedProjectThreadKeys}
            isActive={activeRouteThreadKey === threadKey}
            openPullRequestsInRightPanel={openPullRequestsInRightPanel}
            jumpLabel={threadJumpLabelByKey.get(threadKey) ?? null}
            appSettingsConfirmThreadArchive={appSettingsConfirmThreadArchive}
            renamingThreadKey={renamingThreadKey}
            renamingTitle={renamingTitle}
            setRenamingTitle={setRenamingTitle}
            startThreadRename={startThreadRename}
            renamingInputRef={renamingInputRef}
            renamingCommittedRef={renamingCommittedRef}
            confirmingArchiveThreadKey={confirmingArchiveThreadKey}
            setConfirmingArchiveThreadKey={setConfirmingArchiveThreadKey}
            confirmArchiveButtonRefs={confirmArchiveButtonRefs}
            handleThreadClick={handleThreadClick}
            navigateToThread={navigateToThread}
            onFileDropThreads={onFileDropThreads}
            handleMultiSelectContextMenu={handleMultiSelectContextMenu}
            handleThreadContextMenu={handleThreadContextMenu}
            clearSelection={clearSelection}
            commitRename={commitRename}
            cancelRename={cancelRename}
            attemptArchiveThread={attemptArchiveThread}
            openPrLink={openPrLink}
          />
        );
      })}
      {projectExpanded && hasOverflowingThreads && !isThreadListExpanded && (
        <SidebarMenuSubItem className="w-full">
          <SidebarMenuSubButton
            render={showMoreButtonRender}
            data-thread-selection-safe
            size="sm"
            onClick={() => {
              expandThreadListForProject(projectKey);
            }}
          >
            <span className="flex min-w-0 flex-1 items-center gap-2">
              {hiddenThreadStatus && <ThreadStatusLabel status={hiddenThreadStatus} compact />}
              <span>
                {uiText("Show more ")}
                {hiddenThreadCount}
              </span>
            </span>
          </SidebarMenuSubButton>
        </SidebarMenuSubItem>
      )}
      {projectExpanded && hasOverflowingThreads && isThreadListExpanded && (
        <SidebarMenuSubItem className="w-full">
          <SidebarMenuSubButton
            render={showLessButtonRender}
            data-thread-selection-safe
            size="sm"
            onClick={() => {
              collapseThreadListForProject(projectKey);
            }}
          >
            <span>{uiText("Collapse recommendation")}</span>
          </SidebarMenuSubButton>
        </SidebarMenuSubItem>
      )}
    </SidebarMenuSub>
  );
});
interface SidebarProjectItemProps {
  roomEntries: readonly SidebarRoom[] | undefined;
  project: SidebarProjectSnapshot;
  isThreadListExpanded: boolean;
  activeRouteThreadKey: string | null;
  openPullRequestsInRightPanel: boolean;
  newThreadShortcutLabel: string | null;
  handleNewThread: ReturnType<typeof useNewThreadHandler>;
  archiveThread: ReturnType<typeof useThreadActions>["archiveThread"];
  deleteThread: ReturnType<typeof useThreadActions>["deleteThread"];
  markThreadUnread: ReturnType<typeof useThreadActions>["markThreadUnread"];
  threadJumpLabelByKey: ReadonlyMap<string, string>;
  attachThreadListAutoAnimateRef: (node: HTMLElement | null) => void;
  expandThreadListForProject: (projectKey: string) => void;
  collapseThreadListForProject: (projectKey: string) => void;
  dragInProgressRef: React.RefObject<boolean>;
  suppressProjectClickAfterDragRef: React.RefObject<boolean>;
  suppressProjectClickForContextMenuRef: React.RefObject<boolean>;
  isManualProjectSorting: boolean;
  dragHandleProps: SortableProjectHandleProps | null;
  nativeRows?: readonly NativeChatRow[] | undefined;
  showNativeProjectLabel?: boolean | undefined;
  activeNativeAddress?: string | null | undefined;
  onSelectNative?: ((terminal: HerdrTerminal) => void) | null | undefined;
}
const SidebarProjectItem = memo(function SidebarProjectItem(props: SidebarProjectItemProps) {
  const uiText = useUiText();
  const {
    project,
    isThreadListExpanded,
    activeRouteThreadKey,
    openPullRequestsInRightPanel,
    handleNewThread,
    archiveThread,
    deleteThread,
    markThreadUnread,
    threadJumpLabelByKey,
    attachThreadListAutoAnimateRef,
    expandThreadListForProject,
    collapseThreadListForProject,
    dragInProgressRef,
    suppressProjectClickAfterDragRef,
    suppressProjectClickForContextMenuRef,
    isManualProjectSorting,
    dragHandleProps,
    nativeRows,
    showNativeProjectLabel,
    activeNativeAddress,
    onSelectNative,
  } = props;
  const environmentMachine = project.allRemoteMembersAreWsl
    ? "linux"
    : project.allRemoteMembersAreDesktopLocal
      ? "laptop"
      : "cloud";
  const threadSortOrder = useClientSettings<SidebarThreadSortOrder>(
    (settings) => settings.sidebarThreadSortOrder,
  );
  const appSettingsConfirmThreadDelete = useClientSettings<boolean>(
    (settings) => settings.confirmThreadDelete,
  );
  const appSettingsConfirmThreadArchive = useClientSettings<boolean>(
    (settings) => settings.confirmThreadArchive,
  );
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const { canPinProjectGroup, setProjectGroupPinned } = useProjectPin();
  const deleteProject = useOrchestrationCommand(projectEnvironment.delete, {
    reportFailure: false,
  });
  const updateProject = useOrchestrationCommand(projectEnvironment.update, {
    reportFailure: false,
  });
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const updateSettings = updateClientSettings;
  const sidebarThreadPreviewCount = useClientSettings<SidebarThreadPreviewCount>(
    (settings) => settings.sidebarThreadPreviewCount,
  );
  const router = useRouter();
  const queuePendingFileDrop = useSidebarPendingFileDropStore((s) => s.queuePendingFileDrop);
  const clearPendingFileDrop = useSidebarPendingFileDropStore((s) => s.clearPendingFileDrop);
  const { isMobile, setOpenMobile } = useSidebar();
  const setProjectExpanded = useUiStateStore((state) => state.setProjectExpanded);
  const toggleThreadSelection = useThreadSelectionStore((state) => state.toggleThread);
  const rangeSelectTo = useThreadSelectionStore((state) => state.rangeSelectTo);
  const clearSelection = useThreadSelectionStore((state) => state.clearSelection);
  const removeFromSelection = useThreadSelectionStore((state) => state.removeFromSelection);
  const setSelectionAnchor = useThreadSelectionStore((state) => state.setAnchor);
  const { copyToClipboard: copyThreadIdToClipboard } = useCopyToClipboard<{
    threadId: ThreadId;
  }>({
    onCopy: (ctx) => {
      toastManager.add({
        type: "success",
        title: uiText("Thread ID copied"),
        description: ctx.threadId,
      });
    },
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: uiText("Failed to copy thread ID"),
          description: error instanceof Error ? error.message : uiText("An error occurred."),
        }),
      );
    },
  });
  const { copyToClipboard: copyPathToClipboard } = useCopyToClipboard<{
    path: string;
  }>({
    onCopy: (ctx) => {
      toastManager.add({
        type: "success",
        title: uiText("Path copied"),
        description: ctx.path,
      });
    },
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: uiText("Failed to copy path"),
          description: error instanceof Error ? error.message : uiText("An error occurred."),
        }),
      );
    },
  });
  const openPrLink = useOpenPrLink();
  const subtaskTree = useContext(SidebarSubtasksContext);
  const sidebarThreads = (() => [...subtaskTree.byKey.values()])();
  const allProjects = useProjects();
  const threadMove = useThreadMove();
  const sidebarThreadByKey = (() =>
    new Map(
      sidebarThreads.map(
        (thread) =>
          [scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)), thread] as const,
      ),
    ))();
  // Keep a ref so callbacks can read the latest map without appearing in
  // dependency arrays (avoids invalidating every thread-row memo on each
  // thread-list change).
  const sidebarThreadByKeyRef = useRef(sidebarThreadByKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep registered drag callbacks reading the committed thread map without resubscribing every row.
  useInsertionEffect(() => {
    sidebarThreadByKeyRef.current = sidebarThreadByKey;
  });
  const acknowledgedErrors = useWorkbenchInboxStore((state) => state.acknowledgedErrors);
  const projectThreads = (() =>
    project.providerThreadKeys
      ? sidebarThreads.filter((thread) =>
          project.providerThreadKeys!.has(
            scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
          ),
        )
      : sidebarThreads.filter((thread) =>
          project.memberProjectRefs.some(
            (ref) =>
              ref.environmentId === thread.environmentId && ref.projectId === thread.projectId,
          ),
        ))();
  const projectPreferenceKeys = (() => projectExpansionPreferenceKeys(project))();
  const storedProjectExpanded = useUiStateStore((state) =>
    project.providerLabel
      ? (state.projectExpandedById[project.projectKey] ?? false)
      : resolveProjectExpanded(state.projectExpandedById, projectPreferenceKeys),
  );
  // The flat list has no project to fold away: it is always open.
  const isFlatList = isFlatThreadsRow(project);
  const projectExpanded = isFlatList || storedProjectExpanded;
  const threadPreviewLimit = isFlatList ? FLAT_THREAD_PREVIEW_COUNT : sidebarThreadPreviewCount;
  const threadLastVisitedAts = useUiStateStore(
    useShallow((state) =>
      projectThreads.map(
        (thread) =>
          state.threadLastVisitedAtById[
            scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))
          ] ?? null,
      ),
    ),
  );
  const [renamingThreadKey, setRenamingThreadKey] = useState<string | null>(null);
  const [renamingTitle, setRenamingTitle] = useState("");
  const [confirmingArchiveThreadKey, setConfirmingArchiveThreadKey] = useState<string | null>(null);
  const [projectRenameTarget, setProjectRenameTarget] = useState<SidebarProjectGroupMember | null>(
    null,
  );
  const [projectRenameTitle, setProjectRenameTitle] = useState("");
  const canRenameProject = useEnvironmentScope(
    projectRenameTarget?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const [projectGroupingTarget, setProjectGroupingTarget] =
    useState<SidebarProjectGroupMember | null>(null);
  const [projectGroupingSelection, setProjectGroupingSelection] = useState<
    SidebarProjectGroupingMode | "inherit"
  >("inherit");
  const renamingCommittedRef = useRef(false);
  const renamingInputRef = useRef<HTMLInputElement | null>(null);
  const confirmArchiveButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const memberProjectByScopedKey = (() =>
    new Map(
      project.memberProjects.map((member) => [
        scopedProjectKey(scopeProjectRef(member.environmentId, member.id)),
        member,
      ]),
    ))();
  const memberThreadCountByPhysicalKey = (() => {
    const counts = new Map<string, number>(
      project.memberProjects.map((member) => [member.physicalProjectKey, 0] as const),
    );
    for (const thread of projectThreads) {
      const member = memberProjectByScopedKey.get(
        scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId)),
      );
      if (!member) {
        continue;
      }
      counts.set(member.physicalProjectKey, (counts.get(member.physicalProjectKey) ?? 0) + 1);
    }
    return counts;
  })();
  const { projectStatus, visibleProjectThreads, orderedProjectThreadKeys } = (() => {
    const lastVisitedAtByThreadKey = new Map(
      projectThreads.map((thread, index) => [
        scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
        resolveThreadLastVisitedAt(thread.lastVisitedAt, threadLastVisitedAts[index] ?? undefined),
      ]),
    );
    const resolveProjectThreadStatus = (thread: SidebarThreadSummary) => {
      const lastVisitedAt = lastVisitedAtByThreadKey.get(
        scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      );
      return resolveThreadStatusPill({
        thread: {
          ...thread,
          ...(lastVisitedAt !== null && lastVisitedAt !== undefined ? { lastVisitedAt } : {}),
        },
      });
    };
    const visibleProjectThreads = prioritizeUserThreads(
      sortThreads(
        project.providerLabel
          ? projectThreads
          : projectThreads.filter((thread) => thread.archivedAt === null),
        threadSortOrder,
      ).filter(
        (thread) =>
          !subtaskTree.parentByKey.has(subtaskThreadKey(thread)) &&
          subtaskTree.needed.has(subtaskThreadKey(thread)),
      ),
    );
    const projectStatus = resolveProjectStatusIndicator(
      visibleProjectThreads.map((thread) => resolveProjectThreadStatus(thread)),
    );
    return {
      orderedProjectThreadKeys: visibleProjectThreads.map((thread) =>
        scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      ),
      projectStatus,
      visibleProjectThreads,
    };
  })();
  const projectAttentionCounts = groupAttentionCounts(projectThreads, acknowledgedErrors);
  const projectAttentionReason = projectAttentionCounts.requests
    ? projectThreads.some(
        (thread) => attentionReason(thread, acknowledgedErrors) === "\u5F85\u6388\u6743",
      )
      ? "待授权"
      : "待回答"
    : projectAttentionCounts.errors
      ? "运行失败"
      : null;
  const categoryRunning =
    isCategoryProjectKey(project.projectKey) &&
    projectThreads.some((thread) => {
      const status = activeWorkStatus(thread);
      return status !== null && status !== "\u5F85\u6388\u6743" && status !== "\u5F85\u56DE\u7B54";
    });
  const activeRootThreadKey =
    activeRouteThreadKey && subtaskTree.byKey.has(activeRouteThreadKey)
      ? subtaskThreadKey(subtaskTree.rootFor(subtaskTree.byKey.get(activeRouteThreadKey)!))
      : activeRouteThreadKey;
  const pinnedCollapsedThread = (() => {
    const activeThreadKey = activeRootThreadKey ?? undefined;
    if (!activeThreadKey || projectExpanded) {
      return null;
    }
    return (
      visibleProjectThreads.find(
        (thread) =>
          scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)) === activeThreadKey,
      ) ?? null
    );
  })();
  const {
    hasOverflowingThreads,
    hiddenThreadStatus,
    hiddenThreadCount,
    renderedThreads,
    showEmptyThreadState,
    shouldShowThreadPanel,
  } = (() => {
    const lastVisitedAtByThreadKey = new Map(
      projectThreads.map((thread, index) => [
        scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
        resolveThreadLastVisitedAt(thread.lastVisitedAt, threadLastVisitedAts[index] ?? undefined),
      ]),
    );
    const resolveProjectThreadStatus = (thread: SidebarThreadSummary) => {
      const lastVisitedAt = lastVisitedAtByThreadKey.get(
        scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      );
      return resolveThreadStatusPill({
        thread: {
          ...thread,
          ...(lastVisitedAt !== null && lastVisitedAt !== undefined ? { lastVisitedAt } : {}),
        },
      });
    };
    const hasOverflowingThreads = visibleProjectThreads.some(
      (thread, index) =>
        index >= threadPreviewLimit &&
        scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)) !== activeRootThreadKey,
    );
    const previewThreads =
      isThreadListExpanded || !hasOverflowingThreads
        ? visibleProjectThreads
        : sidebarPreviewThreads(
            visibleProjectThreads,
            threadPreviewLimit,
            acknowledgedErrors,
            activeRootThreadKey,
          );
    const visibleThreadKeys = new Set(
      [...previewThreads, ...(pinnedCollapsedThread ? [pinnedCollapsedThread] : [])].map((thread) =>
        scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      ),
    );
    const renderedThreads = pinnedCollapsedThread
      ? [pinnedCollapsedThread]
      : visibleProjectThreads.filter((thread) =>
          visibleThreadKeys.has(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))),
        );
    const hiddenThreads = visibleProjectThreads.filter(
      (thread) =>
        !visibleThreadKeys.has(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))),
    );
    return {
      hasOverflowingThreads: isThreadListExpanded
        ? hasOverflowingThreads
        : hiddenThreads.length > 0,
      hiddenThreadCount: hiddenThreads.length,
      hiddenThreadStatus: resolveProjectStatusIndicator(
        hiddenThreads.map((thread) => resolveProjectThreadStatus(thread)),
      ),
      renderedThreads,
      showEmptyThreadState: projectExpanded && visibleProjectThreads.length === 0,
      shouldShowThreadPanel: projectExpanded || pinnedCollapsedThread !== null,
    };
  })();
  const handleProjectButtonClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (suppressProjectClickForContextMenuRef.current) {
      suppressProjectClickForContextMenuRef.current = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (dragInProgressRef.current) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (suppressProjectClickAfterDragRef.current) {
      suppressProjectClickAfterDragRef.current = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (useThreadSelectionStore.getState().hasSelection()) {
      clearSelection();
    }
    setProjectExpanded(projectPreferenceKeys, !projectExpanded);
  };
  const handleProjectButtonKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (dragInProgressRef.current) {
      return;
    }
    setProjectExpanded(projectPreferenceKeys, !projectExpanded);
  };
  const handleProjectButtonPointerDownCapture = (event: React.PointerEvent<HTMLButtonElement>) => {
    suppressProjectClickForContextMenuRef.current = false;
    if (
      isContextMenuPointerDown({
        button: event.button,
        ctrlKey: event.ctrlKey,
        isMac: isMacPlatform(navigator.platform),
      })
    ) {
      event.stopPropagation();
    }
    suppressProjectClickAfterDragRef.current = false;
  };
  const openProjectRenameDialog = (member: SidebarProjectGroupMember) => {
    if (!checkTaskPermission(member.environmentId)) return;
    setProjectRenameTarget(member);
    setProjectRenameTitle(member.title);
  };
  const openProjectGroupingDialog = (member: SidebarProjectGroupMember) => {
    const overrideKey = deriveProjectGroupingOverrideKey(member);
    setProjectGroupingTarget(member);
    setProjectGroupingSelection(
      projectGroupingSettings.sidebarProjectGroupingOverrides?.[overrideKey] ?? "inherit",
    );
  };
  const removeProject = async (member: SidebarProjectGroupMember) => {
    const memberProjectRef = scopeProjectRef(member.environmentId, member.id);
    const result = await deleteProject({
      environmentId: member.environmentId,
      input: {
        projectId: member.id,
        force: true,
      },
    });
    if (result._tag === "Failure") {
      return result;
    }
    await waitForProjectRemoval(memberProjectRef);
    const draftStore = useComposerDraftStore.getState();
    releaseProjectDraftUploads(
      memberProjectRef,
      sidebarThreads
        .filter(
          (thread) =>
            thread.environmentId === member.environmentId && thread.projectId === member.id,
        )
        .map((thread) => scopeThreadRef(thread.environmentId, thread.id)),
    );
    const projectDraftThread = draftStore.getDraftThreadByProjectRef(memberProjectRef);
    if (projectDraftThread) {
      draftStore.clearDraftThread(projectDraftThread.draftId);
    }
    draftStore.clearProjectDraftThreadId(memberProjectRef);
    return result;
  };
  const handleRemoveProject = async (member: SidebarProjectGroupMember) => {
    if (!checkTaskPermission(member.environmentId)) return;
    const api = readLocalApi();
    if (!api) {
      return;
    }
    const memberProjectRef = scopeProjectRef(member.environmentId, member.id);
    const memberThreadCount =
      (memberThreadCountByPhysicalKey.get(member.physicalProjectKey) ?? 0) +
      readUnloadedThreadCount(
        [{ environmentId: member.environmentId, id: member.id }],
        sidebarThreads,
      );
    if (memberThreadCount > 0) {
      const warningToastId = toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: uiText("Project is not empty"),
          description: uiText("Delete all threads in this project before removing it."),
          actionVariant: "destructive",
          actionProps: {
            children: uiText("Delete anyway"),
            onClick: () => {
              void (async () => {
                toastManager.close(warningToastId);
                await new Promise<void>((resolve) => {
                  window.setTimeout(resolve, 180);
                });
                if (!checkTaskPermission(member.environmentId)) return;
                const latestProjectThreads = Array.from(
                  sidebarThreadByKeyRef.current.values(),
                ).filter(
                  (thread) =>
                    thread.environmentId === memberProjectRef.environmentId &&
                    thread.projectId === memberProjectRef.projectId,
                );
                const threadCount =
                  latestProjectThreads.length +
                  readUnloadedThreadCount(
                    [{ environmentId: member.environmentId, id: member.id }],
                    latestProjectThreads,
                  );
                const confirmed = await api.dialogs.confirm(
                  threadCount > 0
                    ? [
                        `Remove project "${member.title}" and delete its ${threadCount} thread${threadCount === 1 ? "" : "s"}?`,
                        `Path: ${member.workspaceRoot}`,
                        ...(member.environmentLabel
                          ? [`Environment: ${member.environmentLabel}`]
                          : []),
                        "This permanently clears conversation history for those threads and any archived threads.",
                        "This removes only this project entry.",
                        "This action cannot be undone.",
                      ].join("\n")
                    : [
                        `Remove project "${member.title}"?`,
                        `Path: ${member.workspaceRoot}`,
                        ...(member.environmentLabel
                          ? [`Environment: ${member.environmentLabel}`]
                          : []),
                        "This permanently clears any archived conversation history.",
                        "This removes only this project entry.",
                      ].join("\n"),
                  { variant: "destructive" },
                );
                if (!confirmed) {
                  return;
                }
                const result = await removeProject(member);
                if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
                  const error = squashAtomCommandFailure(result);
                  toastManager.add(
                    stackedThreadToast({
                      type: "error",
                      title: uiText('Failed to remove "{0}"', { "0": member.title }),
                      description:
                        error instanceof Error
                          ? error.message
                          : uiText("Unknown error removing project."),
                    }),
                  );
                }
              })().catch((error) => {
                const message =
                  error instanceof Error
                    ? error.message
                    : uiText("Unknown error removing project.");
                console.error("Failed to remove project", {
                  projectId: member.id,
                  environmentId: member.environmentId,
                  ...safeErrorLogAttributes(error),
                });
                toastManager.add(
                  stackedThreadToast({
                    type: "error",
                    title: uiText('Failed to remove "{0}"', { "0": member.title }),
                    description: message,
                  }),
                );
              });
            },
          },
        }),
      );
      return;
    }
    const message = [
      `Remove project "${member.title}"?`,
      `Path: ${member.workspaceRoot}`,
      ...(member.environmentLabel ? [`Environment: ${member.environmentLabel}`] : []),
      "This permanently clears any archived conversation history.",
      "This removes only this project entry.",
    ].join("\n");
    const confirmed = await api.dialogs.confirm(message, { variant: "destructive" });
    if (!confirmed) {
      return;
    }
    const result = await removeProject(member);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      const message =
        error instanceof Error ? error.message : uiText("Unknown error removing project.");
      console.error("Failed to remove project", {
        projectId: member.id,
        environmentId: member.environmentId,
        ...safeErrorLogAttributes(error),
      });
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: uiText('Failed to remove "{0}"', { "0": member.title }),
          description: message,
        }),
      );
    }
  };
  const openMemberSettings = (member: SidebarProjectGroupMember) => {
    const groups = buildSidebarProjectSnapshots({
      projects: readProjects(),
      workspaceCollections: false,
      settings: projectGroupingSettings,
      primaryEnvironmentId: member.environmentId,
      resolveEnvironmentLabel: () => null,
    });
    const group = groups.find((entry) =>
      entry.memberProjects.some(
        (item) => item.id === member.id && item.environmentId === member.environmentId,
      ),
    );
    if (!group) return;
    if (isMobile) setOpenMobile(false);
    void router.navigate({
      to: "/settings/projects",
      search: {
        project: group.projectKey,
        machine: member.environmentId,
        checkout: member.physicalProjectKey,
      },
    });
  };
  const handleProjectButtonContextMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    // A category row stands for several real projects; project actions (rename, delete,
    // settings) must never reach whichever project happens to back the row.
    if (isCategoryProjectKey(project.projectKey)) return;
    suppressProjectClickForContextMenuRef.current = true;
    void (async () => {
      const api = readLocalApi();
      if (!api) return;
      const actionHandlers = new Map<string, () => Promise<void> | void>();
      const makeLeaf = (
        action: "rename" | "grouping" | "copy-path" | "delete" | "settings",
        member: SidebarProjectGroupMember,
        options?: {
          destructive?: boolean;
          disabled?: boolean;
        },
      ): ContextMenuItem<string> => {
        const id = `${action}:${member.physicalProjectKey}`;
        actionHandlers.set(id, () => {
          switch (action) {
            case "settings":
              openMemberSettings(member);
              return;
            case "rename":
              openProjectRenameDialog(member);
              return;
            case "grouping":
              openProjectGroupingDialog(member);
              return;
            case "copy-path":
              copyPathToClipboard(member.workspaceRoot, { path: member.workspaceRoot });
              return;
            case "delete":
              return handleRemoveProject(member);
          }
        });
        return {
          id,
          label: formatProjectMemberActionLabel(member, project.groupedProjectCount),
          ...(options?.destructive ? { destructive: true } : {}),
          ...(options?.disabled ? { disabled: true } : {}),
        };
      };
      const buildTargetedItem = (
        action: "rename" | "grouping" | "copy-path" | "delete" | "settings",
        label: string,
        options?: {
          destructive?: boolean;
          isDisabled?: (member: SidebarProjectGroupMember) => boolean;
        },
      ): ContextMenuItem<string> => {
        if (project.memberProjects.length === 1) {
          const singleMember = project.memberProjects[0]!;
          return {
            ...makeLeaf(action, singleMember, {
              ...(options?.destructive ? { destructive: true } : {}),
              ...(options?.isDisabled?.(singleMember) ? { disabled: true } : {}),
            }),
            label,
            ...(action === "delete" ? { icon: "trash" } : {}),
          };
        }
        return {
          id: `${action}:submenu`,
          label,
          ...(action === "delete" ? { icon: "trash" } : {}),
          children: project.memberProjects.map((member) =>
            makeLeaf(action, member, {
              ...(options?.destructive ? { destructive: true } : {}),
              ...(options?.isDisabled?.(member) ? { disabled: true } : {}),
            }),
          ),
        };
      };
      const pinKey = projectPinKey(project);
      const isLocallyPinned = getPinnedProjects().some((entry) => entry.key === pinKey);
      const isPinned = isLocallyPinned || project.pinned;
      const canPinOnServer = canPinProjectGroup(project);
      actionHandlers.set("toggle-pinned", () => {
        if (isPinned) {
          if (isLocallyPinned) togglePinnedProjectKey(pinKey);
          if (project.pinned && canPinOnServer) setProjectGroupPinned(project, false);
        } else if (canPinOnServer) setProjectGroupPinned(project, true);
        else togglePinnedProjectKey(pinKey);
      });
      const stickyIdentities = useStickyProjectsStore.getState().identities;
      const isSticky = isProjectSticky(stickyIdentities, project);
      actionHandlers.set("toggle-sticky", () => {
        const store = useStickyProjectsStore.getState();
        if (isSticky) {
          for (const identity of store.identities) {
            if (isProjectSticky([identity], project)) store.removeStickyProject(identity);
          }
        } else
          store.addStickyProject({ environmentId: project.environmentId, projectId: project.id });
      });
      const clicked = await api.contextMenu.show(
        [
          ...(isProjectFirst(project)
            ? [
                {
                  id: "toggle-pinned",
                  label: isPinned ? uiText("Unpin") : uiText("Pin"),
                },
              ]
            : []),
          {
            id: "toggle-sticky",
            label: isSticky
              ? uiText("Remove from persistent projects")
              : uiText("Keep project visible"),
          },
          buildTargetedItem("rename", "Rename", {
            isDisabled: (member) =>
              !readEnvironmentScope(member.environmentId, AuthOrchestrationOperateScope),
          }),
          buildTargetedItem("grouping", "Group into..."),
          buildTargetedItem("copy-path", "Copy Path"),
          buildTargetedItem("settings", "Project settings"),
          buildTargetedItem("delete", "Remove", {
            destructive: true,
            isDisabled: (member) =>
              !readEnvironmentScope(member.environmentId, AuthOrchestrationOperateScope),
          }),
        ],
        {
          x: event.clientX,
          y: event.clientY,
        },
      );
      if (!clicked) {
        return;
      }
      await actionHandlers.get(clicked)?.();
    })();
  };
  const navigateToThread = (threadRef: ScopedThreadRef) => {
    if (useThreadSelectionStore.getState().selectedThreadKeys.size > 0) {
      clearSelection();
    }
    setSelectionAnchor(scopedThreadKey(threadRef));
    if (isMobile) {
      setOpenMobile(false);
    }
    return router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    });
  };
  const handleThreadFileDrop = async (threadRef: ScopedThreadRef, files: File[]) => {
    const dropId = queuePendingFileDrop({ threadRef, files });
    const targetPathname = router.buildLocation({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    }).pathname;
    if (targetPathname === router.state.location.pathname) return;
    try {
      await navigateToThread(threadRef);
      if (targetPathname !== router.state.location.pathname) {
        clearPendingFileDrop(dropId);
      }
    } catch {
      clearPendingFileDrop(dropId);
    }
  };
  const handleThreadClick = (
    event: React.MouseEvent,
    threadRef: ScopedThreadRef,
    orderedProjectThreadKeys: readonly string[],
  ) => {
    if (isSidebarNestedLinkClick(event.target)) return;
    const isMac = isMacPlatform(navigator.platform);
    const isModClick = isMac ? event.metaKey : event.ctrlKey;
    const isShiftClick = event.shiftKey;
    const threadKey = scopedThreadKey(threadRef);
    const currentSelectionCount = useThreadSelectionStore.getState().selectedThreadKeys.size;
    if (isModClick) {
      event.preventDefault();
      toggleThreadSelection(threadKey);
      return;
    }
    if (isShiftClick) {
      event.preventDefault();
      rangeSelectTo(threadKey, orderedProjectThreadKeys);
      return;
    }
    // Ignore trailing double-clicks after modifier handling so rename does not navigate or break selection.
    if (isTrailingDoubleClick(event.detail)) {
      return;
    }
    if (currentSelectionCount > 0) {
      clearSelection();
    }
    setSelectionAnchor(threadKey);
    if (isMobile) {
      setOpenMobile(false);
    }
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    });
  };
  const handleMultiSelectContextMenu = async (position: { x: number; y: number }) => {
    const api = readLocalApi();
    if (!api) return;
    const threadKeys = [...useThreadSelectionStore.getState().selectedThreadKeys];
    if (threadKeys.length === 0) return;
    const count = threadKeys.length;
    const selectedThreadEntries = threadKeys.flatMap((threadKey) => {
      const threadRef = parseScopedThreadKey(threadKey);
      const thread = threadRef ? readThreadShell(threadRef) : null;
      return threadRef && thread ? [{ threadKey, threadRef, thread }] : [];
    });
    const hasRunningThread = selectedThreadEntries.some(
      ({ thread }) => !threadRuntimeCanArchive(thread.runtime),
    );
    const canOperateSelection = selectedThreadEntries.every(({ threadRef }) =>
      readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope),
    );
    const clicked = await api.contextMenu.show(
      buildMultiSelectThreadContextMenuItems({ count, hasRunningThread }).map((item) =>
        item.id === "archive" || item.id === "delete"
          ? { ...item, disabled: item.disabled || !canOperateSelection }
          : item,
      ),
      position,
    );
    if (clicked === "mark-unread") {
      for (const { threadRef } of selectedThreadEntries) {
        markThreadUnread(threadRef);
      }
      clearSelection();
      return;
    }
    if (
      (clicked === "archive" || clicked === "delete") &&
      !selectedThreadEntries.every(({ threadRef }) => checkTaskPermission(threadRef.environmentId))
    ) {
      return;
    }
    if (clicked === "archive") {
      if (appSettingsConfirmThreadArchive) {
        const confirmed = await api.dialogs.confirm(
          count === 1 ? uiText("Archive 1 thread?") : uiText("Archive {count} threads?", { count }),
        );
        if (!confirmed) return;
      }
      if (
        !selectedThreadEntries.every(({ threadRef }) =>
          checkTaskPermission(threadRef.environmentId),
        )
      ) {
        return;
      }
      const archiveOutcome = await archiveSelectedThreadEntries({
        entries: selectedThreadEntries,
        archive: ({ threadRef }, onArchived) => archiveThread(threadRef, { onArchived }),
      });
      for (const failure of archiveOutcome.followupFailures) {
        if (isAtomCommandInterrupted(failure)) continue;
        const error = squashAtomCommandFailure(failure);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: uiText("Thread archived, but navigation failed"),
            description: error instanceof Error ? error.message : uiText("An error occurred."),
          }),
        );
      }
      if (archiveOutcome.mutationFailure) {
        removeFromSelection(archiveOutcome.archivedThreadKeys);
        if (!isAtomCommandInterrupted(archiveOutcome.mutationFailure)) {
          const error = squashAtomCommandFailure(archiveOutcome.mutationFailure);
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: uiText("Failed to archive threads"),
              description: error instanceof Error ? error.message : uiText("An error occurred."),
            }),
          );
        }
        return;
      }
      removeFromSelection(threadKeys);
      return;
    }
    if (clicked !== "delete") return;
    if (appSettingsConfirmThreadDelete) {
      const confirmed = await api.dialogs.confirm(
        [
          `Delete ${count} thread${count === 1 ? "" : "s"}?`,
          "This permanently clears conversation history for these threads.",
        ].join("\n"),
        { variant: "destructive" },
      );
      if (!confirmed) return;
    }
    if (
      !selectedThreadEntries.every(({ threadRef }) => checkTaskPermission(threadRef.environmentId))
    ) {
      return;
    }
    const { deletedThreadKeys, firstFailure } = await deleteSelectedThreadEntries({
      entries: selectedThreadEntries,
      delete: ({ threadRef }, deletedThreadKeys) => deleteThread(threadRef, { deletedThreadKeys }),
    });
    if (firstFailure !== null) {
      const firstError = squashAtomCommandFailure(firstFailure);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: uiText("Failed to delete threads"),
          description:
            firstError instanceof Error ? firstError.message : uiText("An error occurred."),
        }),
      );
    }
    removeFromSelection(
      getThreadKeysToDeselectAfterDelete(threadKeys, deletedThreadKeys, (threadKey) => {
        const threadRef = parseScopedThreadKey(threadKey);
        return threadRef !== null && readThreadShell(threadRef) !== null;
      }),
    );
  };
  const createThreadForProjectMember = (member: SidebarProjectGroupMember) => {
    if (isMobile) {
      setOpenMobile(false);
    }
    void (async () => {
      // No options: branch, worktree, and env mode come from the user's
      // configured defaults, never from the currently viewed thread.
      const result = await settlePromise(() =>
        handleNewThread(scopeProjectRef(member.environmentId, member.id)),
      );
      if (
        result._tag === "Success" &&
        result.value &&
        !rememberDefaultMember(project.sourceProjectKey ?? project.projectKey, member)
      ) {
        toastManager.add({
          type: "warning",
          title: uiText("Folder selected. Couldn’t save the device default."),
        });
      }
      if (result._tag === "Success" && result.value && project.providerModelSelection) {
        useComposerDraftStore
          .getState()
          .setModelSelection(result.value.draftId, project.providerModelSelection, {
            replaceOptions: true,
          });
      }
      if (result._tag === "Failure") {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: uiText("Could not create thread"),
            description: error instanceof Error ? error.message : uiText("An error occurred."),
          }),
        );
      }
    })();
  };
  const handleCreateThreadClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!event.altKey || project.memberProjects.length === 1) {
      const member = defaultProjectMember(
        project.memberProjects,
        sidebarThreads,
        readDefaultMember(project.sourceProjectKey ?? project.projectKey),
      );
      if (member) createThreadForProjectMember(member);
      return;
    }
    void (async () => {
      const api = readLocalApi();
      if (!api) {
        return;
      }
      const clickedResult = await settlePromise(() =>
        api.contextMenu.show(
          projectMemberMenu(project.memberProjects, sidebarThreads, {
            heading: project.displayName,
            remembered: readDefaultMember(project.sourceProjectKey ?? project.projectKey),
          }),
          {
            x: event.clientX,
            y: event.clientY,
          },
        ),
      );
      if (clickedResult._tag === "Failure") {
        const error = squashAtomCommandFailure(clickedResult);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: uiText("Could not choose environment"),
            description: error instanceof Error ? error.message : uiText("An error occurred."),
          }),
        );
        return;
      }
      const clicked = clickedResult.value;
      if (!clicked) {
        return;
      }
      const targetMember = project.memberProjects.find(
        (member) => member.physicalProjectKey === clicked,
      );
      if (!targetMember) {
        return;
      }
      createThreadForProjectMember(targetMember);
    })();
  };
  const attemptArchiveThread = async (threadRef: ScopedThreadRef) => {
    if (!checkTaskPermission(threadRef.environmentId)) return;
    const result = await archiveThread(threadRef);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: uiText("Failed to archive thread"),
          description: error instanceof Error ? error.message : uiText("An error occurred."),
        }),
      );
    }
  };
  const cancelRename = () => {
    setRenamingThreadKey(null);
    renamingInputRef.current = null;
  };
  const startThreadRename = (threadKey: string, title: string) => {
    const threadRef = parseScopedThreadKey(threadKey);
    if (!threadRef || !checkTaskPermission(threadRef.environmentId)) return;
    setRenamingThreadKey(threadKey);
    setRenamingTitle(title);
    renamingCommittedRef.current = false;
  };
  const commitRename = async (
    threadRef: ScopedThreadRef,
    newTitle: string,
    originalTitle: string,
  ) => {
    const threadKey = scopedThreadKey(threadRef);
    const finishRename = () => {
      setRenamingThreadKey((current) => {
        if (current !== threadKey) return current;
        renamingInputRef.current = null;
        return null;
      });
    };
    const trimmed = newTitle.trim();
    if (trimmed.length === 0) {
      toastManager.add({
        type: "warning",
        title: uiText("Thread title cannot be empty"),
      });
      finishRename();
      return;
    }
    if (trimmed === originalTitle) {
      finishRename();
      return;
    }
    const result = await updateThreadMetadata({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        title: trimmed,
      },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: uiText("Failed to rename thread"),
          description: error instanceof Error ? error.message : uiText("An error occurred."),
        }),
      );
    }
    finishRename();
  };
  const closeProjectRenameDialog = () => {
    setProjectRenameTarget(null);
    setProjectRenameTitle("");
  };
  const submitProjectRename = async () => {
    if (!projectRenameTarget) {
      return;
    }
    const trimmed = projectRenameTitle.trim();
    if (trimmed.length === 0) {
      toastManager.add({
        type: "warning",
        title: uiText("Project title cannot be empty"),
      });
      return;
    }
    if (trimmed === projectRenameTarget.title) {
      closeProjectRenameDialog();
      return;
    }
    const result = await updateProject({
      environmentId: projectRenameTarget.environmentId,
      input: {
        projectId: projectRenameTarget.id,
        title: trimmed,
      },
    });
    if (result._tag === "Success") {
      closeProjectRenameDialog();
    } else if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: uiText("Failed to rename project"),
          description: error instanceof Error ? error.message : uiText("An error occurred."),
        }),
      );
    }
  };
  const closeProjectGroupingDialog = () => {
    setProjectGroupingTarget(null);
    setProjectGroupingSelection("inherit");
  };
  const saveProjectGroupingPreference = () => {
    if (!projectGroupingTarget) {
      return;
    }
    const overrideKey = deriveProjectGroupingOverrideKey(projectGroupingTarget);
    const nextOverrides = {
      ...projectGroupingSettings.sidebarProjectGroupingOverrides,
    };
    if (projectGroupingSelection === "inherit") {
      delete nextOverrides[overrideKey];
    } else {
      nextOverrides[overrideKey] = projectGroupingSelection;
    }
    updateSettings({
      sidebarProjectGroupingOverrides: nextOverrides,
    });
    closeProjectGroupingDialog();
  };
  const handleThreadContextMenu = async (
    threadRef: ScopedThreadRef,
    position: {
      x: number;
      y: number;
    },
  ) => {
    const api = readLocalApi();
    if (!api) return;
    const threadKey = scopedThreadKey(threadRef);
    const thread = sidebarThreadByKeyRef.current.get(threadKey) ?? null;
    if (!thread) return;
    const originalProject = allProjects.find(
      (p) => p.environmentId === thread.environmentId && p.id === thread.projectId,
    );
    const threadProject =
      memberProjectByScopedKey.get(
        scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId)),
      ) ??
      (originalProject
        ? {
            ...originalProject,
            physicalProjectKey: derivePhysicalProjectKey(originalProject),
            environmentLabel: null,
          }
        : undefined);
    const threadWorkspacePath =
      thread.worktreePath ?? threadProject?.workspaceRoot ?? project.workspaceRoot ?? null;
    const canOperateThread = readEnvironmentScope(
      thread.environmentId,
      AuthOrchestrationOperateScope,
    );
    const clicked = await api.contextMenu.show(
      [
        ...(thread.branch
          ? [
              {
                id: "new-thread-on-branch",
                label: uiText("New thread on {0}", { "0": thread.branch }),
              },
            ]
          : []),
        { id: "rename", label: uiText("Rename thread"), disabled: !canOperateThread },
        ...(appAtomRegistry.get(canShareWithGuestAtom(thread.environmentId))
          ? [{ id: "share-guest", label: uiText("Share with guest") }]
          : []),
        { id: "set-category", label: uiText("Change category…") },
        { id: "move-project", label: uiText("Move to project…") },
        ...(useThreadPlacementStore.getState().placements[threadKey]
          ? [{ id: "restore-project", label: uiText("Restore original project grouping") }]
          : []),
        { id: "mark-unread", label: uiText("Mark unread") },
        { id: "copy-path", label: uiText("Copy Path") },
        { id: "copy-thread-id", label: uiText("Copy Thread ID") },
        { id: "project-settings", label: uiText("Project settings") },
        {
          id: "delete",
          label: uiText("Delete"),
          destructive: true,
          icon: "trash",
          disabled: !canOperateThread,
        },
      ],
      position,
    );
    if (clicked === "set-category") {
      openThreadCategoryPicker({ threadKey, title: thread.title });
      return;
    }
    if (clicked === "move-project") {
      threadMove.requestMove(threadKey);
      return;
    }
    if (clicked === "restore-project") {
      threadMove.restore(threadKey);
      return;
    }
    if (clicked === "project-settings") {
      if (threadProject) openMemberSettings(threadProject);
      return;
    }
    if (clicked === "new-thread-on-branch") {
      // Explicit branch carry-over: reuse the thread's worktree when it
      // has one, otherwise its branch on the local checkout.
      const result = await settlePromise(() =>
        handleNewThread(scopeProjectRef(thread.environmentId, thread.projectId), {
          branch: thread.branch,
          worktreePath: thread.worktreePath,
          envMode: thread.worktreePath ? "worktree" : "local",
          startFromOrigin: false,
        }),
      );
      if (result._tag === "Failure") {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: uiText("Could not create thread"),
            description: error instanceof Error ? error.message : uiText("An error occurred."),
          }),
        );
      }
      return;
    }
    if (clicked === "rename") {
      startThreadRename(threadKey, thread.title);
      return;
    }
    if (clicked === "share-guest") {
      openGuestShareDialog(threadRef);
      return;
    }
    if (clicked === "mark-unread") {
      markThreadUnread(threadRef);
      return;
    }
    if (clicked === "copy-path") {
      if (!threadWorkspacePath) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: uiText("Path unavailable"),
            description: uiText("This thread does not have a workspace path to copy."),
          }),
        );
        return;
      }
      copyPathToClipboard(threadWorkspacePath, { path: threadWorkspacePath });
      return;
    }
    if (clicked === "copy-thread-id") {
      copyThreadIdToClipboard(thread.id, { threadId: thread.id });
      return;
    }
    if (clicked !== "delete") return;
    if (!checkTaskPermission(threadRef.environmentId)) return;
    if (appSettingsConfirmThreadDelete) {
      const confirmed = await api.dialogs.confirm(
        [
          `Delete thread "${thread.title}"?`,
          "This permanently clears conversation history for this thread.",
        ].join("\n"),
        { variant: "destructive" },
      );
      if (!confirmed) {
        return;
      }
    }
    if (!checkTaskPermission(threadRef.environmentId)) return;
    const result = await deleteThread(threadRef);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: uiText("Failed to delete thread"),
          description: error instanceof Error ? error.message : uiText("An error occurred."),
        }),
      );
    }
  };
  return (
    <>
      {isFlatList ? null : (
        <ThreadProjectDropTarget project={project}>
          <div className="group/project-header relative" data-project-item={project.projectKey}>
            <SidebarMenuButton
              ref={isManualProjectSorting ? dragHandleProps?.setActivatorNodeRef : undefined}
              className={isManualProjectSorting ? "cursor-grab active:cursor-grabbing" : undefined}
              {...(isManualProjectSorting && dragHandleProps ? dragHandleProps.attributes : {})}
              {...(isManualProjectSorting && dragHandleProps ? dragHandleProps.listeners : {})}
              onPointerDownCapture={handleProjectButtonPointerDownCapture}
              onClick={handleProjectButtonClick}
              onKeyDown={handleProjectButtonKeyDown}
              onContextMenu={handleProjectButtonContextMenu}
            >
              {!projectExpanded &&
              !projectAttentionReason &&
              projectStatus &&
              !isCategoryProjectKey(project.projectKey) ? (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <span
                        aria-label={projectAttentionReason ?? projectStatus?.label}
                        className={`-ml-0.5 relative inline-flex size-3.5 shrink-0 items-center justify-center ${projectAttentionReason ? "" : projectStatus?.colorClass}`}
                      />
                    }
                  >
                    <span className="absolute inset-0 flex items-center justify-center transition-opacity duration-150 group-hover/project-header:opacity-0">
                      {projectAttentionReason ? (
                        <InboxStatusMark reason={projectAttentionReason} />
                      ) : (
                        <span
                          className={`size-[9px] rounded-full ${projectStatus?.dotClass} ${projectStatus?.pulse ? "animate-status-pulse" : ""}`}
                        />
                      )}
                    </span>
                    <ChevronRightIcon className="absolute inset-0 m-auto size-3.5 text-icon-muted opacity-0 transition-opacity duration-150 group-hover/project-header:opacity-100" />
                  </TooltipTrigger>
                  <TooltipPopup side="top">
                    {projectAttentionReason ?? projectStatus?.label}
                  </TooltipPopup>
                </Tooltip>
              ) : (
                <ChevronRightIcon
                  className={`-ml-0.5 size-3.5 shrink-0 text-muted-foreground/70 transition-transform duration-150 ${projectExpanded ? "rotate-90" : ""}`}
                />
              )}
              <span className="flex shrink-0" data-project-icon="">
                {/(workspace|automation)-collection/.test(project.projectKey) ||
                isCategoryProjectKey(project.projectKey) ? (
                  <span
                    aria-hidden
                    className="inline-flex size-4.5 items-center justify-center rounded-md bg-sidebar-control-surface text-2xs text-sidebar-muted-foreground"
                  >
                    {Array.from(project.displayName)[0]}
                  </span>
                ) : (
                  <ProjectFavicon project={project} />
                )}
              </span>
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <span
                  className={cn(
                    "truncate text-sm text-sidebar-foreground/90",
                    // Category folders sit one level under their section label: regular weight.
                    isCategoryProjectKey(project.projectKey)
                      ? "font-normal text-sidebar-foreground/80"
                      : "font-medium",
                  )}
                >
                  {project.displayName}
                </span>
                {!projectAttentionReason &&
                project.groupedProjectCount > 1 &&
                !isCategoryProjectKey(project.projectKey) &&
                !/(workspace|automation)-collection/.test(project.projectKey) ? (
                  <span className="shrink-0 text-secondary-label text-3xs">
                    {project.groupedProjectCount}
                    {uiText("projects")}
                  </span>
                ) : null}
              </span>
              {isCategoryProjectKey(project.projectKey) ? (
                // A folded category hints at what is inside: running (blue) and waiting (orange).
                !projectExpanded && (categoryRunning || projectAttentionReason) ? (
                  <span
                    className="ml-auto flex shrink-0 items-center gap-1"
                    aria-label={[
                      categoryRunning ? uiText("Work in progress") : null,
                      projectAttentionReason ? inboxLabel(projectAttentionReason) : null,
                    ]
                      .filter(Boolean)
                      .join(uiText(", "))}
                  >
                    {categoryRunning ? <span className="size-1.5 rounded-full bg-primary" /> : null}
                    {projectAttentionReason ? (
                      <span
                        className={`size-1.5 rounded-full ${projectAttentionReason === "\u8FD0\u884C\u5931\u8D25" ? "bg-destructive" : "bg-warning"}`}
                      />
                    ) : null}
                  </span>
                ) : null
              ) : (
                <InboxGroupBadge threadKeys={project.providerThreadKeys} />
              )}
              {/* Keeps the name clear of the environment badge and new-thread button overlaid on
      the row's end (two slots on touch, where both stay visible). */}
              <span aria-hidden className="w-4 shrink-0 max-sm:w-10" />
            </SidebarMenuButton>
            {/* Environment badge – visible by default, crossfades with the
        "new thread" button on hover using the same pointer-events +
        opacity pattern as the thread row archive/timestamp swap. */}
            {project.environmentPresence === "remote-only" && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span
                      aria-label={
                        project.allRemoteMembersAreDesktopLocal
                          ? uiText("Local sandbox project")
                          : uiText("Remote project")
                      }
                      className="pointer-events-none absolute top-1/2 right-1.5 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded-md text-icon-muted transition-opacity duration-150 max-sm:right-7 group-hover/project-header:opacity-0 group-focus-within/project-header:opacity-0 max-sm:group-hover/project-header:opacity-100 max-sm:group-focus-within/project-header:opacity-100"
                    />
                  }
                >
                  <EnvironmentMachineIcon kind={environmentMachine} className="size-3" />
                </TooltipTrigger>
                <TooltipPopup side="top">
                  {project.allRemoteMembersAreDesktopLocal
                    ? uiText("Local sandbox: {0}", {
                        "0": project.remoteEnvironmentLabels.join(", "),
                      })
                    : uiText("Remote environment: {0}", {
                        "0": project.remoteEnvironmentLabels.join(", "),
                      })}
                </TooltipPopup>
              </Tooltip>
            )}
            <Tooltip>
              <TooltipTrigger
                render={
                  <div className="pointer-events-none absolute top-[calc(50%+1px)] right-0.5 -translate-y-1/2 opacity-0 transition-opacity duration-150 max-sm:pointer-events-auto max-sm:opacity-100 group-hover/project-header:pointer-events-auto group-hover/project-header:opacity-100 group-focus-within/project-header:pointer-events-auto group-focus-within/project-header:opacity-100">
                    <button
                      type="button"
                      aria-label={uiText("New conversation (⌥ to choose a folder)")}
                      data-testid="new-thread-button"
                      className={SIDEBAR_ICON_ACTION_BUTTON_CLASS}
                      onClick={handleCreateThreadClick}
                    >
                      <SquarePenIcon className="size-3.5" />
                    </button>
                  </div>
                }
              />
              <TooltipPopup side="top">
                {uiText("New conversation (⌥ to choose a folder)")}
              </TooltipPopup>
            </Tooltip>
          </div>
        </ThreadProjectDropTarget>
      )}
      <SidebarProjectThreadList
        roomEntries={props.roomEntries}
        projectKey={project.projectKey}
        projectExpanded={projectExpanded}
        hasOverflowingThreads={hasOverflowingThreads}
        hiddenThreadStatus={hiddenThreadStatus}
        hiddenThreadCount={hiddenThreadCount}
        orderedProjectThreadKeys={orderedProjectThreadKeys}
        renderedThreads={renderedThreads}
        showEmptyThreadState={showEmptyThreadState}
        shouldShowThreadPanel={shouldShowThreadPanel}
        isThreadListExpanded={isThreadListExpanded}
        activeRouteThreadKey={activeRouteThreadKey}
        openPullRequestsInRightPanel={openPullRequestsInRightPanel}
        threadJumpLabelByKey={threadJumpLabelByKey}
        appSettingsConfirmThreadArchive={appSettingsConfirmThreadArchive}
        renamingThreadKey={renamingThreadKey}
        renamingTitle={renamingTitle}
        setRenamingTitle={setRenamingTitle}
        startThreadRename={startThreadRename}
        renamingInputRef={renamingInputRef}
        renamingCommittedRef={renamingCommittedRef}
        confirmingArchiveThreadKey={confirmingArchiveThreadKey}
        setConfirmingArchiveThreadKey={setConfirmingArchiveThreadKey}
        confirmArchiveButtonRefs={confirmArchiveButtonRefs}
        attachThreadListAutoAnimateRef={attachThreadListAutoAnimateRef}
        handleThreadClick={handleThreadClick}
        navigateToThread={navigateToThread}
        onFileDropThreads={handleThreadFileDrop}
        handleMultiSelectContextMenu={handleMultiSelectContextMenu}
        handleThreadContextMenu={handleThreadContextMenu}
        clearSelection={clearSelection}
        commitRename={commitRename}
        cancelRename={cancelRename}
        attemptArchiveThread={attemptArchiveThread}
        openPrLink={openPrLink}
        expandThreadListForProject={expandThreadListForProject}
        collapseThreadListForProject={collapseThreadListForProject}
        nativeRows={nativeRows}
        showNativeProjectLabel={showNativeProjectLabel}
        activeNativeAddress={activeNativeAddress}
        onSelectNative={onSelectNative}
      />
      <Dialog
        open={projectRenameTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            closeProjectRenameDialog();
          }
        }}
      >
        <DialogPopup className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{uiText("Rename project")}</DialogTitle>
            <DialogDescription>
              {projectRenameTarget
                ? uiText("Update the title for {0}.", { "0": projectRenameTarget.workspaceRoot })
                : uiText("Update the project title.")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-1.5">
              <span className="text-xs font-medium text-foreground">{uiText("Project title")}</span>
              <Input
                aria-label={uiText("Project title")}
                disabled={!canRenameProject}
                value={projectRenameTitle}
                onChange={(event) => setProjectRenameTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (isCompositionKey(event)) return;
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void submitProjectRename();
                  }
                }}
              />
            </div>
            {projectRenameTarget?.environmentLabel ? (
              <p className="text-xs text-muted-foreground">
                {uiText("Environment:")}
                {projectRenameTarget.environmentLabel}
              </p>
            ) : null}
            {!canRenameProject ? (
              <p className="text-xs text-muted-foreground">
                {uiText("This connection cannot change projects.")}
              </p>
            ) : null}
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" onClick={closeProjectRenameDialog}>
              {uiText("Cancel")}
            </Button>
            <Button disabled={!canRenameProject} onClick={() => void submitProjectRename()}>
              {uiText("Save")}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
      <Dialog
        open={projectGroupingTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            closeProjectGroupingDialog();
          }
        }}
      >
        <DialogPopup className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{uiText("Project grouping")}</DialogTitle>
            <DialogDescription>
              {projectGroupingTarget
                ? uiText("Choose how {0} should be grouped in the sidebar.", {
                    "0": projectGroupingTarget.workspaceRoot,
                  })
                : uiText("Choose how this project should be grouped in the sidebar.")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-1.5">
              <span className="text-xs font-medium text-foreground">{uiText("Grouping rule")}</span>
              <Select
                value={projectGroupingSelection}
                onValueChange={(value) => {
                  if (
                    value === "inherit" ||
                    value === "repository" ||
                    value === "repository_path" ||
                    value === "separate"
                  ) {
                    setProjectGroupingSelection(value);
                  }
                }}
              >
                <SelectTrigger className="w-full" aria-label={uiText("Project grouping rule")}>
                  <SelectValue>
                    {projectGroupingSelection === "inherit"
                      ? uiText("Use global default ({0})", {
                          "0": PROJECT_GROUPING_MODE_LABELS[
                            projectGroupingSettings.sidebarProjectGroupingMode
                          ],
                        })
                      : PROJECT_GROUPING_MODE_LABELS[projectGroupingSelection]}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <SelectItem hideIndicator value="inherit">
                    {uiText("Use global default")}
                  </SelectItem>
                  <SelectItem hideIndicator value="repository">
                    {PROJECT_GROUPING_MODE_LABELS.repository}
                  </SelectItem>
                  <SelectItem hideIndicator value="repository_path">
                    {PROJECT_GROUPING_MODE_LABELS.repository_path}
                  </SelectItem>
                  <SelectItem hideIndicator value="separate">
                    {PROJECT_GROUPING_MODE_LABELS.separate}
                  </SelectItem>
                </SelectPopup>
              </Select>
            </div>
            <p className="text-xs text-muted-foreground">
              {projectGroupingSelection === "inherit"
                ? projectGroupingModeDescription(projectGroupingSettings.sidebarProjectGroupingMode)
                : projectGroupingModeDescription(projectGroupingSelection)}
            </p>
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" onClick={closeProjectGroupingDialog}>
              {uiText("Cancel")}
            </Button>
            <Button onClick={saveProjectGroupingPreference}>{uiText("Save")}</Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
});
function LocalSecondaryStatus() {
  const uiText = useUiText();
  const { environments } = useEnvironments();
  // Poll desktop-local backends because the bridge has no change event.
  const secondaries = useDesktopLocalBootstraps();
  // Connected desktop-local environments keyed by their backend URL so we can
  // match a bootstrap (which only knows the URL) to its connection phase.
  const localEnvByUrl = (() => {
    const map = new Map<
      string,
      {
        phase: string;
        error: string | null;
      }
    >();
    for (const environment of environments) {
      if (
        isDesktopLocalConnectionTarget(environment.entry.target) &&
        environment.displayUrl !== null
      ) {
        map.set(environment.displayUrl, {
          phase: environment.connection.phase,
          error: environment.connection.error,
        });
      }
    }
    return map;
  })();
  const connecting: string[] = [];
  const failed: Array<{
    label: string;
    error: string | null;
  }> = [];
  for (const bootstrap of secondaries) {
    const env =
      bootstrap.httpBaseUrl !== null ? localEnvByUrl.get(bootstrap.httpBaseUrl) : undefined;
    if (env?.phase === "connected") {
      continue;
    }
    if (env?.phase === "error") {
      failed.push({ label: bootstrap.label, error: env.error });
      continue;
    }
    connecting.push(bootstrap.label);
  }
  if (connecting.length === 0 && failed.length === 0) {
    return null;
  }
  return (
    <SidebarGroup>
      {connecting.length > 0 ? (
        <Alert variant="sidebar">
          <Spinner />
          <AlertTitle>
            {uiText("Connecting")}
            {connecting.join(", ")}
          </AlertTitle>
        </Alert>
      ) : null}
      {failed.length > 0 ? (
        <Alert variant="warning">
          <TriangleAlertIcon />
          <AlertTitle>
            {uiText("Couldn't connect")}
            {failed.map((entry) => entry.label).join(", ")}
          </AlertTitle>
          <AlertDescription>
            {failed
              .map((entry) => entry.error)
              .filter(Boolean)
              .join("; ") || uiText("The backend didn't respond.")}
          </AlertDescription>
        </Alert>
      ) : null}
    </SidebarGroup>
  );
}
type SortableProjectHandleProps = Pick<
  ReturnType<typeof useSortable>,
  "attributes" | "listeners" | "setActivatorNodeRef"
>;
export function ProjectSortMenu({
  grouping,
  onGroupingChange,
  projectSortOrder,
  threadSortOrder,
  threadPreviewCount,
  onProjectSortOrderChange,
  onThreadSortOrderChange,
  onThreadPreviewCountChange,
}: {
  grouping: SidebarGrouping;
  onGroupingChange: (grouping: SidebarGrouping) => void;
  projectSortOrder: SidebarProjectSortOrder;
  threadSortOrder: SidebarThreadSortOrder;
  threadPreviewCount: SidebarThreadPreviewCount;
  onProjectSortOrderChange: (sortOrder: SidebarProjectSortOrder) => void;
  onThreadSortOrderChange: (sortOrder: SidebarThreadSortOrder) => void;
  onThreadPreviewCountChange: (count: SidebarThreadPreviewCount) => void;
}) {
  const uiText = useUiText();
  const handleThreadPreviewCountChange = (nextValue: number | null) => {
    if (nextValue === null) {
      return;
    }
    const clampedValue = clampSidebarThreadPreviewCount(nextValue);
    if (clampedValue !== threadPreviewCount) {
      onThreadPreviewCountChange(clampedValue);
    }
  };
  return (
    <Menu>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={uiText("Sidebar options")}
                />
              }
            />
          }
        >
          <ArrowUpDownIcon className="size-3.5" />
        </TooltipTrigger>
        <TooltipPopup side="right">{uiText("Sidebar options")}</TooltipPopup>
      </Tooltip>
      <MenuPopup align="end" side="bottom">
        <MenuGroup>
          <div className="px-2 py-1 sm:text-xs font-medium text-muted-foreground">
            {uiText("Group by")}
          </div>
          <MenuRadioGroup
            value={grouping}
            onValueChange={(value) => onGroupingChange(value as SidebarGrouping)}
          >
            <MenuRadioItem value="category">{uiText("By category")}</MenuRadioItem>
            <MenuRadioItem value="project">{uiText("By project")}</MenuRadioItem>
            <MenuRadioItem value="model">{uiText("By model")}</MenuRadioItem>
            <MenuRadioItem value="none">{uiText("No grouping (flat list)")}</MenuRadioItem>
          </MenuRadioGroup>
        </MenuGroup>
        {grouping === "none" ? null : (
          <MenuGroup>
            <div className="px-2 pt-2 pb-1 sm:text-xs font-medium text-muted-foreground">
              {uiText("Sort projects")}
            </div>
            <MenuRadioGroup
              value={projectSortOrder}
              onValueChange={(value) => {
                onProjectSortOrderChange(value as SidebarProjectSortOrder);
              }}
            >
              {(
                Object.entries(SIDEBAR_SORT_LABELS) as Array<[SidebarProjectSortOrder, string]>
              ).map(([value, label]) => (
                <MenuRadioItem key={value} value={value}>
                  {label}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuGroup>
        )}
        <MenuGroup>
          <div className="px-2 pt-2 pb-1 sm:text-xs font-medium text-muted-foreground">
            {uiText("Sort threads")}
          </div>
          <MenuRadioGroup
            value={threadSortOrder}
            onValueChange={(value) => {
              onThreadSortOrderChange(value as SidebarThreadSortOrder);
            }}
          >
            {(
              Object.entries(SIDEBAR_THREAD_SORT_LABELS) as Array<[SidebarThreadSortOrder, string]>
            ).map(([value, label]) => (
              <MenuRadioItem key={value} value={value}>
                {label}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
        {grouping === "none" ? null : (
          <MenuGroup>
            <div className="px-2 pt-2 pb-1 text-muted-foreground sm:text-xs font-medium">
              {uiText("Visible threads")}
            </div>
            <div className="px-2 py-1">
              <NumberField
                aria-label={uiText("Visible thread count")}
                className="w-28"
                max={MAX_SIDEBAR_THREAD_PREVIEW_COUNT}
                min={MIN_SIDEBAR_THREAD_PREVIEW_COUNT}
                onValueChange={handleThreadPreviewCountChange}
                size="sm"
                step={1}
                value={threadPreviewCount}
              >
                <NumberFieldGroup>
                  <NumberFieldDecrement
                    aria-label={uiText("Decrease visible thread count")}
                    className="[&_svg]:size-3.5"
                  />
                  <NumberFieldInput
                    aria-label={uiText("Visible thread count")}
                    inputMode="numeric"
                    onKeyDownCapture={(event) => {
                      event.stopPropagation();
                    }}
                  />
                  <NumberFieldIncrement
                    aria-label={uiText("Increase visible thread count")}
                    className="[&_svg]:size-3.5"
                  />
                </NumberFieldGroup>
              </NumberField>
            </div>
          </MenuGroup>
        )}
      </MenuPopup>
    </Menu>
  );
}
function SortableProjectItem({
  projectId,
  disabled = false,
  children,
}: {
  projectId: string;
  disabled?: boolean;
  children: (handleProps: SortableProjectHandleProps) => React.ReactNode;
}) {
  const {
    attributes,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
    isDragging,
    isOver,
  } = useSortable({ id: projectId, disabled });
  return (
    <li
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
      }}
      className={`group/menu-item relative rounded-md ${isDragging ? "z-20 opacity-80" : ""} ${isOver && !isDragging ? "ring-1 ring-inset ring-primary/40" : ""}`}
      data-sidebar="menu-item"
      data-slot="sidebar-menu-item"
    >
      {children({ attributes, listeners, setActivatorNodeRef })}
    </li>
  );
}
interface SidebarProjectsContentProps {
  workbenchInbox: React.ReactNode;
  attachInteraction: ReturnType<typeof useStableCategoryOrder>["attachInteraction"];
  openArchivedHistory: () => void;
  showArm64IntelBuildWarning: boolean;
  arm64IntelBuildWarningDescription: string | null;
  desktopUpdateButtonAction: "download" | "install" | "none";
  desktopUpdateButtonDisabled: boolean;
  desktopUpdateActionPending: boolean;
  handleDesktopUpdateButtonClick: () => void;
  projectSortOrder: SidebarProjectSortOrder;
  threadSortOrder: SidebarThreadSortOrder;
  threadPreviewCount: SidebarThreadPreviewCount;
  updateSettings: typeof updateClientSettings;
  openAddProject: () => void;
  isManualProjectSorting: boolean;
  projectDnDSensors: ReturnType<typeof useSensors>;
  projectCollisionDetection: CollisionDetection;
  handleProjectDragStart: (event: DragStartEvent) => void;
  handleProjectDragEnd: (event: DragEndEvent) => void;
  handleProjectDragCancel: (event: DragCancelEvent) => void;
  handleNewThread: ReturnType<typeof useNewThreadHandler>;
  archiveThread: ReturnType<typeof useThreadActions>["archiveThread"];
  deleteThread: ReturnType<typeof useThreadActions>["deleteThread"];
  markThreadUnread: ReturnType<typeof useThreadActions>["markThreadUnread"];
  sortedProjects: readonly SidebarProjectSnapshot[];
  projectRooms: ReadonlyMap<string, readonly SidebarRoom[]>;
  projectSections: ProjectSections | null;
  categorySections: readonly CategorySection[] | null;
  emptyCategories: readonly ThreadCategory[];
  categorySuggestions?: React.ReactNode;
  sidebarGrouping: SidebarGrouping;
  onSidebarGroupingChange: (grouping: SidebarGrouping) => void;
  expandedThreadListsByProject: ReadonlySet<string>;
  routeThreadKey: string | null;
  openPullRequestsInRightPanel: boolean;
  newThreadShortcutLabel: string | null;
  commandPaletteShortcutLabel: string | null;
  threadJumpLabelByKey: ReadonlyMap<string, string>;
  attachThreadListAutoAnimateRef: (node: HTMLElement | null) => void;
  expandThreadListForProject: (projectKey: string) => void;
  collapseThreadListForProject: (projectKey: string) => void;
  dragInProgressRef: React.RefObject<boolean>;
  suppressProjectClickAfterDragRef: React.RefObject<boolean>;
  suppressProjectClickForContextMenuRef: React.RefObject<boolean>;
  attachProjectListAutoAnimateRef: (node: HTMLElement | null) => void;
  projectsLength: number;
  sidebarProjects: readonly SidebarProjectSnapshot[];
  threadsByProjectKey: Map<string, SidebarThreadSummary[]>;
  activeProjectKey: string | null;
  navigateToThread: (threadRef: ScopedThreadRef) => void;
  handleLocateProject: (projectKey: string, expandAllThreads?: boolean) => void;
  isMobile: boolean;
}
function ProviderProjectSection({
  provider,
  projectCount,
  threadKeys,
  children,
}: {
  provider: string;
  projectCount: number;
  threadKeys: ReadonlySet<string>;
  children: React.ReactNode;
}) {
  const key = providerExpansionKey(provider);
  const expanded = useUiStateStore(
    (state) => state.projectExpandedById[key] ?? ["Codex", "Claude"].includes(provider),
  );
  const setExpanded = useUiStateStore((state) => state.setProjectExpanded);
  return (
    <section className="mb-2" aria-label={uiText("{provider} projects", { provider })}>
      <button
        type="button"
        className="flex w-full items-center gap-1.5 rounded-md px-2 py-2 text-sm font-semibold hover:bg-accent"
        aria-expanded={expanded}
        onClick={() => setExpanded([key], !expanded)}
      >
        <ChevronRightIcon className={cn("size-3.5", expanded && "rotate-90")} />
        <span>{provider}</span>
        <InboxGroupBadge threadKeys={threadKeys} fallbackCount={projectCount} />
      </button>
      {expanded ? (
        <div className="ml-2 border-l border-sidebar-border pl-1">
          {children}
          {projectCount === 0 ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">
              {uiText("No projects or conversation history")}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
function ProjectListSection({
  label,
  projects,
  children,
}: {
  label: string;
  projects: readonly SidebarProjectSnapshot[];
  children: React.ReactNode;
}) {
  const text = useUiText();
  return (
    <section className="mb-2" aria-label={label || undefined}>
      {label ? (
        <div className={cn(SIDEBAR_CAP_CLASS, "mt-2")} data-sidebar-cap="">
          {label}
        </div>
      ) : null}
      {children}
      {projects.length === 0 ? (
        <p className="px-3 py-2 text-xs text-muted-foreground">{text("No projects yet")}</p>
      ) : null}
    </section>
  );
}
function MoreProjectsSection({
  projects,
  routeThreadKey,
  children,
}: {
  projects: readonly SidebarProjectSnapshot[];
  routeThreadKey: string | null;
  children: React.ReactNode;
}) {
  const stored = useUiStateStore((state) => state.projectExpandedById[MORE_PROJECTS_EXPANSION_KEY]);
  const setExpanded = useUiStateStore((state) => state.setProjectExpanded);
  // A thread opened from search or a link must not hide inside a collapsed section.
  const holdsActiveThread =
    routeThreadKey !== null &&
    projects.some((project) => project.providerThreadKeys?.has(routeThreadKey));
  const expanded = stored ?? holdsActiveThread;
  return (
    <section className="mb-2" aria-label={uiText("More projects")}>
      <button
        type="button"
        className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium text-sidebar-muted-foreground hover:bg-accent"
        aria-expanded={expanded}
        onClick={() => setExpanded([MORE_PROJECTS_EXPANSION_KEY], !expanded)}
      >
        <ChevronRightIcon className={cn("size-3.5", expanded && "rotate-90")} />
        <span>{uiText("More projects ({count})", { count: projects.length })}</span>
      </button>
      {expanded ? children : null}
    </section>
  );
}
/**
 * One virtual row per category. Each row lists threads from any project; the underlying
 * projects, workspaces and thread ids are untouched.
 */
function buildCategorySections(
  projects: readonly SidebarProjectSnapshot[],
  threads: readonly SidebarThreadSummary[],
  parentByKey: ReadonlyMap<string, SidebarThreadSummary>,
  overrides: Readonly<Record<string, string>>,
  settings: SidebarCategorySettings,
  categories: readonly ThreadCategory[],
  groups: readonly string[],
  auto: AutoCategoryAssignments,
  projectNameOf: (thread: SidebarThreadSummary) => string | undefined,
): CategorySection[] {
  const threadByKey = new Map(
    threads.map(
      (thread) =>
        [scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)), thread] as const,
    ),
  );
  const rootOf = (thread: SidebarThreadSummary) => {
    let root = thread;
    for (let depth = 0; depth < 8; depth++) {
      const parent = parentByKey.get(subtaskThreadKey(root));
      if (!parent) break;
      root = parent;
    }
    return root;
  };
  const buckets = new Map<
    string,
    {
      base: SidebarProjectSnapshot;
      keys: Set<string>;
      members: Map<string, SidebarProjectSnapshot["memberProjects"][number]>;
      refs: Map<string, SidebarProjectSnapshot["memberProjectRefs"][number]>;
    }
  >();
  const projectNameByThreadKey = new Map<string, string>();
  for (const project of projects)
    for (const key of project.providerThreadKeys ?? [])
      projectNameByThreadKey.set(key, project.displayName);
  for (const project of projects) {
    for (const key of project.providerThreadKeys ?? []) {
      const thread = threadByKey.get(key);
      if (!thread) continue;
      // Subtasks follow their root conversation, so a thread tree never splits.
      const root = rootOf(thread);
      const rootKey = scopedThreadKey(scopeThreadRef(root.environmentId, root.id));
      const category = resolveThreadCategory(
        overrides,
        rootKey,
        {
          title: root.title,
          projectName: projectNameByThreadKey.get(rootKey) ?? project.displayName,
          folderName: projectNameOf(root),
        },
        settings,
        categories,
        auto,
      );
      let bucket = buckets.get(category);
      if (!bucket) {
        bucket = { base: project, keys: new Set(), members: new Map(), refs: new Map() };
        buckets.set(category, bucket);
      }
      bucket.keys.add(key);
      for (const member of project.memberProjects)
        bucket.members.set(member.physicalProjectKey, member);
      for (const ref of project.memberProjectRefs) bucket.refs.set(JSON.stringify(ref), ref);
    }
  }
  return groups.flatMap((group) => {
    const rows = categories
      .filter((category) => (category.group ?? "") === group)
      .flatMap((category) => {
        const bucket = buckets.get(category.id);
        if (!bucket) return [];
        const projectKey = `${CATEGORY_PROJECT_KEY_PREFIX}${category.id}`;
        return [
          {
            ...bucket.base,
            projectKey,
            sourceProjectKey: projectKey,
            displayName: category.label,
            providerLabel: PROJECT_FIRST_LABEL,
            providerThreadKeys: bucket.keys,
            memberProjects: [...bucket.members.values()],
            memberProjectRefs: [...bucket.refs.values()],
            groupedProjectCount: bucket.members.size,
            pinned: false,
          } satisfies SidebarProjectSnapshot,
        ];
      });
    return rows.length ? [{ group, projects: rows }] : [];
  });
}
// The folder-less home is stored under its English name; it is no project of its own, so its
// tag stays grey and takes no colour.
const isNoProjectLabel = (label: string) => label === "No project";
const SidebarProjectsContent = memo(function SidebarProjectsContent(
  props: SidebarProjectsContentProps,
) {
  const uiText = useUiText();
  const alma = useAlmaLayout();
  const {
    openArchivedHistory,
    workbenchInbox,
    attachInteraction,
    showArm64IntelBuildWarning,
    arm64IntelBuildWarningDescription,
    desktopUpdateButtonAction,
    desktopUpdateButtonDisabled,
    desktopUpdateActionPending,
    handleDesktopUpdateButtonClick,
    projectSortOrder,
    threadSortOrder,
    threadPreviewCount,
    updateSettings,
    openAddProject,
    isManualProjectSorting,
    projectDnDSensors,
    projectCollisionDetection,
    handleProjectDragStart,
    handleProjectDragEnd,
    handleProjectDragCancel,
    handleNewThread,
    archiveThread,
    deleteThread,
    markThreadUnread,
    sortedProjects,
    projectRooms,
    projectSections,
    categorySections,
    emptyCategories,
    categorySuggestions,
    sidebarGrouping,
    onSidebarGroupingChange,
    expandedThreadListsByProject,
    routeThreadKey,
    openPullRequestsInRightPanel,
    newThreadShortcutLabel,
    commandPaletteShortcutLabel,
    threadJumpLabelByKey,
    attachThreadListAutoAnimateRef,
    expandThreadListForProject,
    collapseThreadListForProject,
    dragInProgressRef,
    suppressProjectClickAfterDragRef,
    suppressProjectClickForContextMenuRef,
    attachProjectListAutoAnimateRef,
    projectsLength,
    sidebarProjects,
    threadsByProjectKey,
    activeProjectKey,
    navigateToThread,
    handleLocateProject,
    isMobile,
  } = props;
  const setProjectExpanded = useUiStateStore((state) => state.setProjectExpanded);
  const [introSeen, setIntroSeen] = useLocalStorage(
    "t3code:sidebar-category-intro-seen:v1",
    false,
    Schema.Boolean,
  );
  const handleProjectSortOrderChange = (sortOrder: SidebarProjectSortOrder) => {
    updateSettings({ sidebarProjectSortOrder: sortOrder });
  };
  const handleThreadSortOrderChange = (sortOrder: SidebarThreadSortOrder) => {
    updateSettings({ sidebarThreadSortOrder: sortOrder });
  };
  const handleThreadPreviewCountChange = (count: SidebarThreadPreviewCount) => {
    updateSettings({ sidebarThreadPreviewCount: count });
  };
  const flatRow =
    sidebarGrouping === "none" ? (sortedProjects.find(isFlatThreadsRow) ?? null) : null;
  const {
    rows: nativeRows,
    environmentId: nativeEnvId,
    selectedAddress: activeNativeAddress,
    select: selectNative,
  } = useNativeChatRows();
  const projectNativeRowsMap = new Map<string, NativeChatRow[]>();
  const matchedNativeKeys = new Set<string>();
  if (sidebarGrouping === "project" && nativeEnvId !== null) {
    for (const project of sortedProjects) {
      const matched = nativeRows.filter(
        (row) =>
          row.projectId !== null &&
          project.memberProjects.some(
            (member) => member.environmentId === nativeEnvId && member.id === row.projectId,
          ),
      );
      if (matched.length > 0) {
        projectNativeRowsMap.set(project.projectKey, matched);
        for (const row of matched) matchedNativeKeys.add(row.key);
      }
    }
  }
  const standaloneNativeRows =
    flatRow !== null
      ? []
      : sidebarGrouping === "project"
        ? nativeRows.filter((row) => !matchedNativeKeys.has(row.key))
        : nativeRows;
  const renderProjectItem = (project: SidebarProjectSnapshot, dragDisabled: boolean) => {
    const isFlatProject = isFlatThreadsRow(project);
    const projectNativeRows = isFlatProject
      ? nativeRows
      : sidebarGrouping === "project"
        ? (projectNativeRowsMap.get(project.projectKey) ?? [])
        : [];
    return (
      <SortableProjectItem
        key={project.projectKey}
        projectId={project.projectKey}
        disabled={dragDisabled || !isManualProjectSorting}
      >
        {(dragHandleProps) => (
          <SidebarProjectItem
            roomEntries={
              sidebarGrouping === "project"
                ? projectRooms.get(project.sourceProjectKey ?? project.projectKey)
                : undefined
            }
            project={project}
            isThreadListExpanded={expandedThreadListsByProject.has(project.projectKey)}
            activeRouteThreadKey={
              project.providerThreadKeys?.has(routeThreadKey ?? "") ? routeThreadKey : null
            }
            openPullRequestsInRightPanel={openPullRequestsInRightPanel}
            newThreadShortcutLabel={newThreadShortcutLabel}
            handleNewThread={handleNewThread}
            archiveThread={archiveThread}
            deleteThread={deleteThread}
            markThreadUnread={markThreadUnread}
            threadJumpLabelByKey={threadJumpLabelByKey}
            attachThreadListAutoAnimateRef={attachThreadListAutoAnimateRef}
            expandThreadListForProject={expandThreadListForProject}
            collapseThreadListForProject={collapseThreadListForProject}
            dragInProgressRef={dragInProgressRef}
            suppressProjectClickAfterDragRef={suppressProjectClickAfterDragRef}
            suppressProjectClickForContextMenuRef={suppressProjectClickForContextMenuRef}
            isManualProjectSorting={isManualProjectSorting}
            dragHandleProps={!dragDisabled && isManualProjectSorting ? dragHandleProps : null}
            nativeRows={projectNativeRows}
            showNativeProjectLabel={isFlatProject}
            activeNativeAddress={activeNativeAddress}
            onSelectNative={selectNative}
          />
        )}
      </SortableProjectItem>
    );
  };
  return (
    <SidebarContent
      ref={attachInteraction}
      fixedHeader={
        // Lifted above the stage backdrop, whose fade bleeds below the
        // header and would otherwise paint across the search row's outline.
        <SidebarGroup className="z-[1]">
          <SidebarMenu>
            {!alma ? (
              <SidebarMenuItem className="flex items-center">
                <CommandDialogTrigger
                  render={<SidebarMenuButton data-testid="command-palette-trigger" />}
                >
                  <SearchIcon />
                  <span className="flex-1 truncate">{uiText("Search projects, threads…")}</span>
                  {commandPaletteShortcutLabel ? <Kbd>{commandPaletteShortcutLabel}</Kbd> : null}
                </CommandDialogTrigger>
                <SidebarMenuButton
                  size="icon"
                  aria-label={uiText("New thread")}
                  onClick={() => openCommandPalette({ open: "new-thread-in" })}
                >
                  <SquarePenIcon />
                </SidebarMenuButton>
              </SidebarMenuItem>
            ) : null}
            <DailyNotesNavRow />
          </SidebarMenu>
          <CollabRoomsSidebarSection />
        </SidebarGroup>
      }
    >
      {/* Running work and the inline inbox scroll with the list, as in the mockup; the
      header keeps only search, so a long inbox never squeezes the list. */}
      <SidebarGroup data-alma-inbox="">
        {workbenchInbox}
        {categorySuggestions}
        {sidebarGrouping !== "project" ? (
          <ProjectRoomGroups groups={sidebarProjects} byProject={projectRooms} />
        ) : null}
      </SidebarGroup>
      {showArm64IntelBuildWarning && arm64IntelBuildWarningDescription ? (
        <SidebarGroup>
          <Alert variant="warning">
            <TriangleAlertIcon />
            <AlertTitle>{uiText("Intel build on Apple Silicon")}</AlertTitle>
            <AlertDescription>{arm64IntelBuildWarningDescription}</AlertDescription>
            {desktopUpdateButtonAction !== "none" ? (
              <AlertAction>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={desktopUpdateButtonDisabled || desktopUpdateActionPending}
                  onClick={handleDesktopUpdateButtonClick}
                >
                  {desktopUpdateButtonAction === "download"
                    ? uiText("Download ARM build")
                    : uiText("Install ARM build")}
                </Button>
              </AlertAction>
            ) : null}
          </Alert>
        </SidebarGroup>
      ) : null}
      <LocalSecondaryStatus />
      <SidebarGroup data-project-tree={sidebarGrouping === "project" ? "" : undefined}>
        <div className={cn(SIDEBAR_CAP_CLASS, "group/cap justify-between")}>
          <span data-sidebar-cap="">
            {sidebarGrouping === "category"
              ? uiText("Categories")
              : sidebarGrouping === "project"
                ? uiText("Projects")
                : sidebarGrouping === "none"
                  ? uiText("Threads")
                  : uiText("Models / projects")}
          </span>
          {/* Tools appear on hover or focus; touch screens keep them visible. */}
          <div className="flex items-center gap-0.5 opacity-0 transition-opacity duration-150 group-hover/cap:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100 max-sm:opacity-100 motion-reduce:transition-none">
            {categorySections ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={uiText("Collapse all")}
                      onClick={() =>
                        setProjectExpanded(
                          categorySections.flatMap((section) =>
                            section.projects.map((project) => project.projectKey),
                          ),
                          false,
                        )
                      }
                    />
                  }
                >
                  <ChevronsDownUpIcon className="size-3.5" />
                </TooltipTrigger>
                <TooltipPopup side="right">{uiText("Collapse all")}</TooltipPopup>
              </Tooltip>
            ) : null}
            <ProjectSortMenu
              grouping={sidebarGrouping}
              onGroupingChange={onSidebarGroupingChange}
              projectSortOrder={projectSortOrder}
              threadSortOrder={threadSortOrder}
              threadPreviewCount={threadPreviewCount}
              onProjectSortOrderChange={handleProjectSortOrderChange}
              onThreadSortOrderChange={handleThreadSortOrderChange}
              onThreadPreviewCountChange={handleThreadPreviewCountChange}
            />
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={uiText("Add project")}
                    data-testid="sidebar-add-project-trigger"
                    onClick={openAddProject}
                  />
                }
              >
                <FolderPlusIcon className="size-3.5" />
              </TooltipTrigger>
              <TooltipPopup side="right">{uiText("Add project")}</TooltipPopup>
            </Tooltip>
          </div>
        </div>
        <SidebarProjectTools
          openArchivedHistory={openArchivedHistory}
          stickyProjects={
            <StickyProjectsTrigger
              sidebarProjects={sidebarProjects}
              threadsByProjectKey={threadsByProjectKey}
              activeProjectKey={activeProjectKey}
              onSelectThread={navigateToThread}
              onLocateProject={handleLocateProject}
              isMobile={isMobile}
            />
          }
        />
        {standaloneNativeRows.length > 0 ? (
          <SidebarMenuSub
            variant={alma ? "flat" : "nested"}
            className="my-0 w-full overflow-visible"
          >
            {standaloneNativeRows.map((nativeRow) => (
              <SidebarMenuSubItem key={`herdr:${nativeRow.key}`} className="w-full">
                <NativeSidebarRow
                  row={nativeRow}
                  active={activeNativeAddress === nativeRow.terminal.address}
                  showProjectLabel
                  onSelect={(terminal) => selectNative?.(terminal)}
                />
              </SidebarMenuSubItem>
            ))}
          </SidebarMenuSub>
        ) : null}
        <DndContext
          sensors={projectDnDSensors}
          collisionDetection={projectCollisionDetection}
          modifiers={[restrictToVerticalAxis, restrictToFirstScrollableAncestor]}
          onDragStart={handleProjectDragStart}
          onDragEnd={handleProjectDragEnd}
          onDragCancel={handleProjectDragCancel}
        >
          {categorySections ? (
            <div ref={observeSidebarList}>
              {categorySections.map((section) => (
                <ProjectListSection
                  key={section.group}
                  label={
                    section.projects.length === 1 &&
                    section.projects[0]!.displayName === section.group
                      ? ""
                      : section.group
                  }
                  projects={section.projects}
                >
                  <SidebarMenu ref={observeSidebarList}>
                    {section.projects.map((project) => renderProjectItem(project, true))}
                  </SidebarMenu>
                </ProjectListSection>
              ))}
              {emptyCategories.length ? (
                <ul className="py-1" aria-label={uiText("Empty categories")}>
                  {emptyCategories.map((category) => (
                    <li
                      key={category.id}
                      className="text-sidebar-muted-foreground relative flex min-h-7.5 items-center rounded-lg pr-2 pl-5.5 text-ui-body leading-4.5 font-medium"
                    >
                      <span
                        aria-hidden
                        className="absolute top-[11px] left-2 size-2 rounded-sm bg-current/30"
                      />
                      <span className="truncate">{category.label}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {emptyCategories.length > 0 && !introSeen ? (
                <aside className="m-2 space-y-2 rounded-xl border bg-card p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <b>{uiText("Categories grow with you")}</b>
                    <button
                      type="button"
                      onClick={() => setIntroSeen(true)}
                      className="text-muted-foreground"
                    >
                      {uiText("Dismiss")}
                    </button>
                  </div>
                  <p className="text-muted-foreground">
                    {uiText(
                      "New threads are filed by title. Right-click a thread to change its category.",
                    )}
                  </p>
                  <Link
                    to="/settings/threads"
                    hash="sidebar-categories"
                    onClick={() => setIntroSeen(true)}
                    className="text-primary"
                  >
                    {uiText("Sidebar categories")}
                  </Link>
                </aside>
              ) : null}
            </div>
          ) : flatRow ? (
            <div ref={observeSidebarList}>
              <SidebarMenu ref={observeSidebarList}>{renderProjectItem(flatRow, true)}</SidebarMenu>
            </div>
          ) : projectSections ? (
            <>
              {projectSections.pinned.length > 0 ? (
                <ProjectListSection label={uiText("Pinned")} projects={projectSections.pinned}>
                  <SidebarMenu ref={attachProjectListAutoAnimateRef}>
                    {projectSections.pinned.map((project) => renderProjectItem(project, true))}
                  </SidebarMenu>
                </ProjectListSection>
              ) : null}
              <ProjectListSection label={uiText("Latest")} projects={projectSections.recent}>
                <SidebarMenu ref={attachProjectListAutoAnimateRef}>
                  {projectSections.recent.map((project) => renderProjectItem(project, true))}
                </SidebarMenu>
              </ProjectListSection>
              {projectSections.more.length > 0 ? (
                <MoreProjectsSection
                  projects={projectSections.more}
                  routeThreadKey={routeThreadKey}
                >
                  <SidebarMenu>
                    {projectSections.more.map((project) => renderProjectItem(project, true))}
                  </SidebarMenu>
                </MoreProjectsSection>
              ) : null}
            </>
          ) : (
            [
              ...new Set([
                "Codex",
                "Claude",
                ...sortedProjects.map((project) => project.providerLabel ?? uiText("Other")),
              ]),
            ].map((provider) => {
              const providerProjects = sortedProjects.filter(
                (project) => project.providerLabel === provider,
              );
              return (
                <ProviderProjectSection
                  key={provider}
                  provider={provider}
                  projectCount={providerProjects.length}
                  threadKeys={
                    new Set(
                      providerProjects.flatMap((project) => [
                        ...(project.providerThreadKeys ?? []),
                      ]),
                    )
                  }
                >
                  <SidebarMenu ref={attachProjectListAutoAnimateRef}>
                    <SortableContext
                      items={providerProjects.map((project) => project.projectKey)}
                      strategy={verticalListSortingStrategy}
                    >
                      {providerProjects.map((project) => renderProjectItem(project, false))}
                    </SortableContext>
                  </SidebarMenu>
                </ProviderProjectSection>
              );
            })
          )}
        </DndContext>
        {projectsLength === 0 && !categorySections && nativeRows.length === 0 && (
          <div className="px-2 pt-4 text-center text-secondary-label text-xs">
            {uiText("No projects yet")}
          </div>
        )}
      </SidebarGroup>
    </SidebarContent>
  );
});
function clearThreadSelectionOnOutsideMouseDown(event: globalThis.MouseEvent) {
  const selection = useThreadSelectionStore.getState();
  if (
    selection.hasSelection() &&
    shouldClearThreadSelectionOnMouseDown(event.target instanceof HTMLElement ? event.target : null)
  )
    selection.clearSelection();
}
export default function LegacySidebar(props: { routeReveal: SidebarRouteReveal }) {
  const uiText = useUiText();
  const projects = useProjects();
  const {
    settings: categorySettings,
    overrides: categoryOverrides,
    auto: categoryAuto,
    categories,
    groups,
  } = useSidebarCategories();
  // Quiet shells: a streaming thread's ticks re-render only its own row (see
  // SidebarThreadRow), not the whole sidebar with its grouping and categories.
  // Activity order and counts catch up at the thread's next real change.
  const allLiveThreads = useQuietThreadShells();
  // A room's members and workflow worker steps are reached from their cards, not the thread list.
  const primaryEnvId = usePrimaryEnvironmentId();
  const roomSnapshots = useSidebarRoomSnapshots();
  const workflowThreadKeys = useDynamicWorkflowThreadKeys(primaryEnvId);
  const swarmThreadKeys = useSwarmThreadKeys(primaryEnvId);
  const archiveEnvironmentIds = (() => [
    ...new Set(allLiveThreads.map((thread) => thread.environmentId)),
  ])();
  const { snapshots: archivedSnapshots } = useArchivedThreadSnapshots(archiveEnvironmentIds);
  const { sidebarThreads, rooms } = (() => {
    const all = new Map(
      archivedSnapshots.flatMap(({ environmentId, snapshot }) =>
        snapshot.threads.map((thread) => {
          const shell = presentThreadShell(environmentId, thread);
          return [subtaskThreadKey(shell), shell] as const;
        }),
      ),
    );
    // Keep live hidden parents in the map until ancestry filtering completes.
    for (const thread of allLiveThreads) all.set(subtaskThreadKey(thread), thread);
    const shells = [...all.values()];
    const { rooms, roomThreadKeys } = sidebarRoomIndex(roomSnapshots, shells);
    return {
      rooms,
      sidebarThreads: filterSidebarOrchestrationThreads(shells, {
        roomThreadKeys,
        workflowThreadKeys,
        swarmThreadKeys,
      }),
    };
  })();
  const subtaskTree = (() => buildSubtaskTree(sidebarThreads))();
  const projectExpandedById = useUiStateStore((store) => store.projectExpandedById);
  const projectOrder = useUiStateStore((store) => store.projectOrder);
  const reorderProjects = useUiStateStore((store) => store.reorderProjects);
  const navigate = useNavigate();
  const sidebarThreadSortOrder = useClientSettings((s) => s.sidebarThreadSortOrder);
  const sidebarProjectSortOrder = useClientSettings((s) => s.sidebarProjectSortOrder);
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const sidebarThreadPreviewCount = useClientSettings((s) => s.sidebarThreadPreviewCount);
  const updateSettings = updateClientSettings;
  const handleNewThread = useNewThreadHandler();
  const { archiveThread, deleteThread, markThreadUnread } = useThreadActions();
  const { isMobile, setOpenMobile } = useSidebar();
  const routeTarget = useParams({
    strict: false,
    select: (params) => resolveThreadRouteTarget(params),
  });
  const routeDraftThread = useComposerDraftStore((store) =>
    routeTarget?.kind === "draft" ? store.getDraftSession(routeTarget.draftId) : null,
  );
  const routeThreadRef = (() => resolveActiveThreadRouteRef(routeTarget, routeDraftThread))();
  const routeThreadKey = routeThreadRef ? scopedThreadKey(routeThreadRef) : null;
  const routeTerminalOpen = useTerminalUiStateStore((state) =>
    routeThreadRef
      ? selectThreadTerminalUiState(state.terminalUiStateByThreadKey, routeThreadRef).terminalOpen
      : false,
  );
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const openAddProjectCommandPalette = () => openCommandPalette({ open: "add-project" });
  const [expandedThreadListsByProject, setExpandedThreadListsByProject] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const dragInProgressRef = useRef(false);
  const suppressProjectClickAfterDragRef = useRef(false);
  const suppressProjectClickForContextMenuRef = useRef(false);
  const desktopUpdateState = useDesktopUpdateState();
  const [desktopUpdateActionPending, setDesktopUpdateActionPending] = useState(false);
  const clearSelection = useThreadSelectionStore((s) => s.clearSelection);
  const setSelectionAnchor = useThreadSelectionStore((s) => s.setAnchor);
  const platform = navigator.platform;
  const shortcutModifiers = useShortcutModifierState();
  const terminalFocused = useTerminalFocus();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environmentLabelById = (() =>
    new Map(
      environments.map((environment) => [environment.environmentId, environment.label] as const),
    ))();
  const desktopLocalEnvironmentIds = (() =>
    new Set(
      environments
        .filter((environment) => isDesktopLocalConnectionTarget(environment.entry.target))
        .map((environment) => environment.environmentId),
    ))();
  const wslEnvironmentIds = (() =>
    new Set(
      environments
        .filter((environment) => isWslConnectionTarget(environment.entry.target))
        .map((environment) => environment.environmentId),
    ))();
  const orderedProjects = (() => {
    return orderItemsByPreferredIds({
      items: projects,
      preferredIds: projectOrder,
      getId: getProjectOrderKey,
      getPreferenceIds: (project) => [
        getProjectOrderKey(project),
        legacyProjectCwdPreferenceKey(project.workspaceRoot),
      ],
    });
  })();
  const layout = useWorkbenchLayout();
  const storedGrouping = useSidebarGrouping(layout);
  const sidebarGrouping =
    categorySettings.preset === "project" && storedGrouping === "category"
      ? "project"
      : storedGrouping;
  // Only the category view sorts projects into collections; the others list the projects themselves.
  const projectBuildOptions = sidebarProjectBuildOptions(sidebarGrouping);
  // Build a mapping from physical project key → logical project key for
  // cross-environment grouping.  Projects that share a repositoryIdentity
  // canonicalKey are treated as one logical project in the sidebar.
  const physicalToLogicalKey = (() => {
    return buildPhysicalToLogicalProjectKeyMap({
      projects: orderedProjects,
      ...projectBuildOptions,
      legacyCategoryRules: categorySettings.legacyRules,
      settings: projectGroupingSettings,
      primaryEnvironmentId,
    });
  })();
  const projectPhysicalKeyByScopedRef = (() =>
    new Map(
      orderedProjects.map((project) => [
        scopedProjectKey(scopeProjectRef(project.environmentId, project.id)),
        derivePhysicalProjectKey(project),
      ]),
    ))();
  const sidebarProjects = (() => {
    return buildSidebarProjectSnapshots({
      projects: orderedProjects,
      ...projectBuildOptions,
      legacyCategoryRules: categorySettings.legacyRules,
      settings: projectGroupingSettings,
      primaryEnvironmentId,
      resolveEnvironmentLabel: (environmentId) => environmentLabelById.get(environmentId) ?? null,
      isDesktopLocalEnvironment: (environmentId) => desktopLocalEnvironmentIds.has(environmentId),
      isWslEnvironment: (environmentId) => wslEnvironmentIds.has(environmentId),
    }).map((project) =>
      projectBuildOptions.groupScratchProjects && isNoProjectLabel(project.displayName)
        ? { ...project, displayName: uiText("No project") }
        : project,
    );
  })();
  const sidebarProjectByKey = (() =>
    new Map(sidebarProjects.map((project) => [project.projectKey, project] as const)))();
  const sidebarThreadByKey = (() =>
    new Map(
      sidebarThreads.map(
        (thread) =>
          [scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)), thread] as const,
      ),
    ))();
  // Group threads by logical project key so all threads from grouped projects
  // are displayed together.
  const threadsByProjectKey = (() => {
    const next = new Map<string, SidebarThreadSummary[]>();
    for (const thread of sidebarThreads) {
      const physicalKey =
        projectPhysicalKeyByScopedRef.get(
          scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId)),
        ) ?? scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId));
      const logicalKey = physicalToLogicalKey.get(physicalKey) ?? physicalKey;
      const existing = next.get(logicalKey);
      if (existing) {
        existing.push(thread);
      } else {
        next.set(logicalKey, [thread]);
      }
    }
    return next;
  })();
  const getCurrentSidebarShortcutContext = () => ({
    terminalFocus: isTerminalFocused(),
    terminalOpen: routeTerminalOpen,
    modelPickerOpen: isModelPickerOpen(),
  });
  const newThreadShortcutLabelOptions = (() => ({
    platform,
    context: {
      terminalFocus: false,
      terminalOpen: false,
    },
  }))();
  const newThreadShortcutLabel =
    shortcutLabelForCommand(keybindings, "chat.newLocal", newThreadShortcutLabelOptions) ??
    shortcutLabelForCommand(keybindings, "chat.new", newThreadShortcutLabelOptions);
  const navigateToThread = (threadRef: ScopedThreadRef) => {
    if (useThreadSelectionStore.getState().selectedThreadKeys.size > 0) {
      clearSelection();
    }
    setSelectionAnchor(scopedThreadKey(threadRef));
    if (isMobile) {
      setOpenMobile(false);
    }
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    });
  };
  const projectDnDSensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
  );
  const projectCollisionDetection: CollisionDetection = (args) => {
    const pointerCollisions = pointerWithin(args);
    if (pointerCollisions.length > 0) {
      return pointerCollisions;
    }
    return closestCorners(args);
  };
  const handleProjectDragEnd = (event: DragEndEvent) => {
    if (sidebarProjectSortOrder !== "manual") {
      dragInProgressRef.current = false;
      return;
    }
    dragInProgressRef.current = false;
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const providerGroup = (id: string | number) => {
      try {
        const decoded = JSON.parse(String(id));
        return decoded[0] === "provider-project" ? decoded[1] : null;
      } catch {
        return null;
      }
    };
    if (providerGroup(active.id) !== providerGroup(over.id)) return;
    const sourceKey = (id: string | number) => {
      try {
        const decoded = JSON.parse(String(id));
        return decoded[0] === "provider-project" ? decoded[2] : id;
      } catch {
        return id;
      }
    };
    const activeProject = sidebarProjects.find(
      (project) => project.projectKey === sourceKey(active.id),
    );
    const overProject = sidebarProjects.find(
      (project) => project.projectKey === sourceKey(over.id),
    );
    if (!activeProject || !overProject) return;
    const activeMemberKeys = activeProject.memberProjects.map(
      (member) => member.physicalProjectKey,
    );
    const overMemberKeys = overProject.memberProjects.map((member) => member.physicalProjectKey);
    reorderProjects(orderedProjects.map(getProjectOrderKey), activeMemberKeys, overMemberKeys);
  };
  const handleProjectDragStart = (_event: DragStartEvent) => {
    if (sidebarProjectSortOrder !== "manual") {
      return;
    }
    dragInProgressRef.current = true;
    suppressProjectClickAfterDragRef.current = true;
  };
  const handleProjectDragCancel = (_event: DragCancelEvent) => {
    dragInProgressRef.current = false;
  };
  const attachProjectListAutoAnimateRef = observeSidebarList;
  const attachThreadListAutoAnimateRef = observeSidebarList;
  const visibleThreads = (() => subtaskTree.roots)();
  const ungroupedSortedProjects = (() => {
    const sortableProjects = sidebarProjects.map((project) => ({
      ...project,
      id: project.projectKey,
    }));
    const sortableThreads = visibleThreads.map((thread) => {
      const physicalKey =
        projectPhysicalKeyByScopedRef.get(
          scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId)),
        ) ?? scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId));
      return {
        ...thread,
        projectId: (physicalToLogicalKey.get(physicalKey) ?? physicalKey) as ProjectId,
      };
    });
    return sortProjectsForSidebar(
      sortableProjects,
      sortableThreads,
      sidebarProjectSortOrder,
    ).flatMap((project) => {
      const resolvedProject = sidebarProjectByKey.get(project.id);
      return resolvedProject ? [resolvedProject] : [];
    });
  })();
  const openArchivedHistory = () => {
    void navigate({ to: "/settings/archived" });
  };
  // Group labels depend on settings; quota/status probes must not rebuild the archived sidebar.
  const providerConfigs = useAtomValue(environmentPresentations.serverConfigsAtom);
  const placements = useThreadPlacementStore((state) => state.placements);
  const providerSortedProjects = (() =>
    groupSidebarWithSubtasks(
      ungroupedSortedProjects,
      sidebarThreads,
      providerConfigs,
      placements,
      categorySettings.legacyRules,
    ))();
  const projectRooms = roomsByProject(rooms, ungroupedSortedProjects);
  const pinnedProjects = usePinnedProjects();
  const isManualProjectSorting = sidebarProjectSortOrder === "manual";
  // Project rows only age out by the clock, so a slow tick is enough to move one into "more".
  const [now, setNow] = useState(() => Date.now());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Refresh time-based project grouping with the browser clock while the sidebar is mounted.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 10 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);
  const projectSections: ProjectSections | null = (() => {
    if (sidebarGrouping === "model") return null;
    const merged = mergeSnapshotsByProject(providerSortedProjects);
    const activityByThreadKey = new Map<string, number>();
    // The same clock the thread rows show ("20天"): the latest user message.
    for (const thread of sidebarThreads) {
      const timestamp = getThreadSortTimestamp(thread, "updated_at");
      if (Number.isFinite(timestamp))
        activityByThreadKey.set(
          scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
          timestamp,
        );
    }
    const lastActivityByKey = new Map(
      merged.map((project) => {
        let latest = latestRoomActivity(
          projectRooms.get(project.sourceProjectKey ?? project.projectKey),
        );
        for (const key of project.providerThreadKeys ?? [])
          latest = Math.max(latest, activityByThreadKey.get(key) ?? 0);
        return [project.projectKey, latest] as const;
      }),
    );
    return partitionProjects({
      projects: merged,
      pinned: pinnedProjects,
      lastActivityByKey,
      now,
      sortByActivity: !isManualProjectSorting,
    });
  })();
  const threadProjectName = threadProjectNames(orderedProjects);
  const categoryVisits = useUiStateStore((state) => state.threadLastVisitedAtById);
  const categoryAcknowledged = useWorkbenchInboxStore((state) => state.acknowledgedErrors);
  const unsortedCategorySections: readonly CategorySection[] | null =
    sidebarGrouping === "category" && projectSections
      ? buildCategorySections(
          [...projectSections.pinned, ...projectSections.recent, ...projectSections.more],
          sidebarThreads,
          subtaskTree.parentByKey,
          categoryOverrides,
          categorySettings,
          categories,
          groups,
          categoryAuto,
          threadProjectName,
        )
      : null;
  const categoryOrder = useStableCategoryOrder(
    unsortedCategorySections &&
      categorySettings.legacyRules &&
      categorySettings.preset === "general"
      ? sortCategorySections(
          unsortedCategorySections,
          sidebarThreads,
          pinnedProjects,
          categoryAcknowledged,
          categoryVisits,
        )
      : null,
  );
  const categorySections = categoryOrder.sections ?? unsortedCategorySections;
  const occupied = new Set(
    categorySections?.flatMap((section) => section.projects.map((project) => project.projectKey)),
  );
  const emptyCategories =
    categorySections && !(categorySettings.legacyRules && categorySettings.preset === "general")
      ? categories.filter(
          (category) => !occupied.has(`${CATEGORY_PROJECT_KEY_PREFIX}${category.id}`),
        )
      : [];
  const unsortedKeys = categorySections
    ?.flatMap((section) => section.projects)
    .find(
      (project) => project.projectKey === `${CATEGORY_PROJECT_KEY_PREFIX}${UNSORTED_CATEGORY_ID}`,
    )?.providerThreadKeys;
  // Unsorted conversations, without their subtasks, which follow them. Each goes to the model
  // with the folder it runs in and its agent.
  const unsortedCandidates: AutoFileCandidate[] = visibleThreads.flatMap((thread) => {
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    if (
      thread.archivedAt ||
      thread.deletedAt ||
      !unsortedKeys?.has(key) ||
      subtaskTree.parentByKey.has(subtaskThreadKey(thread))
    )
      return [];
    const project = threadProjectName(thread);
    return [
      {
        key,
        title: thread.title,
        agent: thread.providerInstanceId,
        ...(project ? { project } : {}),
      },
    ];
  });
  const filingCategories = categories.filter((category) => category.id !== UNSORTED_CATEGORY_ID);
  useAutoThreadCategories({
    enabled:
      categorySettings.suggestions &&
      categorySettings.preset !== "project" &&
      categorySections !== null,
    candidates: unsortedCandidates,
    categories: filingCategories,
    modelSelection: categorySettings.suggestionModel,
  });
  const categorySuggestions =
    categorySettings.suggestions && categorySections ? (
      <ThreadCategorySuggestions
        candidates={unsortedCandidates}
        categories={filingCategories}
        modelSelection={categorySettings.suggestionModel}
      />
    ) : null;
  const flatThreadsRow =
    sidebarGrouping === "none" && projectSections
      ? buildFlatThreadsRow(
          [...projectSections.pinned, ...projectSections.recent, ...projectSections.more],
          uiText("Threads"),
        )
      : null;
  const sortedProjects = categorySections
    ? categorySections.flatMap((section) => section.projects)
    : flatThreadsRow
      ? [flatThreadsRow]
      : projectSections
        ? [...projectSections.pinned, ...projectSections.recent, ...projectSections.more]
        : providerSortedProjects;
  const threadProviderLabels = projectSections
    ? new Map(
        sidebarThreads.map((thread) => {
          const instanceId = thread.modelSelection.instanceId;
          const instance = providerConfigs.get(thread.environmentId)?.settings.providerInstances[
            instanceId
          ];
          const label = threadProviderLabel(providerConfigs, thread);
          return [
            scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
            {
              label: [label, instance?.displayName, thread.modelSelection.model]
                .filter((value, index, values) => value && values.indexOf(value) === index)
                .join(" \u00B7 "),
              driverKind: instance?.driver ?? ProviderDriverKind.make(instanceId),
              displayName: instance?.displayName ?? label,
            },
          ] as const;
        }),
      )
    : null;
  const threadProjectNameLabels =
    sidebarGrouping === "category" || sidebarGrouping === "none"
      ? threadProjectLabels(sidebarThreads, threadProjectName)
      : null;
  const projectColorSlots = useProjectColorSlots(
    threadProjectNameLabels
      ? [...threadProjectNameLabels.values()]
          .filter((entry) => !isNoProjectLabel(entry.label))
          .map((entry) => entry.projectKey)
      : [],
  );
  const threadProjectTagMap = (() => {
    if (!threadProjectNameLabels) return null;
    const alignEnd = sidebarGrouping === "none";
    const colorsByProject = new Map<string, ProjectTagColors | null>();
    return new Map<string, ThreadProjectTag>(
      [...threadProjectNameLabels].map(([threadKey, entry]) => {
        if (isNoProjectLabel(entry.label))
          return [threadKey, { label: uiText("No project"), colors: null, alignEnd }];
        if (!colorsByProject.has(entry.projectKey)) {
          const slot = projectColorSlots[entry.projectKey];
          colorsByProject.set(entry.projectKey, slot === undefined ? null : projectTagColors(slot));
        }
        return [
          threadKey,
          { label: entry.label, colors: colorsByProject.get(entry.projectKey)!, alignEnd },
        ];
      }),
    );
  })();
  const acknowledgedErrors = useWorkbenchInboxStore((state) => state.acknowledgedErrors);
  const visibleSidebarThreadKeys = (() =>
    sortedProjects.flatMap((project) => {
      if (
        project.providerLabel &&
        !isProjectFirst(project) &&
        !(
          projectExpandedById[providerExpansionKey(project.providerLabel)] ??
          ["Codex", "Claude"].includes(project.providerLabel)
        )
      )
        return [];
      const projectThreads = prioritizeUserThreads(
        sortThreads(
          (project.providerThreadKeys
            ? sidebarThreads
            : (threadsByProjectKey.get(project.sourceProjectKey ?? project.projectKey) ?? [])
          ).filter(
            (thread) =>
              project.providerThreadKeys?.has(
                scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
              ) ?? thread.archivedAt === null,
          ),
          sidebarThreadSortOrder,
        ).filter((thread) => !subtaskTree.parentByKey.has(subtaskThreadKey(thread))),
      );
      const isFlatList = isFlatThreadsRow(project);
      const threadPreviewLimit = isFlatList ? FLAT_THREAD_PREVIEW_COUNT : sidebarThreadPreviewCount;
      const projectExpanded = isFlatList
        ? true
        : project.providerLabel
          ? (projectExpandedById[project.projectKey] ?? false)
          : resolveProjectExpanded(projectExpandedById, projectExpansionPreferenceKeys(project));
      const activeThreadKey = routeThreadKey ?? undefined;
      const pinnedCollapsedThread =
        !projectExpanded && activeThreadKey
          ? (projectThreads.find(
              (thread) =>
                scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)) ===
                activeThreadKey,
            ) ?? null)
          : null;
      const shouldShowThreadPanel = projectExpanded || pinnedCollapsedThread !== null;
      if (!shouldShowThreadPanel) {
        return [];
      }
      const isThreadListExpanded = expandedThreadListsByProject.has(project.projectKey);
      const hasOverflowingThreads = projectThreads.some(
        (thread, index) =>
          index >= threadPreviewLimit &&
          scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)) !== activeThreadKey,
      );
      const previewThreads =
        isThreadListExpanded || !hasOverflowingThreads
          ? projectThreads
          : sidebarPreviewThreads(
              projectThreads,
              threadPreviewLimit,
              acknowledgedErrors,
              routeThreadKey,
            );
      const renderedThreads = pinnedCollapsedThread ? [pinnedCollapsedThread] : previewThreads;
      return renderedThreads.map((thread) =>
        scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      );
    }))();
  const threadJumpCommandByKey = (() => {
    const mapping = new Map<string, NonNullable<ReturnType<typeof threadJumpCommandForIndex>>>();
    for (const [visibleThreadIndex, threadKey] of visibleSidebarThreadKeys.entries()) {
      const jumpCommand = threadJumpCommandForIndex(visibleThreadIndex);
      if (!jumpCommand) {
        return mapping;
      }
      mapping.set(threadKey, jumpCommand);
    }
    return mapping;
  })();
  const threadJumpThreadKeys = (() => [...threadJumpCommandByKey.keys()])();
  const sidebarShortcutContext = {
    terminalFocus: terminalFocused,
    terminalOpen: routeTerminalOpen,
    modelPickerOpen: isModelPickerOpen(),
  };
  const threadJumpLabelByKey = (() =>
    buildThreadJumpLabelMap({
      keybindings,
      platform,
      terminalOpen: sidebarShortcutContext.terminalOpen,
      threadJumpCommandByKey,
    }))();
  const shouldShowThreadJumpHintsNow = shouldShowThreadJumpHintsForModifiers(
    shortcutModifiers,
    keybindings,
    {
      platform,
      context: sidebarShortcutContext,
    },
  );
  const showThreadJumpHints = useThreadJumpHintsVisible(shouldShowThreadJumpHintsNow);
  const visibleThreadJumpLabelByKey = showThreadJumpHints
    ? threadJumpLabelByKey
    : EMPTY_THREAD_JUMP_LABELS;
  const orderedSidebarThreadKeys = visibleSidebarThreadKeys;
  const prewarmedSidebarThreadKeys = (() =>
    getSidebarThreadIdsToPrewarm(visibleSidebarThreadKeys))();
  const prewarmedSidebarThreadRefs = (() =>
    prewarmedSidebarThreadKeys.flatMap((threadKey) => {
      const ref = parseScopedThreadKey(threadKey);
      return ref ? [ref] : [];
    }))();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Bind global thread-navigation shortcuts to the visible sidebar order.
  useEffect(() => {
    const onWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      const shortcutContext = getCurrentSidebarShortcutContext();
      if (event.defaultPrevented || event.repeat || isCommandPaletteOpen() || isModelPickerOpen()) {
        return;
      }
      const command = resolveShortcutCommand(event, keybindings, {
        platform,
        context: shortcutContext,
      });
      const traversalDirection = threadTraversalDirectionFromCommand(command);
      if (traversalDirection !== null) {
        const targetThreadKey = resolveAdjacentThreadId({
          threadIds: orderedSidebarThreadKeys,
          currentThreadId: routeThreadKey,
          direction: traversalDirection,
        });
        if (!targetThreadKey) {
          return;
        }
        const targetThread = sidebarThreadByKey.get(targetThreadKey);
        if (!targetThread) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        navigateToThread(scopeThreadRef(targetThread.environmentId, targetThread.id));
        return;
      }
      const jumpIndex = threadJumpIndexFromCommand(command ?? "");
      if (jumpIndex === null) {
        return;
      }
      const targetThreadKey = threadJumpThreadKeys[jumpIndex];
      if (!targetThreadKey) {
        return;
      }
      const targetThread = sidebarThreadByKey.get(targetThreadKey);
      if (!targetThread) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      navigateToThread(scopeThreadRef(targetThread.environmentId, targetThread.id));
    };
    window.addEventListener("keydown", onWindowKeyDown);
    return () => {
      window.removeEventListener("keydown", onWindowKeyDown);
    };
  }, [
    getCurrentSidebarShortcutContext,
    keybindings,
    navigateToThread,
    orderedSidebarThreadKeys,
    platform,
    routeThreadKey,
    sidebarThreadByKey,
    threadJumpThreadKeys,
  ]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Clear sidebar selection when a browser mouse event occurs outside it.
  useEffect(() => {
    window.addEventListener("mousedown", clearThreadSelectionOnOutsideMouseDown);
    return () => window.removeEventListener("mousedown", clearThreadSelectionOnOutsideMouseDown);
  }, []);
  const desktopUpdateButtonDisabled = isDesktopUpdateButtonDisabled(desktopUpdateState);
  const desktopUpdateButtonAction = desktopUpdateState
    ? resolveDesktopUpdateButtonAction(desktopUpdateState)
    : "none";
  const showArm64IntelBuildWarning =
    isElectron && shouldShowArm64IntelBuildWarning(desktopUpdateState);
  const arm64IntelBuildWarningDescription =
    desktopUpdateState && showArm64IntelBuildWarning
      ? getArm64IntelBuildWarningDescription(desktopUpdateState)
      : null;
  const commandPaletteShortcutLabel = isMobile
    ? null
    : shortcutLabelForCommand(keybindings, "commandPalette.toggle", newThreadShortcutLabelOptions);
  const handleDesktopUpdateButtonClick = async () => {
    const bridge = window.desktopBridge;
    if (!bridge || !desktopUpdateState) return;
    if (
      desktopUpdateButtonDisabled ||
      desktopUpdateButtonAction === "none" ||
      desktopUpdateActionPending
    ) {
      return;
    }
    setDesktopUpdateActionPending(true);
    void updateAndRestartLocal(bridge, desktopUpdateState, {
      confirm: (message) => ensureLocalApi().dialogs.confirm(message),
    }).finally(() => setDesktopUpdateActionPending(false));
  };
  const expandThreadListForProject = (projectKey: string) => {
    setExpandedThreadListsByProject((current) => {
      if (current.has(projectKey)) return current;
      const next = new Set(current);
      next.add(projectKey);
      return next;
    });
  };
  const collapseThreadListForProject = (projectKey: string) => {
    setExpandedThreadListsByProject((current) => {
      if (!current.has(projectKey)) return current;
      const next = new Set(current);
      next.delete(projectKey);
      return next;
    });
  };
  const setProjectExpanded = useUiStateStore((state) => state.setProjectExpanded);
  const activeProjectKey = (() => {
    if (!routeThreadRef) return null;
    const targetThread = sidebarThreads.find(
      (t) => t.environmentId === routeThreadRef.environmentId && t.id === routeThreadRef.threadId,
    );
    if (!targetThread) return null;
    const project = sidebarProjects.find(
      (p) =>
        p.memberProjectRefs?.some(
          (ref) =>
            ref.environmentId === targetThread.environmentId &&
            ref.projectId === targetThread.projectId,
        ) ||
        (p.environmentId === targetThread.environmentId && p.id === targetThread.projectId),
    );
    return project?.projectKey ?? null;
  })();
  // Jumping to a project from search (or elsewhere) asks the sidebar to show it: open its row, and
  // the "more projects" section when it sits there. The request is consumed so a repeat works too.
  const requestedScopeKey = useUiStateStore((state) => state.sidebarProjectScopeKeys[0] ?? null);
  const setSidebarProjectScopeKey = useUiStateStore((state) => state.setSidebarProjectScopeKeys);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reveal requests from search synchronize the sidebar with an external navigation store.
  useEffect(() => {
    if (requestedScopeKey === null) return;
    const resolvedKey = resolveSidebarProjectScopeKey({
      groups: sidebarProjects,
      key: requestedScopeKey,
      settings: projectGroupingSettings,
    });
    const targets = sortedProjects.filter(
      (project) => (project.sourceProjectKey ?? project.projectKey) === resolvedKey,
    );
    if (targets.length > 0) {
      setProjectExpanded(
        [
          ...(projectSections?.more.some((project) => targets.includes(project))
            ? [MORE_PROJECTS_EXPANSION_KEY]
            : []),
          ...targets.flatMap((project) => [
            project.projectKey,
            ...(project.providerLabel && !isProjectFirst(project)
              ? [providerExpansionKey(project.providerLabel)]
              : []),
          ]),
        ],
        true,
      );
      setTimeout(() => {
        scrollSidebarRowNearest(
          document.querySelector(
            `[data-project-item="${globalThis.CSS.escape(targets[0]!.projectKey)}"]`,
          ),
        );
      }, 50);
    }
    setSidebarProjectScopeKey([]);
  }, [
    requestedScopeKey,
    sidebarProjects,
    projectGroupingSettings,
    sortedProjects,
    projectSections,
    setProjectExpanded,
    setSidebarProjectScopeKey,
  ]);
  const navigateFromOverview = (threadRef: ScopedThreadRef) => {
    const key = scopedThreadKey(threadRef);
    markSidebarOverviewNavigation(props.routeReveal, key);
    const category = categorySections
      ?.flatMap((section) => section.projects)
      .find((project) => project.providerThreadKeys?.has(key));
    if (category) {
      setProjectExpanded(
        categorySections!
          .flatMap((section) => section.projects)
          .filter((project) => project.projectKey !== category.projectKey)
          .map((project) => project.projectKey),
        false,
      );
      setProjectExpanded([category.projectKey], true);
    }
    navigateToThread(threadRef);
  };
  const routeReveal = props.routeReveal;
  const revealActiveRow = useActiveRowReveal(routeReveal, routeThreadKey);
  const mountRevealOwed = useRef(true);
  const routeRowRendered =
    routeThreadKey !== null && visibleSidebarThreadKeys.includes(routeThreadKey);
  const revealRouteRow = useStableCallback(() => {
    const pendingKey = pendingSidebarRouteReveal(routeReveal, routeThreadKey);
    if (pendingKey === null && (!mountRevealOwed.current || routeThreadKey === null)) return;
    const activeRow = document.querySelector(
      '[data-sidebar="content"] [data-thread-item] [data-active="true"]',
    );
    if (!activeRow) return;
    completeSidebarRouteReveal(routeReveal);
    mountRevealOwed.current = false;
    if (routeReveal.overviewKey !== routeThreadKey) scrollSidebarRowNearest(activeRow);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Scroll the route row only after its DOM has mounted.
  useEffect(revealRouteRow, [revealRouteRow, routeThreadKey, routeRowRendered]);
  const handleLocateProject = (projectKey: string, expandAllThreads = false) => {
    {
      const targetProject = sidebarProjects.find((p) => p.projectKey === projectKey);
      if (targetProject) {
        setProjectExpanded(
          [
            ...projectExpansionPreferenceKeys(targetProject),
            providerExpansionKey(targetProject.providerLabel ?? uiText("Other")),
          ],
          true,
        );
      }
      if (expandAllThreads)
        setExpandedThreadListsByProject((prev) => {
          const next = new Set(prev);
          next.add(projectKey);
          return next;
        });
    }
    setTimeout(() => {
      const el = document.querySelector(
        `[data-project-item="${globalThis.CSS.escape(projectKey)}"]`,
      );
      scrollSidebarRowNearest(el);
    }, 50);
  };
  return (
    <RevealActiveRowContext value={revealActiveRow}>
      {prewarmedSidebarThreadRefs.map((threadRef) => (
        <SidebarThreadDetailPrewarmer key={scopedThreadKey(threadRef)} threadRef={threadRef} />
      ))}
      <SidebarChromeHeader isElectron={isElectron} />
      <SidebarSubtasksContext.Provider value={subtaskTree}>
        <ThreadMoveProvider
          projects={sidebarProjects}
          groups={sortedProjects}
          threads={sidebarThreads}
          revealProject={expandThreadListForProject}
        >
          <ThreadProviderLabelContext.Provider value={threadProviderLabels}>
            <ThreadProjectTagContext.Provider value={threadProjectTagMap}>
              <SidebarProjectsContent
                attachInteraction={categoryOrder.attachInteraction}
                workbenchInbox={
                  <WorkbenchInbox
                    threads={sidebarThreads}
                    projects={providerSortedProjects}
                    activeKey={routeThreadKey}
                    navigate={navigateFromOverview}
                  />
                }
                openArchivedHistory={openArchivedHistory}
                showArm64IntelBuildWarning={showArm64IntelBuildWarning}
                arm64IntelBuildWarningDescription={arm64IntelBuildWarningDescription}
                desktopUpdateButtonAction={desktopUpdateButtonAction}
                desktopUpdateButtonDisabled={desktopUpdateButtonDisabled}
                desktopUpdateActionPending={desktopUpdateActionPending}
                handleDesktopUpdateButtonClick={handleDesktopUpdateButtonClick}
                projectSortOrder={sidebarProjectSortOrder}
                threadSortOrder={sidebarThreadSortOrder}
                threadPreviewCount={sidebarThreadPreviewCount}
                updateSettings={updateSettings}
                openAddProject={openAddProjectCommandPalette}
                isManualProjectSorting={isManualProjectSorting}
                projectDnDSensors={projectDnDSensors}
                projectCollisionDetection={projectCollisionDetection}
                handleProjectDragStart={handleProjectDragStart}
                handleProjectDragEnd={handleProjectDragEnd}
                handleProjectDragCancel={handleProjectDragCancel}
                handleNewThread={handleNewThread}
                archiveThread={archiveThread}
                deleteThread={deleteThread}
                markThreadUnread={markThreadUnread}
                sortedProjects={sortedProjects}
                projectRooms={projectRooms}
                projectSections={projectSections}
                categorySections={categorySections}
                emptyCategories={emptyCategories}
                categorySuggestions={categorySuggestions}
                sidebarGrouping={sidebarGrouping}
                onSidebarGroupingChange={(grouping) => {
                  if (grouping === "category" && categorySettings.preset === "project") {
                    void updateClientSettings({
                      sidebarCategories: { ...categorySettings, preset: "general" },
                    });
                  }
                  setSidebarGrouping(grouping, layout);
                }}
                expandedThreadListsByProject={expandedThreadListsByProject}
                routeThreadKey={routeThreadKey}
                openPullRequestsInRightPanel={routeThreadRef !== null}
                newThreadShortcutLabel={newThreadShortcutLabel}
                commandPaletteShortcutLabel={commandPaletteShortcutLabel}
                threadJumpLabelByKey={visibleThreadJumpLabelByKey}
                attachThreadListAutoAnimateRef={attachThreadListAutoAnimateRef}
                expandThreadListForProject={expandThreadListForProject}
                collapseThreadListForProject={collapseThreadListForProject}
                dragInProgressRef={dragInProgressRef}
                suppressProjectClickAfterDragRef={suppressProjectClickAfterDragRef}
                suppressProjectClickForContextMenuRef={suppressProjectClickForContextMenuRef}
                attachProjectListAutoAnimateRef={attachProjectListAutoAnimateRef}
                projectsLength={projects.length}
                sidebarProjects={sidebarProjects}
                threadsByProjectKey={threadsByProjectKey}
                activeProjectKey={activeProjectKey}
                navigateToThread={navigateToThread}
                handleLocateProject={handleLocateProject}
                isMobile={isMobile}
              />
            </ThreadProjectTagContext.Provider>
          </ThreadProviderLabelContext.Provider>
        </ThreadMoveProvider>
      </SidebarSubtasksContext.Provider>
      <ThreadCategoryPickerDialog />
      <SidebarChromeFooter
        archiveSlot={
          <SidebarArchiveMenuItem
            openArchivedHistory={openArchivedHistory}
            stickyProjects={
              <StickyProjectsTrigger
                sidebarProjects={sidebarProjects}
                threadsByProjectKey={threadsByProjectKey}
                activeProjectKey={activeProjectKey}
                onSelectThread={navigateToThread}
                onLocateProject={handleLocateProject}
                isMobile={isMobile}
              />
            }
          />
        }
      />
    </RevealActiveRowContext>
  );
}
