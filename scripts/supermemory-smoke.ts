/* Live smoke test — requires SUPERMEMORY_API_KEY (and optional SUPERMEMORY_NAMESPACE).
   Writes a test document, searches for it, then exits. */
import { getSupermemoryClient, supermemoryDreaming, supermemoryNamespace } from "../lib/supermemory/client";

async function main() {
  const client = await getSupermemoryClient();
  if (!client) {
    console.error("Set SUPERMEMORY_API_KEY (env or Admin → Integrations → Supermemory).");
    process.exit(1);
  }
  const ns = supermemoryNamespace();
  const id = `smoke_${Date.now()}`;
  const content = "Nyra CRM Supermemory smoke test: Alex prefers morning demos.";
  console.log(`namespace=${ns} dreaming=${supermemoryDreaming()}`);
  const doc = await client.add(ns, { content, id, metadata: { source: "nyra_crm_smoke" }, dreaming: "instant" });
  console.log("add", doc.id, doc.status);
  const { results } = await client.search(ns, { query: "morning demos", limit: 3 });
  console.log("search hits", results?.length ?? 0);
  if (!results?.length) {
    console.error("No search results yet — try again in a minute with dynamic dreaming, or set SUPERMEMORY_DREAMING=instant.");
    process.exit(1);
  }
  console.log("ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});