import { uiText } from "~/i18n";
import { useScratchProject } from "../../hooks/useScratchProject";
import { PocketProjectForm } from "./PocketProjectForm";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { type DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { useHerdr } from "../../herdr/HerdrProvider";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { readProject, useProjects } from "../../state/entities";
import {
  readEnvironment,
  readPrimaryEnvironmentId,
  useEnvironment,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useEnvironmentShellStatus } from "../../state/shell";
import type { Project } from "../../types";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { bindPocketDraft } from "./pocketDraftTransfer";

export let pocketCreateDraft: DraftId | null = null;
export function isPocketStart(search: string) {
  return new URLSearchParams(search).get("pocketStart") === "1";
}

export function usePocketProjects(id: EnvironmentId | null) {
  const env = useEnvironment(id);
  const shell = useEnvironmentShellStatus(id);
  const canRead = useEnvironmentScope(id, AuthOrchestrationReadScope);
  const canCreate = useEnvironmentScope(id, AuthOrchestrationOperateScope);
  const allProjects = useProjects();
  const projects = allProjects
    .filter(
      (project) =>
        project.environmentId === id &&
        project.archivedAt == null &&
        !isScratchProject(project, env?.serverConfig?.scratchWorkspaceRoot ?? null),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const issue =
    !id || env?.connection.phase !== "connected" || !env.serverConfig
      ? uiText("Computer disconnected. Check the private network on the phone and computer.")
      : !canRead || !canCreate
        ? uiText("Check the phone permissions to read projects and start tasks.")
        : shell !== "live"
          ? uiText("Syncing projects on this computer…")
          : !projects.length
            ? uiText("Add a project or switch to a computer with available projects.")
            : "";
  const scratch = allProjects.find(
    (p) =>
      p.environmentId === id &&
      p.archivedAt == null &&
      isScratchProject(p, env?.serverConfig?.scratchWorkspaceRoot),
  );
  const ready =
    !!id &&
    env?.connection.phase === "connected" &&
    !!env.serverConfig &&
    canRead &&
    canCreate &&
    shell === "live";
  return { issue, projects, scratch, ready };
}

export function canOpenPocketProject(project: Project) {
  const id = project.environmentId;
  const env = readEnvironment(id);
  const latest = readProject(scopeProjectRef(id, project.id));
  return (
    readPrimaryEnvironmentId() === id &&
    env?.connection.phase === "connected" &&
    !!env.serverConfig &&
    readEnvironmentScope(id, AuthOrchestrationReadScope) &&
    readEnvironmentScope(id, AuthOrchestrationOperateScope) &&
    latest?.environmentId === id &&
    latest.archivedAt == null &&
    latest.workspaceRoot === project.workspaceRoot &&
    isScratchProject(latest, env.serverConfig.scratchWorkspaceRoot) ===
      isScratchProject(project, env.serverConfig.scratchWorkspaceRoot)
  );
}

// The SDK store already preserves drafts with content. Native text and files live outside it.
export function useKeepPocketDraft() {
  const native = useHerdr();
  return (draftId: DraftId) => {
    const draft = useComposerDraftStore.getState().getComposerDraft(draftId);
    return Boolean(
      native?.drafts.get(draftId) ||
      native?.files.get(draftId)?.length ||
      draft?.modelSelectionExplicit ||
      draft?.prompt,
    );
  };
}

// This entry only resolves the host's project. The normal chat route owns the input and sending.
export function PocketStart() {
  const id = usePrimaryEnvironmentId();
  const available = usePocketProjects(id);
  const { projects, ready } = available;
  const { openScratchProject } = useScratchProject();
  const router = useRouter();
  const open = useNewThreadHandler();
  const keep = useKeepPocketDraft();
  const started = useRef(false);
  const [failure, setFailure] = useState("");

  const query = new URLSearchParams(router.state.location.searchStr);
  const kind = query.get("pocketKind");
  const requested = query.get("pocketProject");
  const wantedEnv = query.get("pocketEnv");
  const [chosen, setChosen] = useState<Project | null>(null);
  const [useTemp, setTemp] = useState(false);
  const preparing = useRef(false);
  const temporary = useTemp || kind === "temp" || kind === "create";
  const project =
    chosen ??
    (temporary
      ? available.scratch
      : requested !== null
        ? projects.find((p) => p.id === requested)
        : kind
          ? undefined
          : projects[0]);
  const issue = !ready
    ? available.issue
    : wantedEnv && wantedEnv !== id
      ? uiText("Computer identity changed. Go back and choose again.")
      : !project && requested !== null
        ? uiText("Project unavailable. Go back and choose another.")
        : !kind && !useTemp
          ? available.issue
          : "";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Resolve the scratch project through the connected host before binding a mobile draft.
  useEffect(() => {
    if (!ready || issue || !id || !temporary || project || preparing.current) return;
    preparing.current = true;
    void openScratchProject(id)
      .then((p) => {
        if (!p)
          setFailure(
            uiText(
              "Temporary conversations are unavailable. Check permissions or choose a project.",
            ),
          );
        else setChosen(p);
      })
      .catch(() =>
        setFailure(uiText("Could not start a temporary conversation. Go back and try again.")),
      );
  }, [id, ready, issue, temporary, project, openScratchProject]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- enter the standard composer once the chosen machine has its project list
  useEffect(() => {
    if (
      issue ||
      !project ||
      started.current ||
      router.state.location.pathname !== "/" ||
      !isPocketStart(router.state.location.searchStr)
    )
      return;
    started.current = true;
    if (!canOpenPocketProject(project)) {
      queueMicrotask(() =>
        setFailure(uiText("The connection or project changed. Reopen the conversation.")),
      );
      return;
    }
    const ref = scopeProjectRef(project.environmentId, project.id);
    const request = new URLSearchParams(router.state.location.searchStr).get("pocketRequest");
    void open(ref, {
      forceNew: true,
      replace: true,
      envMode: "local",
      startFromOrigin: false,
      pocket: true,
      preserveDraft: keep,
      prepareNewDraft(draftId, threadId) {
        pocketCreateDraft = kind === "create" ? draftId : null;
        useComposerDraftStore.getState().setDraftThreadContext(draftId, {
          environmentSelection: "manual",
          loadBalancedEnvironmentId: null,
        });
        bindPocketDraft(request, {
          ...ref,
          draftId,
          threadId,
          valid: () => canOpenPocketProject(project),
        });
      },
    })
      .then((result) => {
        if (!result) setFailure(uiText("Could not open a draft. Check the computer connection."));
      })
      .catch(() =>
        setFailure(uiText("Could not open a draft. Check the connection and local storage.")),
      );
  }, [issue, keep, open, project, router, kind]);

  if (id && ready && !issue && !chosen && !temporary && kind === "import") {
    const destination = id;
    return (
      <SidebarInset className="min-h-0 justify-center overflow-auto scrollbar-gutter-both">
        <div className="px-4">
          <PocketProjectForm
            id={id}
            initial={kind === "import"}
            valid={() =>
              readPrimaryEnvironmentId() === destination &&
              readEnvironmentScope(destination, AuthOrchestrationOperateScope)
            }
            done={setChosen}
            cancel={() => setTemp(true)}
          />
        </div>
      </SidebarInset>
    );
  }
  return (
    <SidebarInset className="min-h-0 items-center justify-center">
      <div className="flex flex-col gap-4 px-6 text-center">
        <p role="status" className="text-sm text-muted-foreground">
          {failure || issue || uiText("Opening conversation…")}
        </p>
        {failure || issue ? (
          <Button variant="outline" onClick={() => window.location.reload()}>
            {uiText("Retry")}
          </Button>
        ) : null}
      </div>
    </SidebarInset>
  );
}
