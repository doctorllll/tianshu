import type { ServerProvider, WorkflowRoleSlot, WorkflowRoleWorkspace } from "@t3tools/contracts";
import { ProviderInstanceId } from "@t3tools/contracts";
import { AlertTriangleIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { useUiText } from "~/i18n/useUiText";
import { defaultEffort, subSessionEffortControl } from "../chat/SubSessionButton";
import {
  defaultSubSessionModel,
  rankSubSessionAgents,
  type SubSessionAgentRank,
} from "../chat/subSessionPrompt";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";

/** Extracts `slot="..."` / `slot='...'` identifiers referenced in a workflow script. */
function extractReferencedSlotIds(script: string): ReadonlySet<string> {
  const referenced = new Set<string>();
  const pattern = /\bslot\s*=\s*["']([^"']+)["']/gu;
  for (const match of script.matchAll(pattern)) {
    const id = match[1]?.trim();
    if (id) referenced.add(id);
  }
  return referenced;
}

const CONCURRENCY_OPTIONS = [1, 2, 3, 4, 6, 8, 12] as const;

const resetPhrase = (
  resetsAt: string | null,
  now: number,
  uiText: ReturnType<typeof useUiText>,
): string | null => {
  const at = resetsAt ? Date.parse(resetsAt) : Number.NaN;
  if (!Number.isFinite(at) || at <= now) return null;
  const hours = Math.round((at - now) / 3_600_000);
  return hours >= 24
    ? uiText("resets in {days} d", { days: Math.round(hours / 24) })
    : uiText("resets in {hours} h", { hours: Math.max(1, hours) });
};

function SlotAgentLabel({
  entry,
  now,
}: {
  readonly entry: SubSessionAgentRank;
  readonly now: number;
}) {
  const uiText = useUiText();
  const reset = resetPhrase(entry.resetsAt, now, uiText);
  return (
    <span className="flex w-full min-w-0 items-center gap-2">
      <span className="truncate">{entry.provider.displayName ?? entry.provider.instanceId}</span>
      {entry.recommended ? (
        <span className="shrink-0 rounded-full bg-success/15 px-1.5 py-px text-2xs text-success">
          {uiText("Recommended")}
        </span>
      ) : null}
      <span className="ml-auto shrink-0 text-muted-foreground text-xs tabular-nums">
        {entry.remaining === null
          ? uiText("No quota reading")
          : reset
            ? uiText("{remaining}% left · {reset}", {
                remaining: Math.round(entry.remaining),
                reset,
              })
            : uiText("{remaining}% left", { remaining: Math.round(entry.remaining) })}
      </span>
    </span>
  );
}

/**
 * Shared editable role-slot list used by WorkflowProposalCards, SavedWorkflowsDialog, and Swarm
 * team proposals so users can swap agents, models, thinking levels, concurrency, and worktrees.
 */
export function RoleSlotEditor({
  providers,
  roles,
  onChange,
  script,
  disabled = false,
  hideConcurrency = false,
  purposePlaceholder,
  addLabel,
  itemLabelPrefix,
}: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly roles: ReadonlyArray<WorkflowRoleSlot>;
  readonly onChange: (next: ReadonlyArray<WorkflowRoleSlot>) => void;
  readonly script?: string;
  readonly disabled?: boolean;
  readonly hideConcurrency?: boolean;
  readonly purposePlaceholder?: string;
  readonly addLabel?: string;
  readonly itemLabelPrefix?: string;
}) {
  const uiText = useUiText();
  const [openedAt] = useState(() => Date.now());
  const ranked = rankSubSessionAgents(providers, openedAt);
  const availableProviders = ranked.map((entry) => entry.provider);

  const referenced = script === undefined ? new Set<string>() : extractReferencedSlotIds(script);
  const declaredIds = new Set(roles.map((r) => r.id));
  const missingSlots = [...referenced].filter((id) => !declaredIds.has(id));

  const patchRole = (index: number, patch: Partial<WorkflowRoleSlot>) => {
    onChange(roles.map((role, idx) => (idx === index ? { ...role, ...patch } : role)));
  };

  const addRole = () => {
    const existingIds = new Set(roles.map((r) => r.id));
    let n = roles.length + 1;
    while (existingIds.has(`worker_${n}`)) n++;
    const best = availableProviders[0] ?? providers[0];
    const instanceId = best?.instanceId ?? ProviderInstanceId.make("claudeAgent");
    const model = defaultSubSessionModel(best);
    const control = subSessionEffortControl(best, model);
    const effort = defaultEffort(control);
    const options =
      control !== undefined && effort !== null ? [{ id: control.id, value: effort }] : [];
    onChange([
      ...roles,
      {
        id: `worker_${n}`,
        label: itemLabelPrefix ? `${itemLabelPrefix} ${n}` : uiText("Worker {index}", { index: n }),
        purpose: "",
        providerInstanceId: instanceId,
        model,
        options,
        maxConcurrency: hideConcurrency ? 1 : 4,
        workspace: "inherit",
      },
    ]);
  };

  return (
    <div className="flex flex-col gap-2" data-role-slot-editor>
      {missingSlots.length > 0 && roles.length > 0 ? (
        <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 px-2.5 py-1.5 text-xs text-foreground">
          <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />
          <span>
            {uiText(
              'The script references removed role(s) ({slots}); those steps will fall back to "{fallback}".',
              {
                slots: missingSlots.join(", "),
                fallback: roles[0]!.label,
              },
            )}
          </span>
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        {roles.map((role, index) => {
          const provider =
            providers.find((candidate) => candidate.instanceId === role.providerInstanceId) ??
            availableProviders[0];
          const models = provider?.models ?? [];
          const selectedModel =
            role.model && models.some((m) => m.slug === role.model)
              ? role.model
              : defaultSubSessionModel(provider);
          const control = subSessionEffortControl(provider, selectedModel);
          const currentEffort =
            role.options.find((opt) => opt.id === control?.id)?.value ?? defaultEffort(control);
          const rank = ranked.find(
            (entry) => entry.provider.instanceId === role.providerInstanceId,
          );

          return (
            <div
              key={role.id}
              data-role-slot-row={role.id}
              className="flex flex-col gap-1.5 rounded-md border border-border/80 bg-muted/25 p-2 text-xs"
            >
              <div className="flex min-w-0 items-center gap-2">
                <div className="min-w-0 flex-1">
                  <Input
                    size="compact"
                    aria-label={uiText("Role name")}
                    value={role.label}
                    disabled={disabled}
                    onChange={(event) => patchRole(index, { label: event.currentTarget.value })}
                  />
                </div>
                <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-2xs text-muted-foreground">
                  {role.id}
                </span>
                {roles.length > 1 ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    aria-label={uiText("Remove role")}
                    disabled={disabled}
                    onClick={() => onChange(roles.filter((_, idx) => idx !== index))}
                  >
                    <Trash2Icon className="size-3.5" />
                  </Button>
                ) : null}
              </div>

              {purposePlaceholder !== undefined ? (
                <Textarea
                  rows={2}
                  aria-label={`${role.label} brief`}
                  placeholder={purposePlaceholder}
                  value={role.purpose}
                  disabled={disabled}
                  onChange={(event) => patchRole(index, { purpose: event.currentTarget.value })}
                />
              ) : role.purpose ? (
                <div className="whitespace-pre-wrap text-muted-foreground text-xs">
                  {role.purpose}
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-1">
                  <Label>{uiText("Agent")}</Label>
                  <Select
                    value={role.providerInstanceId}
                    disabled={disabled}
                    onValueChange={(value) => {
                      if (value === null) return;
                      const nextProvider = providers.find((item) => item.instanceId === value);
                      const nextModel = defaultSubSessionModel(nextProvider);
                      const nextControl = subSessionEffortControl(nextProvider, nextModel);
                      const nextEffort = defaultEffort(nextControl);
                      patchRole(index, {
                        providerInstanceId: ProviderInstanceId.make(value),
                        model: nextModel,
                        options:
                          nextControl !== undefined && nextEffort !== null
                            ? [{ id: nextControl.id, value: nextEffort }]
                            : [],
                      });
                    }}
                  >
                    <SelectTrigger aria-label={`${role.label} ${uiText("Agent")}`}>
                      <SelectValue>
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate">
                            {provider?.displayName ?? role.providerInstanceId}
                          </span>
                          {rank?.recommended ? (
                            <span className="shrink-0 rounded-full bg-success/15 px-1.5 py-px text-2xs text-success">
                              {uiText("Recommended")}
                            </span>
                          ) : null}
                        </span>
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup alignItemWithTrigger={false}>
                      {(ranked.length > 0
                        ? ranked
                        : providers.map((p) => ({
                            provider: p,
                            remaining: null,
                            resetsAt: null,
                            score: 0,
                            recommended: false,
                          }))
                      ).map((entry) => (
                        <SelectItem
                          key={entry.provider.instanceId}
                          value={entry.provider.instanceId}
                        >
                          <SlotAgentLabel entry={entry} now={openedAt} />
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>

                <div className="flex min-w-0 flex-col gap-1">
                  <Label>{uiText("Model")}</Label>
                  <Select
                    value={selectedModel ?? ""}
                    disabled={disabled || models.length === 0}
                    onValueChange={(value) => {
                      if (value === null) return;
                      const nextControl = subSessionEffortControl(provider, value);
                      const nextEffort =
                        nextControl?.options.some((c) => c.id === currentEffort) &&
                        typeof currentEffort === "string"
                          ? currentEffort
                          : defaultEffort(nextControl);
                      patchRole(index, {
                        model: value,
                        options:
                          nextControl !== undefined && nextEffort !== null
                            ? [{ id: nextControl.id, value: nextEffort }]
                            : [],
                      });
                    }}
                  >
                    <SelectTrigger aria-label={`${role.label} ${uiText("Model")}`}>
                      <SelectValue>
                        {models.find((m) => m.slug === selectedModel)?.name ??
                          selectedModel ??
                          uiText("Default")}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup alignItemWithTrigger={false}>
                      {models.map((item) => (
                        <SelectItem key={item.slug} value={item.slug}>
                          {item.name}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              </div>

              <div
                className={
                  hideConcurrency
                    ? "grid grid-cols-1 gap-2 sm:grid-cols-2"
                    : "grid grid-cols-1 gap-2 sm:grid-cols-3"
                }
              >
                {control !== undefined ? (
                  <div className="flex min-w-0 flex-col gap-1">
                    <Label>{uiText("Thinking level")}</Label>
                    <Select
                      value={typeof currentEffort === "string" ? currentEffort : ""}
                      disabled={disabled}
                      onValueChange={(value) => {
                        if (value === null) return;
                        patchRole(index, {
                          options: [
                            ...role.options.filter((opt) => opt.id !== control.id),
                            { id: control.id, value },
                          ],
                        });
                      }}
                    >
                      <SelectTrigger aria-label={`${role.label} ${uiText("Thinking level")}`}>
                        <SelectValue>
                          {uiText(
                            control.options.find((c) => c.id === currentEffort)?.label ??
                              String(currentEffort ?? ""),
                          )}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectPopup alignItemWithTrigger={false}>
                        {control.options.map((choice) => (
                          <SelectItem key={choice.id} value={choice.id}>
                            {uiText(choice.label)}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </div>
                ) : null}

                {hideConcurrency ? null : (
                  <div className="flex min-w-0 flex-col gap-1">
                    <Label>{uiText("Max concurrency")}</Label>
                    <Select
                      value={String(role.maxConcurrency)}
                      disabled={disabled}
                      onValueChange={(value) => {
                        if (value === null) return;
                        const parsed = Number.parseInt(value, 10);
                        if (Number.isFinite(parsed) && parsed > 0) {
                          patchRole(index, { maxConcurrency: parsed });
                        }
                      }}
                    >
                      <SelectTrigger aria-label={`${role.label} ${uiText("Max concurrency")}`}>
                        <SelectValue>
                          {uiText("{count} parallel", { count: role.maxConcurrency })}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectPopup alignItemWithTrigger={false}>
                        {CONCURRENCY_OPTIONS.map((count) => (
                          <SelectItem key={count} value={String(count)}>
                            {uiText("{count} parallel", { count })}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </div>
                )}

                <div className="flex min-w-0 flex-col gap-1">
                  <Label>{uiText("Workspace")}</Label>
                  <Select
                    value={role.workspace}
                    disabled={disabled}
                    onValueChange={(value) => {
                      if (value === "inherit" || value === "worktree") {
                        patchRole(index, { workspace: value as WorkflowRoleWorkspace });
                      }
                    }}
                  >
                    <SelectTrigger aria-label={`${role.label} ${uiText("Workspace")}`}>
                      <SelectValue>
                        {role.workspace === "worktree"
                          ? uiText("Isolated worktree")
                          : uiText("Shared workspace")}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup alignItemWithTrigger={false}>
                      <SelectItem value="inherit">{uiText("Shared workspace")}</SelectItem>
                      <SelectItem value="worktree">{uiText("Isolated worktree")}</SelectItem>
                    </SelectPopup>
                  </Select>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex justify-start">
        <Button type="button" size="xs" variant="outline" disabled={disabled} onClick={addRole}>
          <PlusIcon className="size-3.5" />
          <span>{addLabel ?? uiText("Add role")}</span>
        </Button>
      </div>
    </div>
  );
}
