"use client";
/* Add a Contact scoped to one Account — the Deals-mode counterpart to components/crm/NewLead.tsx's
   two-step "email first, then Enrich (Prospeo) or Fill manually" flow. Unlike NewLead, accountId is
   fixed (this button only ever appears on that Account's own detail page), not a picked field, and
   Contact has a real typed lastName column (Lead doesn't) so it gets its own input here rather than
   riding along in customFields. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/crm/icons";
import { createContact, enrichContactByEmail } from "@/app/d/actions";
import type { MappedContactFields } from "@/lib/prospeo/mapContact";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function NewContact({ accountId }: { accountId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"email" | "form">("email");
  const [email, setEmail] = useState("");
  const [emailErr, setEmailErr] = useState<string | null>(null);
  const [enrichStatus, setEnrichStatus] = useState<"idle" | "found" | "not_found" | "error">("idle");
  const [enrichResult, setEnrichResult] = useState<MappedContactFields | null>(null);
  const [enrichError, setEnrichError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function reset() {
    setStep("email");
    setEmail("");
    setEmailErr(null);
    setEnrichStatus("idle");
    setEnrichResult(null);
    setEnrichError(null);
    setError(null);
  }

  function close() {
    if (pending) return;
    setOpen(false);
    reset();
  }

  function validateEmail(): boolean {
    if (!EMAIL_RE.test(email.trim())) {
      setEmailErr("Enter a valid email to continue.");
      return false;
    }
    return true;
  }

  function proceedManual() {
    if (!validateEmail()) return;
    setEnrichStatus("idle");
    setEnrichResult(null);
    setStep("form");
  }

  function proceedEnrich() {
    if (!validateEmail()) return;
    start(async () => {
      const res = await enrichContactByEmail(accountId, email.trim());
      if (res.ok && res.found) {
        setEnrichResult(res.fields);
        setEnrichStatus("found");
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

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);
    start(async () => {
      const res = await createContact(fd);
      if (res.ok) {
        setOpen(false);
        reset();
        router.refresh();
      } else {
        setError(res.error);
      }
    });
  }

  return (
    <>
      <button className="pillbtn" onClick={() => setOpen(true)}>
        <Icon name="plus" />
        Add contact
      </button>

      {open && step === "email" && (
        <div className="modal-overlay">
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-h">
              <span className="ic">
                <Icon name="users" />
              </span>
              <div>
                <h3>Add contact</h3>
                <span className="sub">Start with their email</span>
              </div>
              <button type="button" className="x" onClick={close} aria-label="Close">
                <Icon name="x" />
              </button>
            </div>

            <div className="modal-b">
              <div className="field full">
                <label htmlFor="contact-email">
                  Email<span className="req"> *</span>
                </label>
                <input
                  id="contact-email"
                  type="email"
                  autoFocus
                  placeholder="name@company.com"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (emailErr) setEmailErr(null);
                  }}
                  onKeyDown={(e) => e.key === "Enter" && proceedEnrich()}
                />
                {emailErr && <span className="err">{emailErr}</span>}
              </div>
              <div className="note">
                <Icon name="sparkles" />
                <span>
                  <b>Enrich</b> resolves job title + contact details from the email via Prospeo.{" "}
                  <b>Fill manually</b> skips straight to the full form.
                </span>
              </div>
            </div>

            <div className="modal-f">
              <div className="sp" />
              <button type="button" className="pillbtn" onClick={proceedManual} disabled={pending}>
                Fill manually
              </button>
              <button type="button" className="pillbtn grad" onClick={proceedEnrich} disabled={pending}>
                <Icon name="sparkles" />
                {pending ? "Enriching…" : "Enrich"}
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
                <h3>Add contact</h3>
                <button type="button" className="sub linklike" onClick={() => setStep("email")}>
                  ← change email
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
                    <b>Auto-filled from Prospeo.</b> Check the details below before saving.
                  </span>
                </div>
              )}
              {enrichStatus === "not_found" && (
                <div className="note">
                  <Icon name="sparkles" />
                  <span>
                    <b>No Prospeo match for this email.</b> Fill in what you know below — the email
                    is already saved.
                  </span>
                </div>
              )}
              {enrichStatus === "error" && (
                <div className="note">
                  <Icon name="sparkles" />
                  <span>
                    <b>Couldn&rsquo;t reach Prospeo</b> ({enrichError}). Fill in what you know below
                    — the email is already saved.
                  </span>
                </div>
              )}

              <input type="hidden" name="accountId" value={accountId} />

              <div className="fsec">Person</div>
              <div className="fgrid">
                <div className="field">
                  <label htmlFor="contact-firstName">
                    First name<span className="req"> *</span>
                  </label>
                  <input id="contact-firstName" name="firstName" required placeholder="Eleanor" />
                </div>
                <div className="field">
                  <label htmlFor="contact-lastName">Last name</label>
                  <input id="contact-lastName" name="lastName" placeholder="Vance" defaultValue={enrichResult?.lastName ?? undefined} />
                </div>
                <input type="hidden" name="email" value={email} />
                <div className="field">
                  <label>Email</label>
                  <input value={email} readOnly disabled />
                </div>
                <div className="field">
                  <label htmlFor="contact-phone">Phone</label>
                  <input id="contact-phone" name="cf_phone" placeholder="+1 555 000 0000" defaultValue={enrichResult?.customFields.phone ?? undefined} />
                </div>
                <div className="field">
                  <label htmlFor="contact-linkedin">LinkedIn</label>
                  <input id="contact-linkedin" name="cf_linkedin" placeholder="linkedin.com/in/eleanor" defaultValue={enrichResult?.customFields.linkedin ?? undefined} />
                </div>
              </div>

              {/* job_title is the only other field Prospeo can find here — not shown on this
                  curated create form, but still saved via a hidden input so an enrichment match
                  isn't thrown away; a rep can fill it in on the contact's own page afterward. */}
              {enrichResult?.customFields.job_title && <input type="hidden" name="cf_job_title" value={enrichResult.customFields.job_title} />}
              {enrichResult?.verifiedEmail && <input type="hidden" name="verifiedEmail" value={enrichResult.verifiedEmail} />}
            </div>

            <div className="modal-f">
              {error && <span className="err">{error}</span>}
              <div className="sp" />
              <button type="button" className="pillbtn" onClick={close} disabled={pending}>
                Cancel
              </button>
              <button type="submit" className="pillbtn grad" disabled={pending}>
                <Icon name="plus" />
                {pending ? "Saving…" : "Add contact"}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
