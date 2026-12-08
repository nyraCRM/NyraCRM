import Link from "next/link";
import { headers } from "next/headers";
import { Hero } from "@/components/crm/primitives";
import { getCurrentUser } from "@/lib/auth/dal";
import { isAdmin } from "@/lib/auth/rbac";
import CopyPrompt from "./CopyPrompt";
import styles from "./assistant.module.css";

export const metadata = { title: "Assistants · Nyra" };

const prompts = [
  {
    title: "Plan my day",
    prompt: "Use Nyra to show my overdue and upcoming follow-ups. Put overdue tasks first, group the rest by due date, and include any lead or deal linked to each task.",
  },
  {
    title: "Prepare for a call",
    prompt: "Find [lead name or email] in Nyra and summarize their latest activity, including replies, calls and meetings. If more than one record matches, ask me which lead to use.",
  },
  {
    title: "Review my pipeline",
    prompt: "Show my open Nyra opportunities by stage. Flag deals with missing next steps or close dates, and include their account names.",
  },
  {
    title: "Create a follow-up",
    prompt: "Create a Nyra task for me to follow up with [lead] on [date and time]. Confirm the matching lead and due time with me before creating it.",
  },
];

export default async function AssistantPage() {
  const [requestHeaders, user] = await Promise.all([headers(), getCurrentUser()]);
  const host = requestHeaders.get("host") ?? "crm.example.com";
  const protocol = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? "http" : "https";
  const endpoint = `${protocol}://${host}/api/mcp`;
  const admin = user && !user.demo && isAdmin(user.role);

  return (
    <>
      <Hero lead="Work from your AI assistant" stats="Plan follow-ups, prepare for calls, and review your pipeline in the chat you already use." />
      <section className={`card ${styles.connection}`} aria-labelledby="connect-assistant">
        <div className="card-h"><h2 id="connect-assistant">Connect to Nyra</h2></div>
        <div className={styles.connectionBody}>
          <p>{admin ? <>Create a key in <Link href="/admin/agents">Admin → Agents</Link> for the rep who will use the assistant.</> : "Ask your workspace admin for a Nyra key assigned to you."} Start with read access. A write key lets the assistant make changes under your CRM permissions.</p>
          <div className={styles.endpoint}>
            <code>{endpoint}</code>
            <CopyPrompt text={endpoint} label="Copy endpoint" />
          </div>
          <p>Use Streamable HTTP and add <code>Authorization: Bearer YOUR_NYRA_KEY</code> or <code>X-API-Key</code> in the client’s connection settings. Claude’s custom connector can use the API key header. ChatGPT web needs an OAuth-capable gateway.</p>
          <Link href="/o/docs#mcp" className="pillbtn">MCP setup and tools</Link>
        </div>
      </section>

      <section className={styles.workflows} aria-labelledby="assistant-workflows">
        <h2 id="assistant-workflows">Start with a sales workflow</h2>
        <div className={styles.promptGrid}>
          {prompts.map(({ title, prompt }) => (
            <article className="card" key={title}>
              <div className="card-h"><h3>{title}</h3></div>
              <div className={styles.promptBody}>
                <p>{prompt}</p>
                <CopyPrompt text={prompt} />
              </div>
            </article>
          ))}
        </div>
      </section>
      <div className={styles.records}>
        <Link href="/o/leads" className="pillbtn">Open leads</Link>
        <Link href="/o/tasks" className="pillbtn">Open tasks</Link>
        <Link href="/d/opportunities" className="pillbtn">Open opportunities</Link>
      </div>
    </>
  );
}
