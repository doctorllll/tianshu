import type { OrchestrationLoopMode, OrchestrationLoopTarget } from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";

/** What the user chose for a plan → execute → review loop: who plans/advises, who executes, how long. */
export interface OrchestrationConfig {
  readonly mode?: OrchestrationLoopMode;
  readonly planner: OrchestrationLoopTarget;
  readonly executor: OrchestrationLoopTarget;
  readonly explorer?: OrchestrationLoopTarget | null;
  readonly maxRounds: number;
  /** Hold the finished plan until the user starts it. */
  readonly confirmPlan: boolean;
}

interface OrchestrationState {
  /** The composers that have orchestration on, by composer key, with their choice. */
  configByKey: Record<string, OrchestrationConfig>;
  /** The latest choice anywhere, offered again to the next thread. */
  last: OrchestrationConfig | null;
  /** The composer whose dialog is open; not kept. */
  dialogKey: string | null;
  /** A finalized plan handed in from a Plan Card to run immediately on save; not kept. */
  pendingInitialPlan: string | null;
  openDialog: (key: string) => void;
  openDialogWithPlan: (key: string, plan: string) => void;
  closeDialog: () => void;
  enable: (key: string, config: OrchestrationConfig) => void;
  /** Offers this choice to the next dialog, for work started outside a composer. */
  remember: (config: OrchestrationConfig) => void;
  disable: (key: string) => void;
}

export const DEFAULT_MAX_ROUNDS = 3;

export const useOrchestrationStore = create<OrchestrationState>()(
  persist(
    (set) => ({
      configByKey: {},
      last: null,
      dialogKey: null,
      pendingInitialPlan: null,
      openDialog: (key) => set({ dialogKey: key, pendingInitialPlan: null }),
      openDialogWithPlan: (key, plan) => set({ dialogKey: key, pendingInitialPlan: plan }),
      closeDialog: () => set({ dialogKey: null, pendingInitialPlan: null }),
      enable: (key, config) =>
        set((state) => ({
          configByKey: { ...state.configByKey, [key]: config },
          last: config,
          dialogKey: null,
          pendingInitialPlan: null,
        })),
      remember: (config) => set({ last: config }),
      disable: (key) =>
        set((state) => {
          const { [key]: _removed, ...rest } = state.configByKey;
          return { configByKey: rest, dialogKey: null, pendingInitialPlan: null };
        }),
    }),
    {
      name: "tianshu:orchestration:v1",
      version: 1,
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
      partialize: (state) => ({ configByKey: state.configByKey, last: state.last }),
    },
  ),
);
