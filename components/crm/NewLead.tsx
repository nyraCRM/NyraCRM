"use client";
/* New Lead modal — two-step intake, then enrich-or-fill.
   Direct ask (this session): switched the intake step from "start with their email" to "start
   with First Name / Last Name / Company website" — since both enrichment vendors below key off
   name + company, not email, this data has to be collected before either vendor button can run.
   Two separate vendor buttons (Prospeo, Lusha) call their own server action
   (app/o/leads/actions.ts's enrichLeadByNameAndCompanyProspeo()/…Lusha()) and land on the exact
   same MappedLeadFields shape, so the form step below doesn't care which vendor found the data —
   only whether it did. Email is no longer collected up front and pre-locked into the form; it's
   now an editable field in the form step itself (pre-filled from whichever vendor found one),
   since createLead() still requires it at save time regardless of enrichment outcome. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "./icons";
import { Select } from "./Select";
import { createLead, enrichLeadByNameAndCompanyProspeo, enrichLeadByNameAndCompanyLusha, type EnrichLeadResult, type Duplicate } from "@/app/o/leads/actions";
import type { MappedLeadFields } from "@/lib/prospeo/mapLead";

type Vendor = "Prospeo" | "Lusha";

function Field({
  name,
  label,
  required,
  full,
  type = "text",
  placeholder,
  defaultValue,
  value,
  onChange,
  autoFocus,
}: {
  name: string;
  label: string;
  required?: boolean;
  full?: boolean;
  type?: string;
  placeholder?: string;
  defaultValue?: string;
  value?: string;
  onChange?: (v: string) => void;
  autoFocus?: boolean;
}) {
  return (
    <div className={"field" + (full ? " full" : "")}>
      <label htmlFor={name}>
        {label}
        {required && <span className="req"> *</span>}
      </label>
      <input
        id={name}
        name={name}
        type={type}
        required={required}
        placeholder={placeholder}
        defaultValue={value === undefined ? defaultValue : undefined}
        value={value}
        onChange={onChange ? (e) => onChange(e.target.value) : undefined}
        autoFocus={autoFocus}
      />
    </div>
  );
}

export default function NewLead({ sources = [] }: { sources?: string[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"intake" | "form">("intake");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [companyWebsite, setCompanyWebsite] = useState("");
  const [email, setEmail] = useState("");
  const [source, setSource] = useState("");
  const [intakeErr, setIntakeErr] = useState<string | null>(null);
  const [enrichVendor, setEnrichVendor] = useState<Vendor | null>(null);
  const [enrichStatus, setEnrichStatus] = useState<"idle" | "found" | "not_found" | "error">("idle");
  const [enrichResult, setEnrichResult] = useState<MappedLeadFields | null>(null);
  const [enrichError, setEnrichError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<Duplicate | null>(null);
  const [pendingFd, setPendingFd] = useState<FormData | null>(null);
  const [pending, start] = useTransition();

  function reset() {
    setStep("intake");
    setFirstName("");
    setLastName("");
    setCompanyWebsite("");
    setEmail("");
    setSource("");
    setIntakeErr(null);
    setEnrichVendor(null);
    setEnrichStatus("idle");
    setEnrichResult(null);
    setEnrichError(null);
    setError(null);
    setDuplicate(null);
    setPendingFd(null);
  }

  function close() {
    if (pending) return;
    setOpen(false);
    reset();
  }

  function proceedManual() {
    if (!firstName.trim()) {
      setIntakeErr("Enter at least a first name to continue.");
      return;
    }
    setIntakeErr(null);
    setEnrichVendor(null);
    setEnrichStatus("idle");
    setEnrichResult(null);
    setStep("form");
  }

  function proceedEnrich(vendor: Vendor) {
    if (!firstName.trim() || !lastName.trim() || !companyWebsite.trim()) {
      setIntakeErr(`${vendor} needs first name, last name, and company website to search.`);
      return;
    }
    setIntakeErr(null);
    start(async () => {
      const enrich = vendor === "Prospeo" ? enrichLeadByNameAndCompanyProspeo : enrichLeadByNameAndCompanyLusha;
      const res: EnrichLeadResult = await enrich(firstName.trim(), lastName.trim(), companyWebsite.trim());
      setEnrichVendor(vendor);
      if (res.ok && res.found) {
        setEnrichResult(res.fields);
        setEnrichStatus("found");
        if (res.fields.verifiedEmail) setEmail(res.fields.verifiedEmail);
      } else if (res.ok) {
        setEnrichResult(null);
        setEnrichStatus("not_found");
      } else {
        setEnrichResult(null);
        setEnrichError(res.error);
        setEnrichStatus("error");
      }
      setStep("form");
    });
  }

  function run(fd: FormData) {
    start(async () => {
      const res = await createLead(fd);
      if (res.ok) {
        setOpen(false);
        reset();
        router.refresh();
      } else {
        setError(res.error);
        setDuplicate(res.duplicate ?? null);
        setPendingFd(res.duplicate ? fd : null);
      }
    });
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setDuplicate(null);
    run(new FormData(e.currentTarget));
  }

  function createAnyway() {
    if (!pendingFd) return;
    pendingFd.set("force", "1");
    setDuplicate(null);
    run(pendingFd);
  }

  // Step-1 name/website are the baseline defaults for these two custom fields — enrichment (when
  // it finds something) overrides them, since a vendor match can correct a typo or fill in the
  // canonical form; a manual/not-found path keeps what the rep already typed in step 1.
  const customFieldValues = {
    ...(lastName ? { last_name: lastName } : {}),
    ...(companyWebsite ? { website: companyWebsite } : {}),
    ...(enrichResult?.customFields ?? {}),
  };
  // The create form only ever shows First/Last name, Email, Phone, LinkedIn — but enrichment can
  // turn up plenty more (job title, organisation, industry, employee count…). Rather than throwing
  // that away, it still rides along as hidden inputs so a Prospeo/Lusha match isn't wasted just
  // because the rep never sees those fields. "phone"/"mobile" are excluded — both are vestigial
  // duplicates of the typed verifiedPhone column this form's visible Phone field already covers.
  const EXPLICIT_CF_KEYS = new Set(["last_name", "linkedin", "phone", "mobile"]);
  const hiddenCustomFields = Object.entries(customFieldValues).filter(
    (entry): entry is [string, string] => !EXPLICIT_CF_KEYS.has(entry[0]) && typeof entry[1] === "string" && entry[1] !== ""
  );

  return (
    <>
      <button className="pillbtn dark" onClick={() => setOpen(true)}>
        <Icon name="plus" />
        New lead
      </button>

      {open && step === "intake" && (
        <div className="modal-overlay">
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-h">
              <span className="ic">
                <Icon name="users" />
              </span>
              <div>
                <h3>New lead</h3>
                <span className="sub">Start with their name and company</span>
              </div>
              <button type="button" className="x" onClick={close} aria-label="Close">
                <Icon name="x" />
              </button>
            </div>

            <div className="modal-b">
              <div className="fgrid">
                <Field name="_firstName" label="First name" required placeholder="Eleanor" value={firstName} onChange={setFirstName} autoFocus />
                <Field name="_lastName" label="Last name" placeholder="Vance" value={lastName} onChange={setLastName} />
              </div>
              <div className="field full">
                <label htmlFor="lead-website">Company website</label>
                <input
                  id="lead-website"
                  placeholder="acme.com"
                  value={companyWebsite}
                  onChange={(e) => setCompanyWebsite(e.target.value)}
                />
              </div>
              {intakeErr && <span className="err">{intakeErr}</span>}
              <div className="note">
                <Icon name="sparkles" />
                <span>
                  <b>Prospeo</b> or <b>Lusha</b> resolve contact + company details from the name and
                  website (both need all three fields above). <b>Fill manually</b> skips straight to
                  the full form.
                </span>
              </div>
            </div>

            <div className="modal-f">
              <div className="sp" />
              <button type="button" className="pillbtn" onClick={proceedManual} disabled={pending}>
                Fill manually
              </button>
              <button type="button" className="pillbtn" onClick={() => proceedEnrich("Prospeo")} disabled={pending}>
                <Icon name="sparkles" />
                {pending && enrichVendor === "Prospeo" ? "Enriching…" : "Prospeo"}
              </button>
              <button type="button" className="pillbtn grad" onClick={() => proceedEnrich("Lusha")} disabled={pending}>
                <Icon name="sparkles" />
                {pending && enrichVendor === "Lusha" ? "Enriching…" : "Lusha"}
              </button>
            </div>
          </div>
        </div>
      )}

      {open && step === "form" && (
        <div className="modal-overlay">
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
            <div className="modal-h">
              <span className="ic">
                <Icon name="users" />
              </span>
              <div>
                <h3>New lead</h3>
                <button type="button" className="sub linklike" onClick={() => setStep("intake")}>
                  ← back
                </button>
              </div>
              <button type="button" className="x" onClick={close} aria-label="Close">
                <Icon name="x" />
              </button>
            </div>

            <div className="modal-b">
              {enrichStatus === "found" && (
                <div className="note">
                  <Icon name="sparkles" />
                  <span>
                    <b>Auto-filled from {enrichVendor}.</b> Check the details below before saving.
                  </span>
                </div>
              )}
              {enrichStatus === "not_found" && (
                <div className="note">
                  <Icon name="sparkles" />
                  <span>
                    <b>No {enrichVendor} match.</b> Fill in what you know below.
                  </span>
                </div>
              )}
              {enrichStatus === "error" && (
                <div className="note">
                  <Icon name="sparkles" />
                  <span>
                    <b>Couldn&rsquo;t reach {enrichVendor}</b> ({enrichError}). Fill in what you know
                    below.
                  </span>
                </div>
              )}

              <div className="fsec">Person</div>
              <div className="fgrid">
                <Field name="firstName" label="First name" required placeholder="Eleanor" defaultValue={enrichResult?.firstName ?? firstName} />
                <Field name="cf_last_name" label="Last name" placeholder="Vance" defaultValue={typeof customFieldValues.last_name === "string" ? customFieldValues.last_name : undefined} />
                <Field name="email" label="Email" type="email" required placeholder="name@company.com" defaultValue={email} />
                <Field name="verifiedPhone" label="Phone" type="tel" placeholder="+1 555 000 0000" defaultValue={enrichResult?.verifiedPhone ?? undefined} />
                <Field name="cf_linkedin" label="LinkedIn" placeholder="linkedin.com/in/eleanor" defaultValue={enrichResult?.customFields.linkedin ?? undefined} />
                {sources.length > 0 && (
                  <div className="field">
                    <label htmlFor="new-lead-source">Source</label>
                    <Select
                      id="new-lead-source"
                      value={source}
                      onChange={setSource}
                      placeholder="— None —"
                      options={sources.map((s) => ({ value: s, label: s }))}
                    />
                  </div>
                )}
              </div>
              <input type="hidden" name="sourceLabel" value={source} />

              {hiddenCustomFields.map(([k, v]) => (
                <input key={k} type="hidden" name={`cf_${k}`} value={v} />
              ))}
              {enrichResult?.verifiedEmail && <input type="hidden" name="verifiedEmail" value={enrichResult.verifiedEmail} />}
              {enrichStatus === "found" && <input type="hidden" name="enrichmentStatus" value="Enriched" />}
              {enrichStatus === "found" && enrichVendor && <input type="hidden" name="enrichmentSource" value={enrichVendor} />}

              {duplicate && (
                <div className="dup-warning">
                  <Icon name="alert" />
                  <span>
                    Possible duplicate: <a href={duplicate.href} target="_blank" rel="noreferrer">{duplicate.label}</a>
                  </span>
                  <button type="button" onClick={createAnyway} disabled={pending}>
                    {pending ? "Creating…" : "Create anyway"}
                  </button>
                </div>
              )}
            </div>

            <div className="modal-f">
              {error && !duplicate && <span className="err">{error}</span>}
              <div className="sp" />
              <button type="button" className="pillbtn" onClick={close} disabled={pending}>
                Cancel
              </button>
              <button type="submit" className="pillbtn grad" disabled={pending}>
                <Icon name="plus" />
                {pending ? "Saving…" : "Create lead"}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
