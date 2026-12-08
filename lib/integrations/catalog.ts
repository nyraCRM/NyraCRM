import type { PgDatabase } from "drizzle-orm/pg-core";
import type { Lead } from "@/lib/db/schema";
import { lemlistIntegration } from "./lemlist";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = PgDatabase<any, any, any>;

export type Integration = {
  id: string;
  name: string;
  vendor: string;
  description: string;
  settingsHref: string;
  connected(): boolean;
  pages: { href: string; label: string }[];
  campaignFor?(lead: Lead): string | null;
  suppress?(values: string[]): Promise<unknown>;
  pauseOutreach?(db: Db, leadId: string): Promise<void>;
  callOutcome?(db: Db, leadId: string, kind: string): Promise<void>;
  poll?(db: Db): Promise<string[]>;
};

export const integrations: Integration[] = [lemlistIntegration];

export function connectedIntegrations() {
  return integrations.filter((integration) => integration.connected());
}

// The CRM write has already committed. An unavailable service must not undo it.
export async function notifyIntegrations(action: (integration: Integration) => Promise<unknown> | undefined) {
  await Promise.all(connectedIntegrations().map(async (integration) => {
    try {
      await action(integration);
    } catch (error) {
      console.error(`Integration ${integration.id} failed`, error);
    }
  }));
}
