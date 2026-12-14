"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import { FieldInput, type FieldCfg, type Opt } from "@/components/crm/FieldInput";
import type { Result, Duplicate } from "@/app/d/actions";

export type { Opt, FieldCfg };

export default function NewRecord({
  button,
  buttonClass = "pillbtn dark",
  title,
  subtitle,
  icon = "plus",
  submitIcon,
  fields,
  action,
  submitLabel,
  disabledReason,
  hidden,
}: {
  button: string;
  buttonClass?: string;
  title: string;
  subtitle?: string;
  icon?: string;
  /** Icon on the submit button — defaults to `icon`, so edit forms (icon="note") don't show a
   *  "+" on save. Pass explicitly to diverge further. */
  submitIcon?: string;
  fields: FieldCfg[];
  action: (fd: FormData) => Promise<Result>;
  submitLabel: string;
  disabledReason?: string; // e.g. "Create an account first" when a required select has no options
  hidden?: { name: string; value: string }[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<Duplicate | null>(null);
  const [pendingFd, setPendingFd] = useState<FormData | null>(null);
  const [pending, start] = useTransition();

  function run(fd: FormData) {
    start(async () => {
      const res = await action(fd);
      if (res.ok) {
        setOpen(false);
        setPendingFd(null);
        router.refresh();
      } else {
        setError(res.error);
        setDuplicate(res.duplicate ?? null);
        setPendingFd(res.duplicate ? fd : null);
      }
    });
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setDuplicate(null);
    run(new FormData(e.currentTarget));
  }

  function createAnyway() {
    if (!pendingFd) return;
    pendingFd.set("force", "1");
    setDuplicate(null);
    run(pendingFd);
  }

  return (
    <>
      <button className={buttonClass} onClick={() => { setError(null); setDuplicate(null); setPendingFd(null); setOpen(true); }}>
        <Icon name={icon} />
        {button}
      </button>

      {open && (
        <div className="modal-overlay" onClick={() => !pending && setOpen(false)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
            <div className="modal-h">
              <span className="ic"><Icon name={icon} /></span>
              <div>
                <h3>{title}</h3>
                {subtitle && <span className="sub">{subtitle}</span>}
              </div>
              <button type="button" className="x" onClick={() => setOpen(false)} aria-label="Close">
                <Icon name="x" />
              </button>
            </div>

            <div className="modal-b">
              {hidden?.map((h) => <input key={h.name} type="hidden" name={h.name} value={h.value} />)}
              {disabledReason ? (
                <p style={{ color: "var(--t55)", fontSize: 13, padding: "6px 2px" }}>{disabledReason}</p>
              ) : (
                <div className="fgrid">
                  {fields.map((f) => <FieldInput key={f.name} f={f} />)}
                </div>
              )}
              {duplicate && (
                <div className="dup-warning">
                  <Icon name="alert" />
                  <span>
                    Possible duplicate: <a href={duplicate.href} target="_blank" rel="noreferrer">{duplicate.label}</a>
                  </span>
                  <button type="button" onClick={createAnyway} disabled={pending}>
                    {pending ? "Creating…" : "Create anyway"}
                  </button>
                </div>
              )}
            </div>

            <div className="modal-f">
              {error && !duplicate && <span className="err">{error}</span>}
              <div className="sp" />
              <button type="button" className="pillbtn" onClick={() => setOpen(false)} disabled={pending}>
                Cancel
              </button>
              <button type="submit" className="pillbtn grad" disabled={pending || !!disabledReason}>
                <Icon name={submitIcon ?? icon} />
                {pending ? "Saving…" : submitLabel}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
