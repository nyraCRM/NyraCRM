"use client";
/* CSV → dial queue import — modeled on CsvImportModal.tsx's proven select/map/result flow, but a
   separate component rather than a shared one: this import's validity rule is different (a row
   just needs a phone number, not email/lead-source — CRM_FIELDS' `required` flags are the wrong
   fit here) and it appends to the caller's own queue instead of creating standalone leads. */
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Papa from "papaparse";
import { Icon } from "./icons";
import { Select } from "./Select";
import { importDialQueueCsv } from "@/app/o/calls/queue-actions";
import { CRM_FIELDS, guessMapping, applyMapping, type FieldMapping } from "@/lib/leads/field-mapping";

type Step = "select" | "map" | "result";
type Result = Awaited<ReturnType<typeof importDialQueueCsv>>;

// Dial imports don't use Lead source at all, and Last name isn't required the way the plain lead
// importer requires it (a phone-only row can still match an existing lead by phone).
const DIAL_FIELDS = CRM_FIELDS.filter((f) => f.key !== "leadSource");

export default function DialCsvImportModal() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("select");
  const [fileName, setFileName] = useState<string | null>(null);
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [mapping, setMapping] = useState<FieldMapping>({});
  const [selectError, setSelectError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [pending, start] = useTransition();

  function reset() {
    setStep("select");
    setFileName(null);
    setHeaders([]);
    setRows([]);
    setMapping({});
    setSelectError(null);
    setResult(null);
  }

  function openModal() {
    reset();
    setOpen(true);
  }

  function close() {
    if (pending) return;
    setOpen(false);
  }

  function onFile(f: File | null) {
    setSelectError(null);
    if (!f) return;
    setFileName(f.name);
    Papa.parse<Record<string, unknown>>(f, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.trim(),
      complete: (res) => {
        const hdrs = res.meta.fields ?? [];
        const data = res.data.filter((r) => r && typeof r === "object");
        if (!hdrs.length || !data.length) {
          setSelectError("Couldn't find any columns or rows in that file — check it's a valid CSV.");
          return;
        }
        setHeaders(hdrs);
        setRows(data);
        setMapping(guessMapping(hdrs));
        setStep("map");
      },
      error: (err) => setSelectError(err.message || "Failed to read that file."),
    });
  }

  const mappedRows = useMemo(() => rows.map((r) => applyMapping(r, mapping)), [rows, mapping]);
  // Client-side preview only checks phone — the only rule that's true regardless of what's in the
  // database. Whether a phone-having-but-name-missing row can still go through (it matches an
  // existing lead) can only be known server-side, so that split shows up in the result screen's
  // per-row error list instead, same as the plain lead importer's own missing-field rows do.
  const invalidCount = useMemo(() => mappedRows.filter((r) => !r.phone).length, [mappedRows]);
  const validCount = mappedRows.length - invalidCount;

  function submit() {
    start(async () => {
      // M171 — bug fix: no try/catch here meant a thrown/rejected server-action call (e.g. a
      // Function timeout killing the request mid-flight) was an unhandled rejection — setResult/
      // setStep never ran, so the modal just silently sat on the mapping step with no feedback at
      // all. The server action itself is now wrapped too (queue-actions.ts), so this should mostly
      // be belt-and-suspenders, not the primary fix.
      try {
        const res = await importDialQueueCsv(rows, mapping);
        setResult(res);
        setStep("result");
        if (res.ok) router.refresh();
      } catch (e) {
        setResult({ ok: false, error: e instanceof Error ? e.message : "Import failed — check your connection and try again." });
        setStep("result");
      }
    });
  }

  return (
    <>
      <button className="pillbtn" onClick={openModal}>
        <Icon name="plus" />
        Import CSV
      </button>

      {open && (
        <div className="modal-overlay" onClick={close}>
          <div className="modal" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-h">
              <span className="ic">
                <Icon name="box" />
              </span>
              <div>
                <h3>Import dials from CSV</h3>
                <span className="sub">
                  {step === "select" && "Choose a file"}
                  {step === "map" && "Match columns, then add to your queue"}
                  {step === "result" && "Done"}
                </span>
              </div>
              <button type="button" className="x" onClick={close} aria-label="Close">
                <Icon name="x" />
              </button>
            </div>

            {step === "select" && (
              <>
                <div className="modal-b">
                  <label className="pillbtn dark" style={{ cursor: "pointer", display: "inline-flex" }}>
                    <Icon name="plus" />
                    Choose CSV
                    <input type="file" accept=".csv,text/csv" hidden onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
                  </label>
                  <div className="note" style={{ marginTop: 12 }}>
                    <Icon name="sparkles" />
                    <span>
                      Each row needs a phone number. A row that matches an existing lead (by phone or email) gets
                      queued as-is; anything else creates a new lead first, owned by you.
                    </span>
                  </div>
                  {selectError && (
                    <div className="note" style={{ marginTop: 12 }}>
                      <Icon name="sparkles" />
                      <span>{selectError}</span>
                    </div>
                  )}
                </div>
                <div className="modal-f">
                  <div className="sp" />
                  <button type="button" className="pillbtn" onClick={close}>
                    Cancel
                  </button>
                </div>
              </>
            )}

            {step === "map" && (
              <>
                <div className="modal-b">
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
                    <span className="chip">
                      <Icon name="file" />
                      {fileName}
                    </span>
                    <span className="chip">{rows.length} rows</span>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {DIAL_FIELDS.map((f) => (
                      <div key={f.key} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <div style={{ width: 110, fontSize: 12, fontWeight: 600, color: "var(--t72)" }}>
                          {f.label}
                          {f.key === "phone" && <span className="req"> *</span>}
                        </div>
                        <Select
                          value={mapping[f.key] ?? ""}
                          onChange={(v) => setMapping((m) => ({ ...m, [f.key]: v || undefined }))}
                          style={{ flex: 1, width: "auto" }}
                          options={[{ value: "", label: "— not mapped —" }, ...headers.map((h) => ({ value: h, label: h }))]}
                        />
                      </div>
                    ))}
                  </div>

                  <div style={{ height: 14 }} />
                  <div className="tablewrap" style={{ border: "1px solid var(--hair)", borderRadius: "var(--r-md)" }}>
                    <table>
                      <thead>
                        <tr>
                          {DIAL_FIELDS.slice(0, 4).map((f) => (
                            <th key={f.key}>{f.label}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {mappedRows.slice(0, 5).map((r, i) => {
                          const bad = !r.phone;
                          return (
                            <tr key={i} style={bad ? { background: "rgba(239,68,68,0.06)" } : undefined}>
                              {DIAL_FIELDS.slice(0, 4).map((f) => (
                                <td key={f.key} style={{ color: r[f.key] ? "var(--t72)" : "var(--red)" }}>
                                  {r[f.key] ?? "missing"}
                                </td>
                              ))}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="note" style={{ marginTop: 12 }}>
                    <Icon name={invalidCount ? "sparkles" : "check"} />
                    <span>
                      <b>{validCount}</b> of <b>{mappedRows.length}</b> rows have a phone number.
                      {invalidCount > 0 && (
                        <>
                          {" "}
                          <b>{invalidCount}</b> will be skipped — no phone to dial. You&rsquo;ll get the full list after
                          import.
                        </>
                      )}
                    </span>
                  </div>
                </div>
                <div className="modal-f">
                  <button type="button" className="pillbtn" onClick={() => setStep("select")} disabled={pending}>
                    <Icon name="arrowleft" />
                    Choose different file
                  </button>
                  <div className="sp" />
                  <button type="button" className="pillbtn grad" onClick={submit} disabled={pending || validCount === 0}>
                    <Icon name="bolt" />
                    {pending ? "Importing…" : `Add ${validCount} to queue`}
                  </button>
                </div>
              </>
            )}

            {step === "result" && result && (
              <>
                <div className="modal-b">
                  {result.ok ? (
                    <div className="note">
                      <Icon name="check" />
                      <span>
                        Added <b>{result.data.queued}</b> to your queue ({result.data.matched} matched an existing
                        lead, {result.data.created} created new).
                        {result.data.skipped > 0 && (
                          <>
                            {" "}
                            Skipped <b>{result.data.skipped}</b> row{result.data.skipped === 1 ? "" : "s"}.
                          </>
                        )}
                      </span>
                    </div>
                  ) : (
                    <div className="note">
                      <Icon name="sparkles" />
                      <span>{result.error}</span>
                    </div>
                  )}
                  {result.ok && result.data.errors.length > 0 && (
                    <>
                      <div style={{ height: 12 }} />
                      <div className="fsec">Skipped rows</div>
                      <div className="tablewrap" style={{ border: "1px solid var(--hair)", borderRadius: "var(--r-md)" }}>
                        <table>
                          <thead>
                            <tr>
                              <th>Row</th>
                              <th>Reason</th>
                            </tr>
                          </thead>
                          <tbody>
                            {result.data.errors.map((e) => (
                              <tr key={e.row}>
                                <td>{e.row}</td>
                                <td style={{ color: "var(--t55)" }}>{e.reason}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </div>
                <div className="modal-f">
                  {!result.ok || result.data.errors.length > 0 ? (
                    <button type="button" className="pillbtn" onClick={() => setStep("select")}>
                      Try again
                    </button>
                  ) : (
                    <div />
                  )}
                  <div className="sp" />
                  <button type="button" className="pillbtn grad" onClick={close}>
                    Done
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
