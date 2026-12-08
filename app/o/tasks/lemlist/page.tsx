import Link from "next/link";
import { Icon, LemlistMark } from "@/components/crm/icons";
import { Hero, Sep } from "@/components/crm/primitives";
import { TaskList } from "@/components/crm/lemlist/LemlistLeadCard";
import { getCurrentUser } from "@/lib/auth/dal";
import { atLeast } from "@/lib/auth/rbac";
import { lemlistConfigured } from "@/lib/lemlist/client";
import { lemlistMessage } from "@/lib/lemlist/campaigns";
import { searchTasks, TASK_STATUSES } from "@/lib/lemlist/leads";
import { listTeamSenders } from "@/lib/lemlist/team";
import { getDb, hasDb } from "@/lib/db/client";
import { listLinkedLemlistCampaignIds } from "@/lib/db/linked-lemlist-campaigns";

/* Lemlist's own task list (Phase 4 of docs/lemlist-parity.md) — filter by status and owner, mark
   done, reschedule or ignore. Explicit actions only: nothing syncs lemlist tasks into this CRM's
   tasks automatically. New tasks are created from a lead's Lemlist card, which knows the lead id. */

export const dynamic = "force-dynamic";
export const metadata = { title: "Tasks · Lemlist — Nyra" };

type SP = { status?: string; owner?: string; page?: string };
const STATUS_LABEL: Record<string, string> = { pending: "To do", due: "Due", upcoming: "Upcoming", paused: "Paused", done: "Done", ignored: "Ignored" };

export default async function LemlistTasksPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const back = <Link href="/o/tasks" className="pillbtn"><Icon name="arrowleft" />Tasks</Link>;
  if (!lemlistConfigured()) {
    return (
      <>
        <Hero eyebrow={<>Tasks <Sep /> Lemlist</>} lead="Lemlist tasks," res="not connected." actions={back} />
        <div className="note"><Icon name="sparkles" /><span>Set <code>LEMLIST_API_KEY</code> to see lemlist&apos;s tasks here.</span></div>
      </>
    );
  }
  const status = (TASK_STATUSES as readonly string[]).includes(sp.status ?? "") ? (sp.status as (typeof TASK_STATUSES)[number]) : "pending";
  const page = Math.max(1, Number(sp.page) || 1);
  const me = await getCurrentUser().catch(() => null);
  const [res, team, linked] = await Promise.all([
    searchTasks({ status, assignedTo: sp.owner || undefined, page, limit: 50 }).then((v) => ({ ok: true as const, v })).catch((e: unknown) => ({ ok: false as const, error: lemlistMessage(e) })),
    listTeamSenders().catch(() => []),
    hasDb() ? listLinkedLemlistCampaignIds(getDb()) : new Set<string>(),
  ]);
  const href = (patch: Partial<SP>) => {
    const q = new URLSearchParams(Object.entries({ status, owner: sp.owner ?? "", page: "1", ...patch }).filter(([, v]) => v) as [string, string][]);
    return `/o/tasks/lemlist?${q}`;
  };
  const tasks = res.ok ? res.v.tasks.filter((task) => !task.campaign || linked.has(task.campaign.id)) : [];
  const hasMore = res.ok && res.v.total > page * 50;

  return (
    <>
      <Hero
        eyebrow={<>Tasks <Sep /> Lemlist</>}
        lead="Lemlist tasks,"
        res="worked from here."
        actions={<>{back}<a className="pillbtn" href="https://app.lemlist.com" target="_blank" rel="noopener"><LemlistMark size={14} />Open in Lemlist</a></>}
      />
      <div className="card" style={{ marginTop: 16 }}>
        <div style={{ padding: "12px 18px", display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          {TASK_STATUSES.map((s) => (
            <Link key={s} href={href({ status: s })} className={"pillbtn" + (s === status ? " dark" : "")}>{STATUS_LABEL[s]}</Link>
          ))}
          <span style={{ marginLeft: "auto", display: "flex", gap: 6, flexWrap: "wrap" }}>
            <Link href={href({ owner: "" })} className={"pillbtn" + (!sp.owner ? " dark" : "")}>Everyone</Link>
            {team.map((m) => (
              <Link key={m.userId} href={href({ owner: m.userId })} className={"pillbtn" + (sp.owner === m.userId ? " dark" : "")}>{m.name}</Link>
            ))}
          </span>
        </div>
        <div style={{ padding: "0 18px 14px" }}>
          {res.ok ? (
            <TaskList tasks={tasks} canEdit={Boolean(me && atLeast(me.role, "Member"))} showLead />
          ) : (
            <div className="note"><Icon name="sparkles" /><span>Couldn&apos;t load tasks: {res.error}</span></div>
          )}
        </div>
        {res.ok && (page > 1 || hasMore) && (
          <div style={{ padding: "0 18px 14px", display: "flex", gap: 8 }}>
            {page > 1 && <Link className="pillbtn" href={href({ page: String(page - 1) })}>Previous</Link>}
            {hasMore && <Link className="pillbtn" href={href({ page: String(page + 1) })}>Next</Link>}
          </div>
        )}
      </div>
    </>
  );
}
