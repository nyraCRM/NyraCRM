import Link from "next/link";
import { notFound } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import { AvG, Chip, DocChip, Sep } from "@/components/crm/primitives";
import { TaskRows } from "@/components/crm/interactive";
import { demoTaskViewsForContact } from "@/lib/data/tasks";
import {
  contacts,
  interactions,
  opps,
  pById,
  coById,
  oById,
  typeMeta,
  money,
  stageColor,
  type Interaction,
} from "@/lib/crm-data";
import { getCurrentCurrency } from "@/lib/db/org-settings";

// Reads the org's live currency setting per-request (getCurrentCurrency) — this page was
// otherwise fully static (demo data only, see this file's own §10 note in docs/handoff.md).
export const dynamic = "force-dynamic";

function TimelineItem({ i, showWho }: { i: Interaction; showWho: boolean }) {
  const m = typeMeta[i.type];
  const p = pById(i.contact);
  const dir =
    i.type === "email" && i.dir
      ? i.dir === "in"
        ? "Inbound"
        : "Outbound"
      : i.type[0].toUpperCase() + i.type.slice(1);
  return (
    <div className="tl">
      <div className="ic" style={{ background: m.c + "18", color: m.c }}>
        <Icon name={m.icon} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="top">
          <span className="ttl">{i.title}</span>
          {i.synced && (
            <span className="synced" style={{ color: "var(--blue)" }}>
              <Icon name="link" />
              Synced · {i.synced}
            </span>
          )}
          <span className="when">{i.date}</span>
        </div>
        <div className="tx">{i.text}</div>
        <div style={{ marginTop: 6, display: "flex", gap: 8, alignItems: "center" }}>
          <span className="chip" style={{ fontSize: 9 }}>
            {dir}
          </span>
          {showWho && (
            <span style={{ fontSize: 11, color: "var(--t40)" }}>
              {p.name}
              {i.opp ? " · " + oById(i.opp).name : ""}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

export default async function ContactPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = contacts.find((c) => c.id === id);
  if (!p) notFound();

  const co = coById(p.company);
  const idx = contacts.indexOf(p);
  const mine = opps.filter((o) => o.contacts.includes(p.id));
  const ints = interactions.filter((i) => i.contact === p.id);
  const tks = demoTaskViewsForContact(p.id);
  const currency = await getCurrentCurrency();

  return (
    <>
      <Link href="/o/leads" className="back">
        <Icon name="arrowleft" />
        Leads
      </Link>

      <div className="card" style={{ padding: 22 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
          <AvG name={p.name} i={idx} s={52} />
          <div style={{ minWidth: 0 }}>
            <h2 style={{ fontSize: 22, fontWeight: 700, margin: 0, letterSpacing: "-0.02em" }}>{p.name}</h2>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6, color: "var(--t55)", fontSize: 12.5, flexWrap: "wrap" }}>
              <span>{p.role}</span>
              <Sep />
              <Link href="/d/accounts" style={{ color: "var(--p)" }}>
                {co.name}
              </Link>
              <Chip icon="mail">{p.email}</Chip>
            </div>
          </div>
          <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
            <button className="pillbtn">
              <Icon name="mail" />
              Email
            </button>
            <button className="pillbtn dark">
              <Icon name="plus" />
              Log
            </button>
          </div>
        </div>
      </div>
      <div style={{ height: 16 }} />

      <div className="recgrid">
        <div>
          <div className="card">
            <div className="card-h">
              <h3>Interaction history</h3>
              <div className="r">
                <span className="slab">{ints.length} logged</span>
              </div>
            </div>
            <div className="timeline">
              {ints.length ? (
                ints.map((i) => <TimelineItem key={i.id} i={i} showWho={false} />)
              ) : (
                <div className="empty">No interactions yet.</div>
              )}
            </div>
          </div>
        </div>

        <div>
          <div className="card" style={{ marginBottom: 16 }}>
            <div className="card-h">
              <h3>Opportunities</h3>
              <div className="r">
                <span className="slab">{mine.length} linked</span>
              </div>
            </div>
            {mine.length ? (
              mine.map((o) => (
                <Link href={`/d/opportunities/${o.id}`} className="assoc link" key={o.id}>
                  <span className="dot" style={{ background: stageColor[o.stage] }} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600, fontSize: 12.5, display: "flex", alignItems: "center", gap: 6 }}>
                      {o.name}
                      {o.primary === p.id && <Icon name="star" className="star" />}
                    </div>
                    <div style={{ fontSize: 11, color: "var(--t55)" }}>
                      {o.stage} · {money(o.value, currency)}
                    </div>
                  </div>
                  {o.doc && <DocChip d={o.doc} />}
                </Link>
              ))
            ) : (
              <div className="empty">No opportunity yet. A booked demo opens one.</div>
            )}
          </div>

          <div className="card">
            <div className="card-h">
              <h3>Open tasks</h3>
            </div>
            <div className="tasklist">
              {tks.length ? <TaskRows tasks={tks} /> : <div className="empty">No tasks.</div>}
            </div>
          </div>
        </div>
      </div>

      <div className="note">
        <Icon name="sparkles" />
        <span>
          Opportunities live in <b>Deals</b> mode <Sep /> this card shows what&rsquo;s linked to this
          contact. A booked demo is captured here as a meeting and the contact&rsquo;s outreach
          status becomes <b>Meeting booked</b>.
        </span>
      </div>
    </>
  );
}
