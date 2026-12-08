"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "./icons";
import { createTask } from "@/app/o/tasks/actions";

export default function NewTask() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function close() {
    if (pending) return;
    setOpen(false);
    setError(null);
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);
    start(async () => {
      const res = await createTask(fd);
      if (res.ok) {
        setOpen(false);
        router.refresh();
      } else {
        setError(res.error);
      }
    });
  }

  return (
    <>
      <button className="pillbtn dark" onClick={() => setOpen(true)}>
        <Icon name="plus" />
        New task
      </button>

      {open && (
        <div className="modal-overlay" onClick={close}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-h">
              <span className="ic">
                <Icon name="check" />
              </span>
              <div>
                <h3>New task</h3>
                <span className="sub">A manual follow-up</span>
              </div>
            </div>
            <form onSubmit={submit}>
              <div className="modal-b">
                <div className="fgrid">
                  <div className="field full">
                    <label htmlFor="title">
                      Title<span className="req"> *</span>
                    </label>
                    <input id="title" name="title" type="text" required placeholder="Call back — asked about pricing" />
                  </div>
                  <div className="field">
                    <label htmlFor="dueAt">Due</label>
                    <input id="dueAt" name="dueAt" type="date" />
                  </div>
                </div>
              </div>
              <div className="modal-f">
                {error && <span className="err">{error}</span>}
                <div className="sp" />
                <button type="button" className="pillbtn" onClick={close} disabled={pending}>
                  Cancel
                </button>
                <button type="submit" className="pillbtn grad" disabled={pending}>
                  <Icon name="plus" />
                  {pending ? "Adding…" : "Add task"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
