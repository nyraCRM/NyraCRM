export const providers = [
  { id: "lemlist", name: "Lemlist", domain: "lemlist.com", description: "Email outreach, campaigns and replies.", docs: "https://developer.lemlist.com/" },
  { id: "apollo", name: "Apollo", domain: "apollo.io", description: "Prospecting, contacts and sales engagement.", docs: "https://docs.apollo.io/reference/authentication" },
  { id: "dripify", name: "Dripify", domain: "dripify.com", description: "LinkedIn campaigns, leads and activity.", docs: "https://help.dripify.com/en/articles/16664719-open-api" },
  { id: "gojiberry", name: "Gojiberry", domain: "gojiberry.ai", description: "AI prospecting, contacts and outreach.", docs: "https://help.gojiberry.ai/en/articles/14067555-using-the-api" },
  { id: "pumpgtm", name: "PumpGTM", domain: "pumpgtm.com", description: "Multichannel outreach, leads and replies.", docs: "https://pumpgtm.com/docs/api" },
] as const;
export type ProviderId = typeof providers[number]["id"];
export function isProviderId(id: string): id is ProviderId { return providers.some(p => p.id === id); }
