"use client";
/* "Enrich" button on an existing Contact's detail page (reached from an Account's Contacts list)
   — pulls person data from whichever vendor the rep picks, Prospeo or Lusha, exactly the same
   two-vendor choice New Lead's intake step offers (components/crm/NewLead.tsx). Both vendors here
   look up by first name + last name + the contact's own account's domain (server-resolved in
   app/d/actions.ts's enrichContactProspeo/enrichContactLusha — not client-supplied, so a tampered
   form field can't redirect the lookup), since Lusha has no email-keyed lookup in this app and
   using the same identifier for both vendors keeps the two buttons symmetric.

   Different from NewContact.tsx's own Prospeo-only "Add contact" flow: that one enriches DURING
   creation, by email, before a contact row exists. This one enriches an EXISTING contact, by
   name+company, and — like EnrichAccount.tsx — always pre-fills the review form with a MERGE of
   the contact's current customFields and the vendor's findings (vendor only overrides keys it
   actually found), since updateContactRecord (lib/db/deals-write.ts) replaces the whole
   customFields column on save rather than merging one key at a time. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import { enrichContactProspeo, enrichContactTreg, enrichContactLusha, updateContact } from "@/app/d/actions";
import type { MappedContactFields } from "@/lib/prospeo/mapContact";
import CustomFieldInputs, { type FieldDef } from "@/components/crm/CustomFieldInputs";

type Vendor = "Prospeo" | "Treg" | "Lusha";

export default function EnrichContact({
  contactId,
  firstName,
  lastName,
  email,
  fieldDefs = [],
  customFields,
}: {
  contactId: string;
  firstName: string;
  lastName: string | null;
  email: string | null;
  fieldDefs?: FieldDef[];
  customFields: Record<string, unknown> | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"pick" | "review">("pick");
  const [vendor, setVendor] = useState<Vendor | null>(null);
  const [status, setStatus] = useState<"idle" | "found" | "not_found" | "error">("idle");
  const [result, setResult] = useState<MappedContactFields | null>(null);
  const [enrichError, setEnrichError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function close() {
    if (pending) return;
    setOpen(false);
    setStep("pick");
    setVendor(null);
    setStatus("idle");
    setResult(null);
    setEnrichError(null);
    setSaveError(null);
  }

  function runEnrich(v: Vendor) {
    start(async () => {
      const res = await (v === "Prospeo" ? enrichContactProspeo(contactId) : v === "Treg" ? enrichContactTreg(contactId) : enrichContactLusha(contactId));
      setVendor(v);
      if (res.ok && res.found) {
        setResult(res.fields);
        setStatus("found");
      } else if (res.ok) {
        setResult(null);
        setStatus("not_found");
      } else {
        setResult(null);
        setEnrichError(res.error);
        setStatus("error");
      }
      setStep("review");
    });
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaveError(null);
    const fd = new FormData(e.currentTarget);
    start(async () => {
      const res = await updateContact(contactId, fd);
      if (res.ok) {
        setOpen(false);
        router.refresh();
      } else {
        setSaveError(res.error);
      }
    });
  }

  const mergedCustomFields = { ...(customFields ?? {}) };
  for (const [key, value] of Object.entries(result?.customFields ?? {})) {
    if (fieldDefs.some(f => f.key === key) && !String(mergedCustomFields[key] ?? "").trim()) mergedCustomFields[key] = value;
  }
  const lastNameDefault = lastName || result?.lastName || "";
  const emailDefault = email || result?.verifiedEmail || "";

  return (
    <>
      <button className="pillbtn" onClick={() => setOpen(true)} disabled={pending}>
        <Icon name="sparkles" />
        {pending && !open ? "Enriching…" : "Enrich"}
      </button>

      {open && step === "pick" && (
        <div className="modal-overlay" onClick={close}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-h">
              <span className="ic">
                <Icon name="sparkles" />
              </span>
              <div>
                <h3>Enrich contact</h3>
                <span className="sub">{[firstName, lastName].filter(Boolean).join(" ")}</span>
              </div>
              <button type="button" className="x" onClick={close} aria-label="Close">
                <Icon name="x" />
              </button>
            </div>

            <div className="modal-b">
              <div className="note">
                <Icon name="sparkles" />
                <span>
                  Find missing contact details using the contact&rsquo;s name and account domain. Provider charges may apply. Review before saving —
                  nothing is written until you save.
                </span>
              </div>
            </div>

            <div className="modal-f">
              <div className="sp" />
              <button type="button" className="pillbtn" onClick={close} disabled={pending}>
                Cancel
              </button>
              <button type="button" className="pillbtn" onClick={() => runEnrich("Prospeo")} disabled={pending}>
                <Icon name="sparkles" />
                {pending && vendor === "Prospeo" ? "Enriching…" : "Prospeo"}
              </button>
              <button type="button" className="pillbtn" onClick={() => runEnrich("Treg")} disabled={pending}>Treg</button>
              <button type="button" className="pillbtn grad" onClick={() => runEnrich("Lusha")} disabled={pending}>
                <Icon name="sparkles" />
                {pending && vendor === "Lusha" ? "Enriching…" : "Lusha"}
              </button>
            </div>
          </div>
        </div>
      )}

      {open && step === "review" && (
        <div className="modal-overlay" onClick={close}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
            <div className="modal-h">
              <span className="ic">
                <Icon name="sparkles" />
              </span>
              <div>
                <h3>Enrich contact</h3>
                <button type="button" className="sub linklike" onClick={() => setStep("pick")}>
                  ← try another vendor
                </button>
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
                    <b>Auto-filled from {vendor}.</b> Review before saving — nothing is written
                    until you save.
                  </span>
                </div>
              )}
              {status === "not_found" && (
                <div className="note">
                  <Icon name="sparkles" />
                  <span>
                    <b>No {vendor} match for this contact.</b> Existing values are shown below,
                    unchanged.
                  </span>
                </div>
              )}
              {status === "error" && (
                <div className="note">
                  <Icon name="sparkles" />
                  <span>
                    <b>Couldn&rsquo;t reach {vendor}</b> ({enrichError}). Existing values are shown
                    below, unchanged.
                  </span>
                </div>
              )}

              <div className="fsec">Person</div>
              <div className="fgrid">
                <div className="field">
                  <label htmlFor="enrich-contact-firstName">
                    First name<span className="req"> *</span>
                  </label>
                  <input id="enrich-contact-firstName" name="firstName" required defaultValue={firstName} />
                </div>
                <div className="field">
                  <label htmlFor="enrich-contact-lastName">Last name</label>
                  <input id="enrich-contact-lastName" name="lastName" defaultValue={lastNameDefault} />
                </div>
                <div className="field">
                  <label htmlFor="enrich-contact-email">
                    Email<span className="req"> *</span>
                  </label>
                  <input id="enrich-contact-email" name="email" type="email" required defaultValue={emailDefault} />
                </div>
              </div>

              <CustomFieldInputs fields={fieldDefs} values={mergedCustomFields} />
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
