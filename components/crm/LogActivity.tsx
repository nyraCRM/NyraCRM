"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "./icons";
import { Select } from "./Select";
import { toDatetimeLocalValue } from "@/lib/format-date";

type Result = { ok: true; message?: string; id?: string } | { ok: false; error: string };

const TYPES = [
  { value: "call", label: "Call", icon: "phone" as const },
  { value: "email", label: "Email", icon: "mail" as const },
  { value: "meeting", label: "Meeting", icon: "calendar" as const },
  { value: "note", label: "Note", icon: "note" as const },
];

export default function LogActivity({
  targetLabel,
  action,
}: {
  /** Shown in the modal subtitle, e.g. the lead/contact/account name this gets logged against. */
  targetLabel: string;
  action: (fd: FormData) => Promise<Result>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<"call" | "email" | "meeting" | "note">("call");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function close() {
    if (pending) return;
    setOpen(false);
    setError(null);
    setType("call");
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);
    start(async () => {
      const res = await action(fd);
      if (res.ok) {
        setOpen(false);
        setType("call");
        router.refresh();
      } else {
        setError(res.error);
      }
    });
  }

  return (
    <>
      <button className="pillbtn" onClick={() => setOpen(true)}>
        <Icon name="plus" />
        Log activity
      </button>

      {open && (
        <div className="modal-overlay" onClick={close}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
            <div className="modal-h">
              <span className="ic">
                <Icon name={TYPES.find((t) => t.value === type)?.icon ?? "note"} />
              </span>
              <div>
                <h3>Log activity</h3>
                <span className="sub">{targetLabel}</span>
              </div>
              <button type="button" className="x" onClick={close} aria-label="Close">
                <Icon name="x" />
              </button>
            </div>

            <div className="modal-b">
              <div className="field full">
                <label>Type</label>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {TYPES.map((t) => (
                    <button
                      key={t.value}
                      type="button"
                      className={"tab" + (type === t.value ? " on" : "")}
                      onClick={() => setType(t.value as typeof type)}
                    >
                      <Icon name={t.icon} /> {t.label}
                    </button>
                  ))}
                </div>
                <input type="hidden" name="type" value={type} />
              </div>

              <div className="fgrid" style={{ marginTop: 12 }}>
                {(type === "call" || type === "email") && (
                  <div className="field">
                    <label htmlFor="la-direction">Direction</label>
                    <Select
                      id="la-direction"
                      name="direction"
                      defaultValue="outbound"
                      options={[
                        { value: "outbound", label: "Outbound" },
                        { value: "inbound", label: "Inbound" },
                      ]}
                    />
                  </div>
                )}
                <div className="field">
                  <label htmlFor="la-occurredAt">Date &amp; time</label>
                  <input id="la-occurredAt" name="occurredAt" type="datetime-local" defaultValue={toDatetimeLocalValue(new Date())} />
                </div>
                <div className="field full">
                  <label htmlFor="la-subject">Subject</label>
                  <input id="la-subject" name="subject" placeholder={type === "call" ? "Discovery call" : type === "email" ? "Follow-up sent" : type === "meeting" ? "Kick-off call" : "Note title"} />
                </div>
                <div className="field full">
                  <label htmlFor="la-body">Notes</label>
                  <textarea id="la-body" name="body" rows={4} placeholder="What happened?" />
                </div>
              </div>
            </div>

            <div className="modal-f">
              {error && <span className="err">{error}</span>}
              <div className="sp" />
              <button type="button" className="pillbtn" onClick={close} disabled={pending}>
                Cancel
              </button>
              <button type="submit" className="pillbtn dark" disabled={pending}>
                <Icon name="plus" />
                {pending ? "Saving…" : "Log activity"}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
