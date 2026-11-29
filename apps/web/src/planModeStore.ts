import type { ModelSelection } from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";

/**
 * Tianshu's plan mode keeps two model picks apart, whatever the agent: the one planning runs on and
 * the one the work runs on. Switching the mode swaps them, so the planning layer and the execution
 * layer are chosen independently (any agent, any model) and each comes back as it was left.
 */
interface PlanModeState {
  /** The pick planning last ran on, kept per device. */
  planPick: ModelSelection | null;
  /** The pick work last ran on before planning began, kept per device. */
  executePick: ModelSelection | null;
  /** The same, per thread, so two threads in plan mode do not trade picks. */
  executePickByThreadKey: Record<string, ModelSelection>;
  /** Plan mode begins on `current`; returns the pick planning should run on, if there is one. */
  enter: (threadKey: string, current: ModelSelection | null) => ModelSelection | null;
  /** Plan mode ends on `current`; returns the pick the work should run on, if there is one. */
  leave: (threadKey: string, current: ModelSelection | null) => ModelSelection | null;
}

export const usePlanModeStore = create<PlanModeState>()(
  persist(
    (set, get) => ({
      planPick: null,
      executePick: null,
      executePickByThreadKey: {},
      enter: (threadKey, current) => {
        if (current !== null) {
          set((state) => ({
            executePick: current,
            executePickByThreadKey: { ...state.executePickByThreadKey, [threadKey]: current },
          }));
        }
        return get().planPick;
      },
      leave: (threadKey, current) => {
        const state = get();
        const back = state.executePickByThreadKey[threadKey] ?? state.executePick;
        const { [threadKey]: _left, ...rest } = state.executePickByThreadKey;
        set({
          ...(current === null ? {} : { planPick: current }),
          executePickByThreadKey: rest,
        });
        return back;
      },
    }),
    {
      name: "tianshu:plan-mode:v1",
      version: 1,
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
      partialize: (state) => ({
        planPick: state.planPick,
        executePick: state.executePick,
        executePickByThreadKey: state.executePickByThreadKey,
      }),
    },
  ),
);
