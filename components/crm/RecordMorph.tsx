import { ViewTransition } from "react";

/* List-to-record morph. A list row's avatar and name, and the record header's avatar and title,
   are wrapped in a <ViewTransition> with the same name per record. Next's router navigations run
   inside a React transition, so when a row's link (or router.push) opens its record, React pairs
   the outgoing and incoming elements and the browser's View Transitions API flies the avatar and
   name from the row into the header; the record's Back link flies them back into the row.
   Unsupported browsers (or prefers-reduced-motion — see app/globals.css) just navigate normally.

   Each wrapper must have exactly one DOM element as its child: that element carries the
   view-transition-name. Names are unique per record, so a page may hold many rows at once. */

type Kind = "lead" | "account" | "contact" | "opportunity";

export function MorphAvatar({ kind, id, children }: { kind: Kind; id: string; children: React.ReactNode }) {
  return (
    <ViewTransition name={`rec-av-${kind}-${id}`} share="rec-morph" default="none">
      {children}
    </ViewTransition>
  );
}

export function MorphName({ kind, id, children }: { kind: Kind; id: string; children: React.ReactNode }) {
  return (
    <ViewTransition name={`rec-nm-${kind}-${id}`} share="rec-morph" default="none">
      {children}
    </ViewTransition>
  );
}

/** Wraps the record body (cards) so it rises in when a record opens, after the header morph has
 *  started. No effect on in-page updates (default="none"). */
export function MorphBody({ children }: { children: React.ReactNode }) {
  return (
    <ViewTransition enter="rec-rise" exit="none" default="none">
      {children}
    </ViewTransition>
  );
}
