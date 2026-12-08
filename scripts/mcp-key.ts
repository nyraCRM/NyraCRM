/* Mint, list and revoke API keys for the remote MCP endpoint (app/api/mcp/route.ts).

   A CLI rather than an admin page because minting is rare and admin-only — the Admin → Agents UI
   can come later if this stops being a once-a-month action.

   Usage:
     npm run mcp:key -- --list
     npm run mcp:key -- --name "Notion Agent" --user you@example.com --scope read
     npm run mcp:key -- --name "My Codex" --user you@example.com --scope write
     npm run mcp:key -- --revoke <key-id>

   The minted key is printed ONCE and only its sha256 hash is stored — there is no way to recover
   it afterwards, so copy it straight into the agent's config. */
import { getDb, hasDb } from "../lib/db/client";
import { createMcpKey, listMcpKeys, revokeMcpKey, MCP_SCOPES, type McpScope } from "../lib/mcp/keys";

for (const f of [".env.local", ".env"]) {
  try {
    (process as unknown as { loadEnvFile?: (p?: string) => void }).loadEnvFile?.(f);
  } catch {
    /* absent — try the next, then the ambient environment */
  }
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

async function main() {
  if (!hasDb()) throw new Error("DATABASE_URL is not set.");
  const db = getDb();

  if (process.argv.includes("--list")) {
    const keys = await listMcpKeys(db);
    if (!keys.length) return console.log("No MCP keys yet. Mint one with --name/--user/--scope.");
    console.log(`${keys.length} key(s):\n`);
    for (const k of keys) {
      const used = k.lastUsedAt ? `last used ${k.lastUsedAt.toISOString().slice(0, 16).replace("T", " ")}` : "never used";
      console.log(`  ${k.active ? "●" : "○"} ${k.name}`);
      console.log(`    id ${k.id} · ${k.scope} · acts as ${k.userEmail ?? "(user deleted)"} · ${used}`);
    }
    return;
  }

  const revoke = arg("revoke");
  if (revoke) {
    await revokeMcpKey(db, revoke);
    return console.log(`Revoked ${revoke}. It is refused immediately; --list still shows it as inactive.`);
  }

  const name = arg("name");
  const user = arg("user");
  const scope = (arg("scope") ?? "read") as McpScope;
  if (!name || !user) {
    console.error("Usage: npm run mcp:key -- --name \"Agent name\" --user you@example.com --scope read|write");
    console.error("       npm run mcp:key -- --list");
    console.error("       npm run mcp:key -- --revoke <key-id>");
    process.exit(1);
  }
  if (!MCP_SCOPES.includes(scope)) throw new Error(`--scope must be one of: ${MCP_SCOPES.join(", ")}`);

  const created = await createMcpKey(db, { name, userEmail: user, scope }, null);
  console.log(`\nMinted "${name}" — ${created.scope}, acting as ${created.userEmail}\n`);
  console.log(`  ${created.key}\n`);
  console.log("Copy it now — only a hash is stored, so this is the one time it is shown.");
  if (created.scope === "write") {
    console.log("\nThis is a WRITE key: it can create, move, disqualify and soft-delete leads, and");
    console.log("delete workflow rules. Give read keys to agents that only need to look things up.");
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("error:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
