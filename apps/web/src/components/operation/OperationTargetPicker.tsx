import { CheckIcon, ChevronDownIcon, MonitorIcon, NetworkIcon } from "lucide-react";
import { useState } from "react";
import { useUiText } from "~/i18n/useUiText";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

interface OperationTargetPickerProps {
  readonly targets: readonly { readonly id: string; readonly label: string }[];
  readonly value: string;
  readonly onChange: (id: string) => void;
  readonly disabled?: boolean;
}

export function OperationTargetPicker({
  targets,
  value,
  onChange,
  disabled,
}: OperationTargetPickerProps) {
  const text = useUiText();
  const [open, setOpen] = useState(false);
  if (!targets.length && !value) return null;
  const selected = targets.find((t) => t.id === value);
  const unavailable = !!value && !selected;
  const current = value ? (selected?.label ?? text("Unavailable computer")) : text("Same as agent");
  const title = text("Operation target: {machine}", { machine: current });
  const options = [{ id: "", label: text("Same as agent") }, ...targets];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={title}
            disabled={disabled}
            data-operation-machine=""
            data-composer-context-control
            className={
              "inline-flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-lg px-2 text-xs hover:bg-muted disabled:opacity-60 " +
              (unavailable
                ? "text-destructive"
                : value
                  ? "bg-accent text-accent-foreground"
                  : "text-foreground")
            }
          />
        }
      >
        {value ? (
          <NetworkIcon className="size-3.5 shrink-0" />
        ) : (
          <MonitorIcon className="size-3.5 shrink-0" />
        )}
        <span className="max-w-52 truncate">{title}</span>
        <ChevronDownIcon className="size-3 shrink-0" />
      </PopoverTrigger>
      <PopoverPopup
        side="top"
        align="start"
        padding="none"
        className="w-[min(20rem,calc(100vw-24px))]"
      >
        <div className="p-2">
          <div className="px-2 py-1 text-sm font-medium">{text("Operation target")}</div>
          {options.map((t) => (
            <button
              key={t.id}
              type="button"
              disabled={disabled}
              aria-pressed={value === t.id}
              onClick={() => {
                onChange(t.id);
                setOpen(false);
              }}
              className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-sm hover:bg-accent focus-visible:bg-accent"
            >
              {t.id ? (
                <NetworkIcon className="size-4 shrink-0" />
              ) : (
                <MonitorIcon className="size-4 shrink-0" />
              )}
              <span className="min-w-0 flex-1 truncate">{t.label}</span>
              {t.id ? <span className="text-xs text-muted-foreground">SSH</span> : null}
              {value === t.id ? <CheckIcon className="size-4 shrink-0" /> : null}
            </button>
          ))}
          <p className="border-t px-2 pt-2 pb-1 text-xs leading-5 text-muted-foreground">
            {text(
              "The agent stays on its computer. Remote commands use SSH and require both computers online. Files are not synced.",
            )}
          </p>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
