import { Icon } from "@/components/crm/icons";
import { Hero, Badge, Chip, Sep } from "@/components/crm/primitives";
import CsvImportModal from "@/components/crm/CsvImportModal";
import { enrichVendors } from "@/lib/crm-data";
import { prospeoConfigured } from "@/lib/prospeo/client";
import SiteSignalsCard from "@/components/crm/SiteSignalsCard";
import { hasDb, getDb } from "@/lib/db/client";
import { listFieldDefs } from "@/lib/db/custom-fields";
import { getCurrentUser } from "@/lib/auth/dal";
import { isAdmin } from "@/lib/auth/rbac";

// Reads live env config (Prospeo) per-request rather than baking it into a static build.
export const dynamic = "force-dynamic";
// profileLeadSites (Website signals card) fetches a batch of company sites; Server Actions inherit
// maxDuration from the route they're called from.
export const maxDuration = 60;

export default async function EnrichmentPage() {
  const [defs, user] = await Promise.all([
    hasDb() ? listFieldDefs(getDb(), "lead") : Promise.resolve([]),
    getCurrentUser().catch(() => null),
  ]);
  const signalsEnabled = defs.some((d) => d.key === "sig_profiled_at");
  // Prospeo's connection status is real (env-derived); other vendors stay static demo data.
  const prospeoConnected = await prospeoConfigured();
  const vendors = enrichVendors.map((v) =>
    v.name === "Prospeo" ? { ...v, status: prospeoConnected ? "Connected" : "Not connected" } : v
  );
  return (
    <>
      <Hero
        eyebrow={<>Enrichment <Sep /> a name becomes a lead</>}
        lead="Turn a name"
        res="into a working lead."
        stats="Vendors resolve verified contact and company data before a lead ever enters a sequence. Two sources to start — each configured with its own steps."
        actions={
          <button className="pillbtn dark">
            <Icon name="bolt" />
            Run enrichment
          </button>
        }
      />
      <div style={{ height: 20 }} />
      <div className="card vcard">
        <div className="vh">
          <span className="vlogo" style={{ background: "linear-gradient(135deg,#3DD680,#1A8AF6)" }}>
            <Icon name="box" />
          </span>
          <div style={{ flex: 1 }}>
            <div className="vn">Import leads from CSV</div>
            <div className="vt">
              Upload a list — match columns to lead fields, then we de-dup by email and import.
            </div>
          </div>
          <CsvImportModal label="Choose CSV" />
        </div>
      </div>
      <div style={{ height: 18 }} />
      <SiteSignalsCard enabled={signalsEnabled} admin={Boolean(user && isAdmin(user.role))} />
      <div style={{ height: 18 }} />
      <div className="vgrid">
        {vendors.map((v) => (
          <div className="card vcard" key={v.name}>
            <div className="vh">
              <span className="vlogo" style={{ background: v.tint }}>
                <Icon name={v.badge} />
              </span>
              <div style={{ flex: 1 }}>
                <div className="vn">{v.name}</div>
                <div className="vt">{v.tag}</div>
              </div>
              <Badge txt={v.status} c={v.status === "Connected" ? "#3DD680" : "#E6B800"} />
            </div>
            <div className="vres">
              {v.resolves.map((r) => (
                <Chip key={r.lab} icon={r.icon}>
                  {r.lab}
                </Chip>
              ))}
            </div>
            <div className="vsteps">
              <div className="sl">Enrichment steps</div>
              {v.steps.length ? (
                v.steps.map((st, i) => (
                  <div className="vstep" key={i}>
                    <span className="n">{i + 1}</span>
                    <span>{st}</span>
                  </div>
                ))
              ) : (
                <div className="stub">
                  <Icon name="plus" />
                  To be configured — we&rsquo;ll add the steps for {v.name} later.
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* what enrichment resolves — lifted from the original Nyra model */}
      <div style={{ height: 18 }} />
      <div className="card">
        <div className="card-h">
          <h3>What enrichment resolves</h3>
          <div className="r">
            <Chip>Carried from Nyra</Chip>
          </div>
        </div>
        <div className="kpis" style={{ margin: "16px 18px" }}>
          <div className="kpi" style={{ "--accent": "var(--blue)" } as React.CSSProperties}>
            <div className="kpi-top">
              <span className="kpi-l">Contact</span>
              <span className="kpi-ic"><Icon name="mail" /></span>
            </div>
            <div className="kpi-v" style={{ fontSize: 18 }}>Email · phone · LinkedIn</div>
            <div className="kpi-m">verified, waterfall-checked</div>
          </div>
          <div className="kpi" style={{ "--accent": "var(--p)" } as React.CSSProperties}>
            <div className="kpi-top">
              <span className="kpi-l">Firmographics</span>
              <span className="kpi-ic"><Icon name="building" /></span>
            </div>
            <div className="kpi-v" style={{ fontSize: 18 }}>Sector · size · HQ</div>
            <div className="kpi-m">company shape</div>
          </div>
          <div className="kpi" style={{ "--accent": "var(--org)" } as React.CSSProperties}>
            <div className="kpi-top">
              <span className="kpi-l">Signals</span>
              <span className="kpi-ic"><Icon name="bolt" /></span>
            </div>
            <div className="kpi-v" style={{ fontSize: 18 }}>Hiring · funding · growth</div>
            <div className="kpi-m">why now</div>
          </div>
          <div className="kpi" style={{ "--accent": "var(--mint)" } as React.CSSProperties}>
            <div className="kpi-top">
              <span className="kpi-l">ICP score</span>
              <span className="kpi-ic"><Icon name="target" /></span>
            </div>
            <div className="kpi-v">0–10</div>
            <div className="kpi-m">fit + priority, ranks the lead</div>
          </div>
        </div>
      </div>

      <div className="note">
        <Icon name="sparkles" />
        <span>
          <b>Enriched, then worked.</b> Enroll an enriched lead in a local sequence or use a connected outreach tool. Status flows back to the same record.
        </span>
      </div>
    </>
  );
}
