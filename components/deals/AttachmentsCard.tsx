"use client";
/* Opportunity detail page's "Attachments" card — real files (uploaded straight to Vercel Blob,
   see app/api/attachments/upload/route.ts) or plain hyperlinks (Notion, Drive, anything already
   hosted elsewhere). No local optimistic list state — same convention as EditableCard/LogActivity:
   a successful mutation calls router.refresh() and the server re-renders with the fresh list. */
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { upload } from "@vercel/blob/client";
import { Icon } from "@/components/crm/icons";
import { EditPencil } from "@/components/crm/EditPencil";
import { FieldInput, type FieldCfg } from "@/components/crm/FieldInput";
import CustomFieldsCard from "@/components/crm/CustomFieldsCard";
import type { FieldDef } from "@/components/crm/CustomFieldInputs";
import { ATTACHMENT_CATEGORIES, ATTACHMENT_CATEGORY_LABELS, type AttachmentCategory } from "@/lib/db/attachments";

export type AttachmentView = {
  id: string;
  kind: "file" | "link";
  name: string;
  url: string;
  fileType: string | null;
  fileSize: number | null;
  /** M169 — item 13: MSA / order form tag, null for an ordinary attachment. */
  category: AttachmentCategory | null;
};

type Result = { ok: true; message?: string } | { ok: false; error: string };
type CreateInput = { kind: "file" | "link"; name: string; url: string; fileType?: string | null; fileSize?: number | null; category?: AttachmentCategory | null };

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Small (favicon-scale, 18px) file-type badge — colored square + 3-letter label, the same visual
 *  language Drive/Notion use for file icons. Matched by MIME type first, falling back to the
 *  extension for the odd case a browser doesn't report one. Images get an actual tiny thumbnail
 *  instead of a badge (cheap — it's already a public URL); anything unmatched falls back to the
 *  generic file icon rather than guessing at a label. */
type FileBadge = { label: string; bg: string } | "image" | null;

function fileBadge(fileType: string | null, name: string): FileBadge {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  const type = fileType ?? "";
  if (type === "application/pdf" || ext === "pdf") return { label: "PDF", bg: "#EF4444" };
  if (type.startsWith("image/") || ["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(ext)) return "image";
  if (type === "text/csv" || ext === "csv") return { label: "CSV", bg: "#3DD680" };
  if (type.includes("spreadsheet") || type === "application/vnd.ms-excel" || ["xls", "xlsx"].includes(ext)) return { label: "XLS", bg: "#3DD680" };
  if (type.includes("wordprocessingml") || type === "application/msword" || ["doc", "docx"].includes(ext)) return { label: "DOC", bg: "#1A8AF6" };
  if (type.includes("presentationml") || type === "application/vnd.ms-powerpoint" || ["ppt", "pptx"].includes(ext)) return { label: "PPT", bg: "#F28B68" };
  if (type === "text/plain" || ext === "txt") return { label: "TXT", bg: "#969696" };
  return null;
}

/** Leading icon for one attachment row — a real favicon for links (fetched by domain, Google's
 *  s2 favicon service, the same technique most CRMs/browsers use rather than hosting our own
 *  favicon scraper), a colored file-type badge or thumbnail for files. Falls back to the generic
 *  Icon glyph if a link's favicon 404s or a file type isn't recognized — never renders a bare
 *  unsized <svg> (that was the original bug: Icon has no intrinsic size of its own, so every
 *  usage needs the .attach-ic class or an explicit size, same as .pillbtn/.activitytile-ic do). */
function AttachmentIcon({ kind, name, url, fileType }: { kind: "file" | "link"; name: string; url: string; fileType: string | null }) {
  const [imgFailed, setImgFailed] = useState(false);

  if (kind === "link") {
    let domain = "";
    try {
      domain = new URL(url).hostname;
    } catch {
      /* stored URLs are already http(s)-validated server-side; this is just defensive */
    }
    if (imgFailed || !domain) return <Icon name="link" className="attach-ic" />;
    return (
      // eslint-disable-next-line @next/next/no-img-element -- tiny external favicon, not worth next/image's remote-pattern config
      <img
        src={`https://www.google.com/s2/favicons?sz=32&domain=${encodeURIComponent(domain)}`}
        alt=""
        width={16}
        height={16}
        style={{ borderRadius: 3, flexShrink: 0 }}
        onError={() => setImgFailed(true)}
      />
    );
  }

  const badge = fileBadge(fileType, name);
  if (badge === "image" && !imgFailed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- 18px list thumbnail, not worth next/image here
      <img src={url} alt="" width={18} height={18} style={{ objectFit: "cover", borderRadius: 4, flexShrink: 0 }} onError={() => setImgFailed(true)} />
    );
  }
  if (badge && badge !== "image") {
    return (
      <span
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          width: 18,
          height: 18,
          borderRadius: 4,
          flexShrink: 0,
          background: badge.bg,
          color: "#fff",
          fontFamily: "var(--mono)",
          fontSize: 6.5,
          fontWeight: 700,
          letterSpacing: "-0.02em",
        }}
      >
        {badge.label}
      </span>
    );
  }
  return <Icon name="file" className="attach-ic" />;
}

export default function AttachmentsCard({
  opportunityId,
  attachments,
  createAction,
  deleteAction,
  editable,
  span = 5,
  minHeight,
  extraFieldDefs,
  extraFieldCfgs,
  extraFieldValues,
  onSaveExtraFields,
}: {
  opportunityId: string;
  attachments: AttachmentView[];
  createAction: (opportunityId: string, input: CreateInput) => Promise<Result>;
  deleteAction: (opportunityId: string, attachmentId: string) => Promise<Result>;
  editable: boolean;
  /** 1-12 grid-column span within the parent .gridcfg grid (configurator mode). Default 5 matches
   *  this card's old hardcoded .gc2 weight. */
  span?: number;
  /** Optional min-height (px) from the resolved layout entry — see lib/record-layout/types.ts.
   *  Undefined = auto. */
  minHeight?: number;
  /** Admin fields pointed at the "Attachments" section (M151 follow-up: field-drop widened past
   *  MEDDPICC/Contact details/Additional details) — additive, same mechanism as every other card,
   *  just with this card's own small edit toggle since it doesn't wrap EditableCard. */
  extraFieldDefs?: FieldDef[];
  extraFieldCfgs?: FieldCfg[];
  extraFieldValues?: Record<string, unknown> | null;
  onSaveExtraFields?: (opportunityId: string, fd: FormData) => Promise<Result>;
}) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkName, setLinkName] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  // M169 — item 13: applies to whichever upload/link add happens next, same "set once, use on
  // next submit" shape as this card's other transient form state. Resets after each add.
  const [category, setCategory] = useState<AttachmentCategory | "">("");
  const [pending, start] = useTransition();
  const [editingFields, setEditingFields] = useState(false);
  const [fieldsError, setFieldsError] = useState<string | null>(null);
  const [fieldsPending, startFields] = useTransition();

  function submitFields(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!onSaveExtraFields) return;
    setFieldsError(null);
    const fd = new FormData(e.currentTarget);
    startFields(async () => {
      const res = await onSaveExtraFields(opportunityId, fd);
      if (res.ok) {
        setEditingFields(false);
        router.refresh();
      } else {
        setFieldsError(res.error);
      }
    });
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // lets the same file be re-selected later
    if (!file) return;
    setError(null);
    // Video isn't in the file picker's `accept` list, but that's advisory only — some file
    // managers let a user pick "All Files" anyway. Reject up front with a clear reason instead of
    // making them wait for the upload to fail server-side (app/api/attachments/upload's
    // allowedContentTypes doesn't include video/* either, so this is a friendlier front door, not
    // the only gate).
    if (file.type.startsWith("video/")) {
      setError("Video files aren't supported — upload a PDF, image, or document instead.");
      return;
    }
    setUploading(true);
    try {
      const blob = await upload(`attachments/${opportunityId}/${crypto.randomUUID()}-${file.name}`, file, {
        access: "public",
        handleUploadUrl: "/api/attachments/upload",
      });
      const res = await createAction(opportunityId, {
        kind: "file",
        name: file.name,
        url: blob.url,
        fileType: file.type || null,
        fileSize: file.size,
        category: category || null,
      });
      if (!res.ok) setError(res.error);
      else {
        setCategory("");
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  }

  function submitLink(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const name = linkName.trim();
    const url = linkUrl.trim();
    if (!name || !url) return;
    start(async () => {
      const res = await createAction(opportunityId, { kind: "link", name, url, category: category || null });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setLinkName("");
      setLinkUrl("");
      setLinkOpen(false);
      setCategory("");
      router.refresh();
    });
  }

  function handleDelete(id: string) {
    setError(null);
    start(async () => {
      const res = await deleteAction(opportunityId, id);
      if (!res.ok) setError(res.error);
      else router.refresh();
    });
  }

  return (
    <div className="card" style={{ gridColumn: `span ${span}`, minHeight }}>
      <div className="card-h">
        <h2>Attachments</h2>
        {editable && (
          <div className="r" style={{ gap: 8 }}>
            <select
              aria-label="Category for the next upload or link"
              value={category}
              onChange={(e) => setCategory(e.target.value as AttachmentCategory | "")}
              style={{ fontSize: 11.5 }}
            >
              <option value="">No category</option>
              {ATTACHMENT_CATEGORIES.map((c) => (
                <option key={c} value={c}>{ATTACHMENT_CATEGORY_LABELS[c]}</option>
              ))}
            </select>
            <button type="button" className="pillbtn" disabled={uploading} onClick={() => fileInputRef.current?.click()}>
              <Icon name="plus" /> {uploading ? "Uploading…" : "Upload"}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              hidden
              onChange={handleFileChange}
              accept="application/pdf,image/*,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv"
            />
          </div>
        )}
      </div>

      {attachments.length === 0 ? (
        <div style={{ padding: 18, fontSize: 12.5, color: "var(--t55)" }}>
          No attachments yet — upload a file or add a link to a Notion page, Drive doc, or anything else relevant to this deal.
        </div>
      ) : (
        <div>
          {attachments.map((a) => (
            <div className="assoc" key={a.id}>
              <AttachmentIcon kind={a.kind} name={a.name} url={a.url} fileType={a.fileType} />
              <a
                href={a.url}
                target="_blank"
                rel="noreferrer"
                style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
              >
                {a.name}
              </a>
              {a.category && (
                <span style={{ fontSize: 9.5, fontWeight: 600, color: "var(--t55)", background: "var(--hair)", borderRadius: 4, padding: "2px 6px", flexShrink: 0 }}>
                  {ATTACHMENT_CATEGORY_LABELS[a.category]}
                </span>
              )}
              {a.kind === "file" && a.fileSize != null && (
                <span style={{ fontSize: 11, color: "var(--t55)", flexShrink: 0 }}>{formatBytes(a.fileSize)}</span>
              )}
              {editable && (
                <button
                  type="button"
                  onClick={() => handleDelete(a.id)}
                  disabled={pending}
                  aria-label={`Remove ${a.name}`}
                  style={{ marginLeft: "auto", background: "none", border: "none", cursor: "pointer", color: "var(--t55)", flexShrink: 0, display: "flex" }}
                >
                  <Icon name="x" className="attach-ic" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {editable && (
        <div style={{ padding: "12px 18px 16px", borderTop: attachments.length ? "1px solid var(--hair)" : undefined }}>
          {linkOpen ? (
            <form onSubmit={submitLink} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="field">
                <label htmlFor="attach-name">Label</label>
                <input id="attach-name" value={linkName} onChange={(e) => setLinkName(e.target.value)} placeholder="e.g. Notion — Discovery notes" required />
              </div>
              <div className="field">
                <label htmlFor="attach-url">URL</label>
                <input id="attach-url" type="url" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} placeholder="https://notion.so/…" required />
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button
                  type="button"
                  className="pillbtn"
                  disabled={pending}
                  onClick={() => {
                    setLinkOpen(false);
                    setLinkName("");
                    setLinkUrl("");
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className="pillbtn dark" disabled={pending}>
                  {pending ? "Adding…" : "Add link"}
                </button>
              </div>
            </form>
          ) : (
            <button type="button" className="pillbtn" onClick={() => setLinkOpen(true)}>
              <Icon name="link" /> Add link
            </button>
          )}
        </div>
      )}

      {error && (
        <div style={{ padding: "0 18px 14px" }}>
          <span className="err">{error}</span>
        </div>
      )}

      {((extraFieldDefs?.length ?? 0) > 0 || editingFields) && (
        <div style={{ padding: "12px 18px 16px", borderTop: "1px solid var(--hair)" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: "var(--t55)" }}>Additional fields</div>
            {editable && onSaveExtraFields && !editingFields && (
              <button type="button" className="tab editbtn" onClick={() => { setFieldsError(null); setEditingFields(true); }}>
                <EditPencil /> Edit
              </button>
            )}
          </div>
          {editingFields ? (
            <form onSubmit={submitFields}>
              <div className="fieldgrid">
                {extraFieldCfgs?.map((f) => <FieldInput key={f.name} f={f} />)}
              </div>
              {fieldsError && (
                <div style={{ marginTop: 10 }}>
                  <span className="err">{fieldsError}</span>
                </div>
              )}
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
                <button type="button" className="pillbtn" onClick={() => { setFieldsError(null); setEditingFields(false); }} disabled={fieldsPending}>
                  Cancel
                </button>
                <button type="submit" className="pillbtn dark" disabled={fieldsPending}>
                  {fieldsPending ? "Saving…" : "Save"}
                </button>
              </div>
            </form>
          ) : (
            <CustomFieldsCard fieldDefs={extraFieldDefs ?? []} values={extraFieldValues} padding="0" />
          )}
        </div>
      )}
    </div>
  );
}
