"use client";
/* Brand-styled dropdown — replaces the native <select> everywhere in the app (direct ask: "brand
   based dropdowns across everything instead of system default for UI"). A native <select>'s open
   popup is rendered by the OS/browser chrome and can't be restyled with CSS at all, so this is
   built on radix-ui's headless Select primitive instead (already an app dependency — see the
   never-actually-imported components/ui/select.tsx, a shadcn scaffold wired to Tailwind classes
   this project doesn't use anywhere else) — same accessible/portaled/keyboard-navigable behavior,
   but styled with this app's own CSS custom properties (--card/--border/--text/--p/--r-md/...),
   matching every other component here instead of introducing a second, disconnected styling system.

   Form participation: deliberately does NOT use Radix's own `name` prop (which renders its own
   hidden native <select> for FormData submission) — Radix disallows an empty-string item value
   (reserved internally for "no selection"), so every existing call site that relies on value=""
   meaning "nothing picked yet" (e.g. "Pick a category…") needs that empty string translated to an
   internal sentinel — see EMPTY below. If Radix's own hidden select also used that sentinel, a
   plain <form> submit would put the sentinel string into the database instead of "". Rendering our
   own <input type="hidden"> from the real external value (true "" included) avoids that entirely. */
import { useState } from "react";
import { Select as RS } from "radix-ui";
import { Icon } from "./icons";

export type SelectOption = { value: string; label: string; disabled?: boolean };

const EMPTY = "__bselect_empty__";

export function Select({
  id,
  name,
  value,
  defaultValue,
  onChange,
  options,
  placeholder = "Select…",
  disabled,
  required,
  autoFocus,
  ariaLabel,
  size = "default",
  className,
  style,
}: {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  autoFocus?: boolean;
  ariaLabel?: string;
  size?: "default" | "sm";
  className?: string;
  style?: React.CSSProperties;
}) {
  // Self-manages its own value even when "uncontrolled" (defaultValue only, no onChange) so the
  // hidden form input below always carries the current selection, exactly like a real <select>
  // would — a plain useState(defaultValue) that a controlled `value` prop overrides when given.
  const [internal, setInternal] = useState(defaultValue ?? value ?? "");
  const current = value !== undefined ? value : internal;

  function handleChange(next: string) {
    if (value === undefined) setInternal(next);
    onChange?.(next);
  }

  return (
    <RS.Root
      value={current === "" ? EMPTY : current}
      onValueChange={(v) => handleChange(v === EMPTY ? "" : v)}
      disabled={disabled}
    >
      <RS.Trigger
        id={id}
        aria-label={ariaLabel}
        autoFocus={autoFocus}
        className={"bselect-trigger" + (size === "sm" ? " sm" : "") + (className ? " " + className : "")}
        style={style}
      >
        <RS.Value placeholder={placeholder} />
        <RS.Icon className="bselect-chev">
          <Icon name="chev" />
        </RS.Icon>
      </RS.Trigger>
      <RS.Portal>
        <RS.Content className="bselect-menu" position="popper" sideOffset={4} align="start">
          <RS.ScrollUpButton className="bselect-scroll">
            <Icon name="chev" className="bselect-scroll-ic up" />
          </RS.ScrollUpButton>
          <RS.Viewport className="bselect-viewport">
            {options.map((o) => (
              <RS.Item key={o.value} value={o.value === "" ? EMPTY : o.value} disabled={o.disabled} className="bselect-item">
                <RS.ItemText>{o.label}</RS.ItemText>
                <RS.ItemIndicator className="bselect-check">
                  <Icon name="check" />
                </RS.ItemIndicator>
              </RS.Item>
            ))}
          </RS.Viewport>
          <RS.ScrollDownButton className="bselect-scroll">
            <Icon name="chev" className="bselect-scroll-ic down" />
          </RS.ScrollDownButton>
        </RS.Content>
      </RS.Portal>
      {/* disabled matters here, not just cosmetically — a disabled form control is excluded from
          FormData on submit per the HTML spec, and some callers (e.g. FieldInput.tsx) rely on that
          exact behavior as a real client-side gate, not just a visual one. */}
      {name && <input type="hidden" name={name} value={current} required={required} disabled={disabled} />}
    </RS.Root>
  );
}
