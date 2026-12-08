"use client";
/* Small UI kit shared by every lemlist screen (docs/lemlist-parity.md): a modal, an inline error, a
   confirm dialog for anything that sends, spends credits or deletes, and useAction — runs a server
   action, shows its error, refreshes the page's server data on success. */
import { useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "../icons";

export type Roles = { canEdit: boolean; canManage: boolean; isAdmin: boolean };

export function Modal({ title, sub, icon, onClose, children, wide }: { title: string; sub?: string; icon: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ maxWidth: wide ? 680 : 480 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="modal-h">
          <span className="ic"><Icon name={icon} /></span>
          <div>
            <h3>{title}</h3>
            {sub && <span className="sub">{sub}</span>}
          </div>
          <button type="button" className="x" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
        </div>
        <div className="modal-b">{children}</div>
      </div>
    </div>
  );
}

export const Err = ({ msg }: { msg: string | null }) =>
  msg ? (
    <div className="note" style={{ marginTop: 0, marginBottom: 12 }} role="alert">
      <Icon name="sparkles" />
      <span>{msg}</span>
    </div>
  ) : null;

export function useAction() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const go = <T,>(fn: () => Promise<{ ok: true; data: T } | { ok: false; error: string }>, after?: (data: T) => void) => {
    setError(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) return setError(r.error);
      after?.(r.data);
      router.refresh();
    });
  };
  return { pending, error, setError, go };
}

/** A button that asks before it acts — for sends, credit spends, unsubscribes and deletes. */
export function ConfirmButton({
  label,
  icon,
  title,
  body,
  confirmLabel,
  run,
  dark,
  danger,
  disabled,
  after,
}: {
  label: ReactNode;
  icon?: string;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  run: () => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
  dark?: boolean;
  danger?: boolean;
  disabled?: boolean;
  after?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { pending, error, go } = useAction();
  return (
    <>
      <button type="button" className={"pillbtn" + (dark ? " dark" : "")} disabled={disabled || pending} onClick={() => setOpen(true)}>
        {icon && <Icon name={icon} />}
        {label}
      </button>
      {open && (
        <Modal title={title} icon={icon ?? "alert"} onClose={() => !pending && setOpen(false)}>
          <Err msg={error} />
          <div style={{ margin: "0 0 14px", fontSize: 13 }}>{body}</div>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              className="pillbtn dark"
              style={danger ? { background: "#EF4444" } : undefined}
              disabled={pending}
              onClick={() => go(run, () => (setOpen(false), after?.()))}
            >
              {pending ? "Working…" : confirmLabel}
            </button>
            <button type="button" className="pillbtn" disabled={pending} onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </Modal>
      )}
    </>
  );
}

/** A titled card with an optional right-hand slot — the layout every lemlist screen repeats. */
export function Card({ title, right, children, pad = true }: { title: string; right?: ReactNode; children: ReactNode; pad?: boolean }) {
  return (
    <div className="card">
      <div className="card-h">
        <h3>{title}</h3>
        {right && <div className="r">{right}</div>}
      </div>
      {pad ? <div style={{ padding: "10px 18px 14px" }}>{children}</div> : children}
    </div>
  );
}

export const Muted = ({ children }: { children: ReactNode }) => <p style={{ fontSize: 12.5, color: "var(--t55)", margin: "6px 0" }}>{children}</p>;
