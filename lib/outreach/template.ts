/* {{variable}} templates for sequence steps. Values come from the lead (and its custom fields);
   `{{firstName|there}}` gives a fallback when the value is empty. Text is rendered as-is for SMS
   and plain-text email, and HTML-escaped for the email's HTML part, so a lead's data can't inject
   markup into a message. */
import type { Lead } from "@/lib/db/schema";

export function leadVars(lead: Pick<Lead, "firstName" | "email" | "verifiedEmail" | "customFields">): Record<string, string> {
  const cf = Object.fromEntries(Object.entries((lead.customFields as Record<string, unknown>) ?? {}).filter(([, v]) => v != null && typeof v !== "object").map(([k, v]) => [k, String(v)]));
  return {
    ...cf,
    firstName: lead.firstName ?? "",
    lastName: cf.last_name ?? cf.lastName ?? "",
    company: cf.organisation ?? cf.company ?? cf.companyName ?? "",
    title: cf.job_title ?? cf.jobTitle ?? "",
    email: lead.verifiedEmail ?? lead.email ?? "",
  };
}

export function render(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{\s*([A-Za-z0-9_.]+)\s*(?:\|\s*([^}]*?)\s*)?\}\}/g, (_, key: string, fallback?: string) => {
    const v = vars[key];
    return v && v.trim() ? v : (fallback ?? "");
  });
}

export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Plain text → simple HTML paragraphs, with bare http(s) links made clickable via `link`. */
export function textToHtml(text: string, link: (url: string) => string = (u) => u): string {
  const linked = (s: string) => escapeHtml(s).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${escapeHtml(link(u.replace(/&amp;/g, "&")))}">${u}</a>`);
  return text
    .split(/\n{2,}/)
    .map((p) => `<p>${linked(p).replace(/\n/g, "<br>")}</p>`)
    .join("\n");
}
