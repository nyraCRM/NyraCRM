"use client";
/* Shared fetch(/api/auth/me) — AccountMenu.tsx had this inlined for its own use; the nav redesign's
   Settings flyout (AppShell.tsx) needs the same data (specifically me.role, to gate the Admin
   console link) and would otherwise be a second copy of the identical fetch. */
import { useEffect, useState } from "react";

export type CurrentUser = { id: string; name: string; email: string; role: string; image: string | null; demo?: boolean };

export function useCurrentUser(): CurrentUser | null {
  const [me, setMe] = useState<CurrentUser | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d) => alive && setMe(d.user))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  return me;
}
