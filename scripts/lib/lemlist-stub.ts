/* Spec-checked fake lemlist for smoke tests. Replaces globalThis.fetch so that every lemlist call:
   - must hit a METHOD + path that exists in lemlist's published OpenAPI spec (an unknown route
     fails the test instead of silently "working" against a fixture we wrote ourselves);
   - has its JSON body and query string checked against that spec (required fields, enums,
     numeric ranges, array item types);
   - is answered with the spec's own example response, unless a test overrides it.

   scripts/fixtures/lemlist-spec.json is generated from the crawled developer.lemlist.com pages
   (2026-10-24): {"METHOD /path": {query, body, status, example}}. This exists because phase 2's
   own fake server repeated our assumptions and so missed three real convention bugs. */
import spec from "../fixtures/lemlist-spec.json";

type Schema = {
  type?: string;
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  maxItems?: number;
  required?: string[];
  properties?: Record<string, Schema>;
  items?: Schema;
  oneOf?: Schema[];
  anyOf?: Schema[];
  allOf?: Schema[];
  nullable?: boolean;
};
type Route = { query: (Schema & { name: string; required: boolean })[]; body: Schema | null; status: number; example: unknown };
const SPEC = spec as unknown as Record<string, Route>;

const ROUTES = Object.entries(SPEC).map(([key, route]) => {
  const [method, path] = key.split(" ");
  const re = new RegExp("^" + path.replace(/\/$/, "").replace(/\{[^}]+\}/g, "[^/]+") + "/?$");
  return { key, method, path, re, route, literal: path.replace(/\{[^}]+\}/g, "").length };
});

export type StubCall = { method: string; path: string; query: URLSearchParams; body: unknown; route: string };
export type Override = (call: StubCall) => { status?: number; body?: unknown; headers?: Record<string, string> } | undefined;

function check(value: unknown, s: Schema | undefined, at: string, errors: string[]) {
  if (!s || value === undefined) return;
  if (value === null) {
    if (!s.nullable && s.type) errors.push(`${at}: null not allowed`);
    return;
  }
  const alts = s.oneOf ?? s.anyOf;
  if (alts) {
    const ok = alts.some((alt) => {
      const e: string[] = [];
      check(value, alt, at, e);
      return e.length === 0;
    });
    if (!ok) errors.push(`${at}: matches none of the allowed shapes`);
    return;
  }
  if (s.allOf) for (const part of s.allOf) check(value, part, at, errors);
  if (s.enum && !s.enum.includes(value)) errors.push(`${at}: ${JSON.stringify(value)} not in ${JSON.stringify(s.enum)}`);
  const t = s.type;
  if (t === "integer" || t === "number") {
    if (typeof value !== "number" || (t === "integer" && !Number.isInteger(value))) return void errors.push(`${at}: expected ${t}`);
    if (s.minimum !== undefined && value < s.minimum) errors.push(`${at}: ${value} < minimum ${s.minimum}`);
    if (s.maximum !== undefined && value > s.maximum) errors.push(`${at}: ${value} > maximum ${s.maximum}`);
  } else if (t === "string" && typeof value !== "string") errors.push(`${at}: expected string`);
  else if (t === "boolean" && typeof value !== "boolean") errors.push(`${at}: expected boolean`);
  else if (t === "array") {
    if (!Array.isArray(value)) return void errors.push(`${at}: expected array`);
    if (s.maxItems !== undefined && value.length > s.maxItems) errors.push(`${at}: more than ${s.maxItems} items`);
    value.forEach((v, i) => check(v, s.items, `${at}[${i}]`, errors));
  } else if (t === "object" || s.properties) {
    if (typeof value !== "object" || Array.isArray(value)) return void errors.push(`${at}: expected object`);
    const o = value as Record<string, unknown>;
    for (const r of s.required ?? []) if (o[r] === undefined) errors.push(`${at}.${r}: required`);
    for (const [k, v] of Object.entries(o)) check(v, s.properties?.[k], `${at}.${k}`, errors);
  }
}

/** Installs the stub; returns the recorded calls and a restore function. */
export function installLemlistStub(override?: Override) {
  const calls: StubCall[] = [];
  const realFetch = globalThis.fetch;
  process.env.LEMLIST_API_KEY ??= "stub-key";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/api/, "");
    const method = (init?.method ?? "GET").toUpperCase();
    // Most specific match wins: "/campaigns/reports" before "/campaigns/{campaignId}".
    const match = ROUTES.filter((r) => r.method === method && r.re.test(path)).sort((a, b) => b.literal - a.literal)[0];
    if (!match) throw new Error(`lemlist stub: ${method} ${path} is not in lemlist's API spec`);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const errors: string[] = [];
    if (match.route.body) check(body, match.route.body, "body", errors);
    for (const q of match.route.query) {
      const v = url.searchParams.get(q.name);
      if (v === null) {
        if (q.required) errors.push(`query.${q.name}: required`);
        continue;
      }
      const parsed = q.type === "integer" || q.type === "number" ? Number(v) : q.type === "boolean" ? v === "true" : v;
      check(parsed, q, `query.${q.name}`, errors);
    }
    if (errors.length) throw new Error(`lemlist stub: ${method} ${path} breaks the spec (${match.key}):\n  ${errors.join("\n  ")}`);
    const call = { method, path, query: url.searchParams, body, route: match.key };
    calls.push(call);
    const o = override?.(call);
    const status = o?.status ?? match.route.status;
    const payload = o && "body" in o ? o.body : match.route.example;
    return new Response(status === 204 || payload === undefined ? null : JSON.stringify(payload ?? {}), {
      status,
      headers: { "content-type": "application/json", ...(o?.headers ?? {}) },
    });
  }) as typeof fetch;
  return { calls, restore: () => void (globalThis.fetch = realFetch) };
}

/** The spec's example response for a route — handy for asserting a mapper read it correctly. */
export const specExample = (key: string) => SPEC[key]?.example;
