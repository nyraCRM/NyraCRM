/* Live-discovery demo — scripted transcript + a discovery framework + coverage logic.
   Pure data/logic so the UI (components/coach/LiveDiscovery.tsx) is a thin renderer and a real
   Granola/Fireflies feed can later replace DEMO_CALL behind the same shape. Nestable onto a record. */

export type Speaker = "rep" | "prospect";
export type Line = { id: number; speaker: Speaker; text: string };

/** A discovery area the AE is trained to cover. `keywords` are matched (case-insensitive substring)
    against the transcript-so-far to mark the area covered. Editable later / DB-backed. */
export type DiscoveryItem = { id: string; label: string; hint: string; keywords: string[] };

export const DISCOVERY_FRAMEWORK: DiscoveryItem[] = [
  { id: "pain", label: "Current process & pain", hint: "How they work today and where it hurts",
    keywords: ["tender", "documentation", "manual", "drowning", "spreadsheet", "chasing", "chase", "hunting", "firefighting", "process"] },
  { id: "impact", label: "Impact / cost of inaction", hint: "What the pain costs in money or risk",
    keywords: ["delay", "delays", "missed", "overtime", "expensive", "six-figure", "lose", "risk"] },
  { id: "success", label: "Success criteria", hint: "What a good outcome looks like to them",
    keywords: ["outcome", "look like", "ideally", "win", "surfaces", "insight", "one place"] },
  { id: "authority", label: "Decision process & authority", hint: "Who decides and how it gets signed off",
    keywords: ["who else", "director", "procurement", "sign", "board", "recommendation", "stakeholder", "approve"] },
  { id: "competition", label: "Existing solution / alternatives", hint: "What they use today, who else they weigh",
    keywords: ["using", "tool", "in-house", "document management", "looked at", "alternative", "vendor"] },
  { id: "budget", label: "Budget", hint: "Whether funds exist and roughly how much",
    keywords: ["budget", "invest", "pricing", "price point", "funding", "afford", "commercials"] },
  { id: "timeline", label: "Timeline", hint: "When they want to be live / decide",
    keywords: ["timeline", "timeframe", "go live", "get started", "by when", "next quarter", "kick off", "how soon"] },
];

export const DEMO_CALL = {
  source: "Granola" as const,
  account: "Brackenfield Construction",
  prospectName: "James Okafor",
  prospectRole: "Head of Operations",
  repName: "You",
  lines: [
    { id: 1, speaker: "rep", text: "Thanks for making the time, James. Before I show you anything, I'd love to understand how things run today — walk me through how your teams handle tender documentation right now." },
    { id: 2, speaker: "prospect", text: "Honestly, it's manual. Three teams are drowning in tender documents — everything lives in spreadsheets and shared drives, and people spend hours just chasing the right version." },
    { id: 3, speaker: "rep", text: "That sounds painful. When a document goes missing or someone works off the wrong version, what does that actually cost you?" },
    { id: 4, speaker: "prospect", text: "Delays, mostly. We've missed two submission windows recently — each one is potentially a six-figure job we don't get to bid on, and the overtime to catch up is expensive." },
    { id: 5, speaker: "rep", text: "If we could take that chaos away, what would a genuinely good outcome look like for you and the operations team?" },
    { id: 6, speaker: "prospect", text: "Ideally my team stops firefighting. I want one place where the right information surfaces itself, so we're synthesising insight instead of hunting for files. That's the win." },
    { id: 7, speaker: "rep", text: "That's exactly the kind of clarity the platform is built for. Who else, besides you, would care about getting this right?" },
    { id: 8, speaker: "prospect", text: "My operations director, definitely. And procurement will want a say once it becomes a real project." },
    { id: 9, speaker: "rep", text: "Makes sense. Are you the one who'd ultimately sign this off, or does it go to a wider group?" },
    { id: 10, speaker: "prospect", text: "I'd lead it, but the board signs off anything material. I can bring them a recommendation." },
    { id: 11, speaker: "rep", text: "Good to know. Out of curiosity, are you using any tool for this today, or is it all in-house?" },
    { id: 12, speaker: "prospect", text: "All in-house and spreadsheets. We looked at a document management system years ago but it never stuck." },
    { id: 13, speaker: "rep", text: "Understood. Let me show you how concept-level synthesis changes this — I think the operations view will resonate." },
    { id: 14, speaker: "prospect", text: "Please. If it does what you say, my team will be thrilled." },
    { id: 15, speaker: "rep", text: "Great — let me share my screen and walk you through a live example from a firm a lot like yours." },
  ] as Line[],
};

const norm = (s: string) => s.toLowerCase();

/** Which framework items are covered by the revealed transcript text so far. */
export function coverageFor(revealedText: string): Record<string, boolean> {
  const t = norm(revealedText);
  const out: Record<string, boolean> = {};
  for (const item of DISCOVERY_FRAMEWORK) out[item.id] = item.keywords.some((k) => t.includes(norm(k)));
  return out;
}

/** The framework items still not covered. */
export function gapsFor(coverage: Record<string, boolean>): DiscoveryItem[] {
  return DISCOVERY_FRAMEWORK.filter((i) => !coverage[i.id]);
}

/** Natural per-line duration for the streaming animation (ms), from word count. */
export function lineDurationMs(text: string): number {
  const words = text.trim().split(/\s+/).length;
  return Math.min(5200, Math.max(1700, words * 300));
}
