/* Pure currency formatting, split out of costs.ts specifically so CallCostsPanel.tsx (a client
   component) and app/o/calls/page.tsx's nav-level balance chip can share one implementation
   without pulling in costs.ts's getTwilioClient()/the `twilio` SDK — that SDK depends on Node's
   `fs`, so importing it (even transitively) from a client component breaks the browser build. */

const CURSYM: Record<string, string> = { USD: "$", GBP: "£", EUR: "€", CAD: "C$", AUD: "A$", INR: "₹" };

export function symbolFor(code: string) {
  return CURSYM[code] || `${code} `;
}

export function fmtMoney(cur: string, n: number | null | undefined) {
  if (n == null || Number.isNaN(n)) return "—";
  return symbolFor(cur) + n.toFixed(2);
}
