import type { EnvironmentId } from "@t3tools/contracts";
import { useSearch } from "@tanstack/react-router";
import { usePrimaryEnvironmentId, useEnvironments } from "~/state/environments";

// Unscoped links predate multi-machine rooms. An explicitly targeted machine must never fall back.
export function roomSearch(raw: Record<string, unknown>): { roomEnvironmentId?: string } {
  if (raw.roomEnvironmentId === undefined) return {};
  return {
    roomEnvironmentId: typeof raw.roomEnvironmentId === "string" ? raw.roomEnvironmentId : "",
  };
}

export function useRoomEnvironmentId(): EnvironmentId | null {
  const primary = usePrimaryEnvironmentId();
  const target = useSearch({ strict: false, select: (search) => search.roomEnvironmentId });
  const { environments } = useEnvironments();
  return target === undefined
    ? primary
    : (environments.find((entry) => entry.environmentId === target)?.environmentId ?? null);
}
