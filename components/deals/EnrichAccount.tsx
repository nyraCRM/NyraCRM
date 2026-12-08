"use client";
/* "Enrich" button on an existing Account's detail page — pulls company data from People Data
   Labs (lib/pdl/client.ts) keyed by the account's own domain (falling back to name), then opens
   a review-before-saving form pre-filled with the result. Modeled on
   components/deals/NewContact.tsx's structure, but single-step (no email prompt — the account
   already has a domain/name on file) and editing an EXISTING record rather than creating one.

   Two things this deliberately does differently from the account page's own "Edit" button
   (app/d/accounts/[id]/page.tsx's editFields):
   1. Includes ALL of `fieldDefs`, not just the non-RESERVED ones — sector/hq/employees are
      exactly the fields PDL most reliably fills, and RESERVED_FIELD_KEYS only controls whether a
      field gets a *second* display elsewhere on the page, not whether it's writable through this
      generic form (parseCustomFields has no such restriction).
   2. Pre-fills every field with a MERGE of the account's current customFields and PDL's findings
      (PDL only overrides keys it actually found) — required, not cosmetic:
      updateAccountRecord (lib/db/deals-write.ts) replaces the whole customFields column on save,
      so submitting only PDL's subset would silently wipe out any existing value PDL didn't touch. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import { Select } from "@/components/crm/Select";
import { enrichAccount, updateAccount } from "@/app/d/actions";
import type { MappedAccountFields } from "@/lib/pdl/mapAccount";
import CustomFieldInputs, { type FieldDef } from "@/components/crm/CustomFieldInputs";
import { ACCOUNT_LIFECYCLE_STATUSES } from "@/lib/crm-data";

const LIFECYCLE = ACCOUNT_LIFECYCLE_STATUSES;

export default function EnrichAccount({
  accountId,
  accountName,
  accountDomain,
  lifecycleStatus,
  fieldDefs = [],
  customFields,
}: {
  accountId: string;
  accountName: string;
  accountDomain: string | null;
  lifecycleStatus: string;
  fieldDefs?: FieldDef[];
  customFields: Record<string, unknown> | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<"idle" | "found" | "not_found" | "error">("idle");
  const [pdlFields, setPdlFields] = useState<MappedAccountFields | null>(null);
  const [enrichError, setEnrichError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function close() {
    if (pending) return;
    setOpen(false);
    setStatus("idle");
    setPdlFields(null);
    setEnrichError(null);
    setSaveError(null);
  }

  function startEnrich() {
    start(async () => {
      const res = await enrichAccount(accountId);
      if (res.ok && res.found) {
        setPdlFields(res.fields);
        setStatus("found");
      } else if (res.ok) {
        setPdlFields(null);
        setStatus("not_found");
      } else {
        setPdlFields(null);
        setEnrichError(res.error);
        setStatus("error");
      }
      setOpen(true);
    });
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaveError(null);
    const fd = new FormData(e.currentTarget);
    start(async () => {
      const res = await updateAccount(accountId, fd);
      if (res.ok) {
        setOpen(false);
        router.refresh();
      } else {
        setSaveError(res.error);
      }
    });
  }

  const mergedCustomFields = { ...(customFields ?? {}), ...(pdlFields?.customFields ?? {}) };
  const nameDefault = pdlFields?.name ?? accountName;
  const domainDefault = pdlFields?.domain ?? accountDomain ?? "";
  const revenueCaption =
    pdlFields?.inferredRevenueRaw && mergedCustomFields.annual_revenue
      ? `PDL says: ${pdlFields.inferredRevenueRaw}`
      : null;

  return (
    <>
      <button className="pillbtn" onClick={startEnrich} disabled={pending}>
        <Icon name="sparkles" />
        {pending && !open ? "Enriching…" : "Enrich"}
      </button>

      {open && (
        <div className="modal-overlay" onClick={close}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
            <div className="modal-h">
              <span className="ic">
                <Icon name="sparkles" />
              </span>
              <div>
                <h3>Enrich account</h3>
                <span className="sub">{accountName}</span>
              </div>
              <button type="button" className="x" onClick={close} aria-label="Close">
                <Icon name="x" />
              </button>
            </div>

            <div className="modal-b">
              {status === "found" && (
                <div className="note">
                  <Icon name="sparkles" />
                  <span>
                    <b>Auto-filled from People Data Labs.</b> Review before saving — nothing is
                    written until you save.
                  </span>
                </div>
              )}
              {status === "not_found" && (
                <div className="note">
                  <Icon name="sparkles" />
                  <span>
                    <b>No PDL match for this account.</b> Existing values are shown below, unchanged.
                  </span>
                </div>
              )}
              {status === "error" && (
                <div className="note">
                  <Icon name="sparkles" />
                  <span>
                    <b>Couldn&rsquo;t reach PDL</b> ({enrichError}). Existing values are shown below,
                    unchanged.
                  </span>
                </div>
              )}

              <div className="fsec">Company</div>
              <div className="fgrid">
                <div className="field full">
                  <label htmlFor="enrich-name">
                    Company name<span className="req"> *</span>
                  </label>
                  <input id="enrich-name" name="name" required defaultValue={nameDefault} />
                </div>
                <div className="field">
                  <label htmlFor="enrich-domain">Domain</label>
                  <input id="enrich-domain" name="domain" defaultValue={domainDefault} />
                </div>
                <div className="field">
                  <label htmlFor="enrich-lifecycle">Status</label>
                  <Select id="enrich-lifecycle" name="lifecycleStatus" defaultValue={lifecycleStatus} options={LIFECYCLE.map((v) => ({ value: v, label: v }))} />
                </div>
              </div>

              <CustomFieldInputs fields={fieldDefs} values={mergedCustomFields} />
              {revenueCaption && (
                <span style={{ fontSize: 10.5, color: "var(--t40)", marginTop: -6, display: "block" }}>
                  {revenueCaption}
                </span>
              )}
            </div>

            <div className="modal-f">
              {saveError && <span className="err">{saveError}</span>}
              <div className="sp" />
              <button type="button" className="pillbtn" onClick={close} disabled={pending}>
                Cancel
              </button>
              <button type="submit" className="pillbtn grad" disabled={pending}>
                <Icon name="note" />
                {pending ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
