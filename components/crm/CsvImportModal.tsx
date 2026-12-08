"use client";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Papa from "papaparse";
import { Icon, type IconName } from "./icons";
import { Select } from "./Select";
import { importLeadsCsv, type ImportResult } from "@/app/o/enrichment/actions";
import {
  CRM_FIELDS,
  guessMapping,
  applyMapping,
  missingRequired,
  type FieldMapping,
} from "@/lib/leads/field-mapping";

type Step = "select" | "map" | "result";

export default function CsvImportModal({
  label = "Import CSV",
  icon = "plus",
  dark = true,
}: {
  /** Trigger button text. */
  label?: string;
  /** Trigger button icon. */
  icon?: IconName;
  /** Trigger button style — filled (pillbtn dark) vs outline (pillbtn). */
  dark?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("select");
  const [fileName, setFileName] = useState<string | null>(null);
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [mapping, setMapping] = useState<FieldMapping>({});
  const [selectError, setSelectError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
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
  const invalidCount = useMemo(
    () => mappedRows.filter((r) => missingRequired(r).length > 0).length,
    [mappedRows]
  );
  const validCount = mappedRows.length - invalidCount;

  function submit() {
    start(async () => {
      const res = await importLeadsCsv(rows, mapping);
      setResult(res);
      setStep("result");
      if (res.ok) router.refresh();
    });
  }

  return (
    <>
      <button className={dark ? "pillbtn dark" : "pillbtn"} onClick={openModal}>
        <Icon name={icon} />
        {label}
      </button>

      {open && (
        <div className="modal-overlay" onClick={close}>
          <div className="modal" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-h">
              <span className="ic">
                <Icon name="box" />
              </span>
              <div>
                <h3>Import leads from CSV</h3>
                <span className="sub">
                  {step === "select" && "Choose a file"}
                  {step === "map" && "Match columns to lead fields"}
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
                  <label
                    className="pillbtn dark"
                    style={{ cursor: "pointer", display: "inline-flex" }}
                  >
                    <Icon name="plus" />
                    Choose CSV
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      hidden
                      onChange={(e) => onFile(e.target.files?.[0] ?? null)}
                    />
                  </label>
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
                    {CRM_FIELDS.map((f) => (
                      <div
                        key={f.key}
                        style={{ display: "flex", alignItems: "center", gap: 10 }}
                      >
                        <div style={{ width: 110, fontSize: 12, fontWeight: 600, color: "var(--t72)" }}>
                          {f.label}
                          {f.required && <span className="req"> *</span>}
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
                          {CRM_FIELDS.slice(0, 4).map((f) => (
                            <th key={f.key}>{f.label}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {mappedRows.slice(0, 5).map((r, i) => {
                          const bad = missingRequired(r).length > 0;
                          return (
                            <tr key={i} style={bad ? { background: "rgba(239,68,68,0.06)" } : undefined}>
                              {CRM_FIELDS.slice(0, 4).map((f) => (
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
                      <b>{validCount}</b> of <b>{mappedRows.length}</b> rows ready to import.
                      {invalidCount > 0 && (
                        <>
                          {" "}
                          <b>{invalidCount}</b> will be skipped — missing a required field.
                          You&rsquo;ll get the full list after import.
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
                  <button
                    type="button"
                    className="pillbtn grad"
                    onClick={submit}
                    disabled={pending || validCount === 0}
                  >
                    <Icon name="bolt" />
                    {pending ? "Importing…" : `Import ${validCount} lead${validCount === 1 ? "" : "s"}`}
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
                        Imported <b>{result.imported}</b> lead{result.imported === 1 ? "" : "s"}.
                        {result.skipped > 0 && (
                          <>
                            {" "}
                            Skipped <b>{result.skipped}</b> row{result.skipped === 1 ? "" : "s"}.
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
                  {result.ok && result.errors.length > 0 && (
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
                            {result.errors.map((e) => (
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
                  {!result.ok || result.errors.length > 0 ? (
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
