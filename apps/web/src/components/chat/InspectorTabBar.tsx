import { uiText } from "../../i18n";
import type { CSSProperties, ReactNode } from "react";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import type { InspectorTab } from "../../inspectorTabs";

/** Equal-width segmented tabs with one sliding surface; the thread inspector and the room panel use it. */
export function InspectorTabBar<Tab extends string = InspectorTab>({
  tabs,
  labels,
  value,
  onChange,
  ariaLabel,
}: {
  tabs: readonly Tab[];
  labels: Record<Tab, ReactNode>;
  value: Tab;
  onChange: (tab: Tab) => void;
  ariaLabel?: string;
}) {
  const index = Math.max(0, tabs.indexOf(value));
  const sliderVars = {
    "--inspector-tab-count": tabs.length,
    "--inspector-tab-index": index,
  } as CSSProperties;
  return (
    // The pressed tab's surface is one shared slider that moves on change; tabs are equal width.
    <div
      className="relative mx-3 mt-3 mb-1 w-[calc(100%-1.5rem)]"
      data-inspector-tabs=""
      style={sliderVars}
    >
      <span aria-hidden data-inspector-tab-slider="" />
      <ToggleGroup
        aria-label={ariaLabel ?? uiText("Inspector")}
        className={"relative w-full *:flex-1"}
        variant={"segmented"}
        value={[value]}
        onKeyDown={(event) => {
          const subtasks = tabs.find((candidate) => candidate === "subtasks");
          if (event.altKey && event.key.toLowerCase() === "r" && subtasks !== undefined) {
            event.preventDefault();
            onChange(subtasks);
          }
        }}
        onValueChange={(next) => {
          const tab = tabs.find((candidate) => candidate === next[0]);
          if (tab) onChange(tab);
        }}
      >
        {tabs.map((tab) => (
          <Toggle
            key={tab}
            value={tab}
            className="min-w-0 overflow-hidden"
            title={typeof labels[tab] === "string" ? labels[tab] : undefined}
            aria-keyshortcuts={tab === "subtasks" ? "Alt+R" : undefined}
          >
            <span className="min-w-0 truncate">{labels[tab]}</span>
          </Toggle>
        ))}
      </ToggleGroup>
    </div>
  );
}
