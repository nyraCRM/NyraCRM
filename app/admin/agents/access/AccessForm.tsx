"use client";

import { useActionState, type ReactNode } from "react";
import { saveMcpAccess } from "./actions";

export default function AccessForm({ object, children }: { object: string; children: ReactNode }) {
  const [state, submit, pending] = useActionState(saveMcpAccess.bind(null, object), { message: "", ok: false });
  return (
    <form action={submit}>
      {children}
      <div className="assoc">
        <button className="pillbtn dark" disabled={pending}>{pending ? "Saving…" : "Save permissions"}</button>
        <span role="status" className={state.ok ? undefined : "err"}>{state.message}</span>
      </div>
    </form>
  );
}
