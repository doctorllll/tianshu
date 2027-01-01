import {
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  resolveEnvironmentMachineKind,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useState } from "react";

import { isDesktopLocalConnectionTarget } from "../../connection/desktopLocal";
import { useUiText } from "../../i18n/useUiText";
import { cn } from "../../lib/utils";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { type EnvironmentPresentation, usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentSessionState } from "../../state/session";
import { connectionPhaseDotClassName } from "../ConnectionStatusDot";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { AddEnvironmentDialog } from "./AddEnvironmentDialog";
import { buildProviderEnvironmentOptions } from "./ProviderSettingsPanel.logic";
import type { SettingsScopeSearch } from "./settingsScope";
import { settingsScopeEnvironmentLabel } from "./settingsScopeAxis";

type Page = "providers" | "labs";

function MachinePermissions({ machine, page }: { machine: EnvironmentPresentation; page: Page }) {
  const gt = useGT();
  const text = useUiText();
  const session = useEnvironmentSessionState(machine.environmentId);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const grant = session.data;
  if (session.hasError || !grant?.authenticated) return null;
  const required =
    page === "providers"
      ? [AuthProvidersManageScope, AuthSettingsWriteScope]
      : [AuthSettingsWriteScope];
  const missing = required.filter((permission) => !sessionGrantsScope(grant, permission));
  if (!missing.length) return null;
  const readOnly = page === "labs" || missing.includes(AuthProvidersManageScope);
  const canPair =
    machine.entry.target._tag === "BearerConnectionTarget" &&
    !isDesktopLocalConnectionTarget(machine.entry.target);
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <span className="font-medium text-foreground">
        {readOnly ? gt("Read-only") : gt("Limited permissions")}
      </span>
      <span>
        {text("Missing permissions on {machine}: {permissions}", {
          machine: machine.label,
          permissions: missing.join(", "),
        })}
      </span>
      {canPair && machine.displayUrl ? (
        <AddEnvironmentDialog
          key={machine.displayUrl}
          open={open}
          renewal={{
            environmentId: machine.environmentId,
            label: machine.label,
            host: machine.displayUrl,
          }}
          routeTarget={null}
          error={error}
          savedEnvironments={[]}
          onOpenChange={(next) => {
            setOpen(next);
            setError(null);
          }}
          onErrorChange={setError}
        />
      ) : null}
    </div>
  );
}

export function SettingsMachinePicker({
  page,
  value,
  group,
  environments,
  onChange,
}: {
  page: Page;
  value: SettingsScopeSearch;
  group: SidebarProjectSnapshot | undefined;
  environments: readonly EnvironmentPresentation[];
  onChange: (next: SettingsScopeSearch) => void;
}) {
  const gt = useGT();
  const text = useUiText();
  const primary = usePrimaryEnvironmentId();
  const options = buildProviderEnvironmentOptions(
    environments,
    primary,
    group?.memberProjects.map((member) => member.environmentId),
  );
  const selected = options.find((machine) => machine.environmentId === value.machine);
  if (!options.length || (value.project && !group)) return null;
  const title = page === "providers" ? text("Agent settings on") : text("Lab settings on");
  return (
    <div className="space-y-2 px-3 sm:px-4">
      <div className="text-xs font-medium text-muted-foreground">{title}</div>
      <div role="group" aria-label={title} className="flex flex-wrap gap-2">
        {options.map((machine) => {
          const current = selected === machine;
          const online = machine.connection.phase === "connected";
          const local =
            isDesktopLocalConnectionTarget(machine.entry.target) ||
            (machine.environmentId === primary && !!window.desktopBridge);
          const label = settingsScopeEnvironmentLabel(machine, environments);
          const location = local
            ? text("Local machine")
            : machine.environmentId === primary
              ? gt("Primary device")
              : gt("Remote device");
          const linked = machine.serverConfig?.settings?.linkedEnvironmentsEnabled;
          const status = !online
            ? gt("Offline")
            : page === "labs" && linked !== undefined
              ? `${gt("Linked environments")} · ${linked ? gt("On") : gt("Off")}`
              : gt("Connected");
          return (
            <button
              key={machine.environmentId}
              type="button"
              aria-pressed={current}
              onClick={() => {
                if (current) return;
                // A checkout and provider instance belong to the previous environment.
                onChange({
                  ...(value.project ? { project: value.project } : {}),
                  machine: machine.environmentId,
                });
              }}
              className={cn(
                "flex min-w-0 max-w-full items-center gap-2 rounded-lg border px-3 py-2 text-start text-sm focus-visible:outline-2 focus-visible:outline-ring",
                current ? "border-primary/50 bg-primary/5" : "border-border/70 hover:bg-muted/50",
              )}
            >
              <EnvironmentMachineIcon
                kind={resolveEnvironmentMachineKind(machine.serverConfig)}
                aria-hidden
                className="size-4 shrink-0"
              />
              <span className="min-w-0">
                <span className="block max-w-56 break-words font-medium">{label}</span>
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  {location}
                  <span
                    aria-hidden
                    className={cn(
                      "size-1.5 shrink-0 rounded-full",
                      connectionPhaseDotClassName(machine.connection.phase),
                    )}
                  />
                  {status}
                </span>
              </span>
              <CheckIcon
                aria-hidden
                className={cn("size-3.5 shrink-0 text-primary", !current && "invisible")}
              />
            </button>
          );
        })}
      </div>
      {selected?.connection.phase === "connected" && selected.serverConfig !== null ? (
        <MachinePermissions key={selected.environmentId} machine={selected} page={page} />
      ) : null}
    </div>
  );
}
