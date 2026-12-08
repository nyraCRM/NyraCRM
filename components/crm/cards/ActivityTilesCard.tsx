/* Read-only body of every entity's "Activity" card (Lead/Account/Contact/Opportunity) — same
   shape everywhere (a grid of type/count tiles), just a different tile count/size per entity, so
   this one component covers all four instead of four near-identical copies. See
   OpportunityOverviewCard.tsx's header comment for why cards get extracted like this. */
import { Icon } from "@/components/crm/icons";

export type ActivityTile = { type: string; label: string; icon: "mail" | "phone" | "calendar" | "message"; c: string; count: number };

export default function ActivityTilesCard({
  tiles,
  columns = 3,
  large = false,
}: {
  tiles: ActivityTile[];
  /** 3 for Account/Contact/Opportunity, 4 for Lead (adds a Text tile). */
  columns?: number;
  /** Opportunity's variant only — bigger tiles (`.activitytile lg`), more padding. */
  large?: boolean;
}) {
  return (
    <div
      style={{
        padding: large ? "32px 18px 36px" : "16px 18px",
        display: "grid",
        gridTemplateColumns: `repeat(${columns}, 1fr)`,
        gap: large ? 14 : 10,
        alignContent: "center",
      }}
    >
      {tiles.map((t) => (
        <div key={t.type} className={large ? "activitytile lg" : "activitytile"}>
          <div className="activitytile-ic" style={{ background: t.c + "18", color: t.c }}>
            <Icon name={t.icon} />
          </div>
          <div className="activitytile-v">{t.count}</div>
          <div className="activitytile-l">{t.label}</div>
        </div>
      ))}
    </div>
  );
}
