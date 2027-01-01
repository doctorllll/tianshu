import { uiText } from "~/i18n";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { inferProjectTitleFromPath } from "@t3tools/client-runtime/state/projects";
import type { EnvironmentId } from "@t3tools/contracts";
import { useRef, useState } from "react";
import { newProjectId } from "../../lib/utils";
import { waitForProject } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import type { Project } from "../../types";

export function PocketProjectForm({
  id,
  valid,
  done,
  cancel,
  initial = false,
}: {
  id: EnvironmentId;
  valid: () => boolean;
  done: (project: Project) => void;
  cancel: () => void;
  initial?: boolean;
}) {
  const create = useAtomCommand(projectEnvironment.createNew, { reportFailure: false });
  const add = useAtomCommand(projectEnvironment.create, { reportFailure: false });
  const [existing, setExisting] = useState(initial);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const locked = useRef(false);
  async function accept() {
    const name = input.trim();
    if (locked.current) return;
    if (!valid()) return setIssue(uiText("Connection or permissions changed. Open this again."));
    if (
      !name ||
      /[\u0000-\u001f]/.test(name) ||
      (existing
        ? !name.startsWith("/") || name === "/" || name.split("/").includes("..")
        : name === "." || name === ".." || /[\\/]/.test(name))
    )
      return setIssue(
        existing
          ? uiText("Enter the full folder path on that computer.")
          : uiText("Enter a valid project name without path separators."),
      );
    locked.current = true;
    setBusy(true);
    setIssue("");
    await submitProject(name)
      .catch(() => {
        setIssue(uiText("Refresh the project list before retrying to avoid creating duplicates."));
      })
      .finally(() => {
        locked.current = false;
        setBusy(false);
      });
  }
  async function submitProject(name: string) {
    let projectId;
    if (existing) {
      projectId = newProjectId();
      const result = await add({
        environmentId: id,
        input: {
          projectId,
          title: inferProjectTitleFromPath(name),
          workspaceRoot: name,
          createWorkspaceRootIfMissing: false,
          defaultModelSelection: null,
        },
      });
      if (result._tag === "Failure")
        return setIssue(uiText("Could not import. Check the path, projects and permissions."));
    } else {
      const result = await create({ environmentId: id, input: { name } });
      if (result._tag === "Failure")
        return setIssue(
          uiText("Could not confirm creation. Check your projects, the name and permissions."),
        );
      projectId = result.value.projectId;
    }
    const project = await waitForProject(scopeProjectRef(id, projectId));
    if (!valid() || project.environmentId !== id) throw Error();
    done(project);
  }
  return (
    <div className="space-y-3 rounded-xl border bg-background p-3 text-foreground">
      <div className="flex gap-1">
        {[uiText("New project"), uiText("Import folder")].map((t, i) => (
          <button
            type="button"
            disabled={busy}
            className="min-h-11 flex-1 rounded-lg aria-pressed:bg-muted"
            key={t}
            aria-pressed={existing === !!i}
            onClick={() => {
              setExisting(!!i);
              setInput("");
              setIssue("");
            }}
          >
            {t}
          </button>
        ))}
      </div>
      <label className="block text-sm">
        {existing ? uiText("Existing folder on the selected computer") : uiText("Project name")}
        <input
          className="mt-1 block min-h-11 w-full rounded-lg border bg-background px-3 text-base"
          autoComplete="off"
          disabled={busy}
          maxLength={existing ? 1024 : 90}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            existing ? uiText("Enter the full path, such as /work/notes") : uiText("Enter a name")
          }
        />
      </label>
      <p className="text-xs text-muted-foreground">
        {existing
          ? uiText("Import an existing folder without copying files.")
          : uiText(
              "Save in the default project folder on the selected computer without publishing to a remote repository.",
            )}
      </p>
      {issue && <p role="alert">{issue}</p>}
      <div className="flex gap-3">
        <button type="button" className="min-h-11 px-3" disabled={busy} onClick={cancel}>
          {uiText("Cancel")}
        </button>
        <button
          type="button"
          className="min-h-11 flex-1 rounded-lg bg-primary text-primary-foreground"
          disabled={busy}
          onClick={() => void accept()}
        >
          {busy
            ? uiText("Checking…")
            : existing
              ? uiText("Import and use")
              : uiText("Create and use")}
        </button>
      </div>
    </div>
  );
}
