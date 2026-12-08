/* lemlist constants shared by server code and client components. Nothing here imports the API
   client, so a "use client" file can import these by value without bundling server code. */
export const STATUS_META: Record<string, { label: string; c: string }> = {
  running: { label: "Running", c: "#3DD680" },
  paused: { label: "Paused", c: "#E6B800" },
  draft: { label: "Draft", c: "#969696" },
  ended: { label: "Ended", c: "#1A8AF6" },
  archived: { label: "Archived", c: "#969696" },
  errors: { label: "Errors", c: "#EF4444" },
};
export const statusMeta = (s: string) => STATUS_META[s] ?? { label: s, c: "#969696" };

/** lemlist's weekday numbers (1 = Monday … 7 = Sunday, per the schedule specs) with their labels. */
export const WEEKDAYS: [number, string][] = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [7, "Sun"]];

export const LINKEDIN_LIMIT_KEYS = [
  "inviteLimit",
  "sendLimit",
  "visitLimit",
  "followLimit",
  "inMailLimit",
  "networkCheckLimit",
  "withdrawInvitationLimit",
  "likeLastPostLimit",
  "endorseLimit",
  "commentLastPostRetrieveLimit",
  "commentLastPostSendLimit",
  "inviteRampUp",
] as const;

/** lemlist keeps at most 200 webhooks per workspace, disabled ones included. */
export const WEBHOOK_CAP = 200;
export const OUR_HOOK_PATH = "/api/webhooks/lemlist";

export const STEP_TYPES = [
  "email",
  "linkedinInvite",
  "linkedinSend",
  "linkedinVisit",
  "linkedinInMail",
  "linkedinVoiceNote",
  "linkedinFollow",
  "linkedinLikeLastPost",
  "linkedinCommentLastPost",
  "linkedinEndorse",
  "linkedinWithdrawInvitation",
  "whatsappMessage",
  "sms",
  "phone",
  "manual",
  "api",
  "sendToAnotherCampaign",
  "conditional",
] as const;

export const CONDITION_KEYS = [
  "hasEmailAddress",
  "hasLinkedinUrl",
  "hasPhoneNumber",
  "customLeadInfo",
  "hasScore",
  "emailsOpened",
  "emailsClicked",
  "emailsUnsubscribed",
  "meetingBooked",
  "linkedinInviteAccepted",
  "linkedinOpened",
  "aircallDone",
  "linkedinNetworkCheck",
  "hasWhatsappAccount",
] as const;

/** Human labels for lemlist step types (GET /campaigns/{id}/sequences `type`). */
export const STEP_LABEL: Record<string, string> = {
  email: "Email",
  linkedinInvite: "LinkedIn invite",
  linkedinSend: "LinkedIn message",
  linkedinVisit: "LinkedIn profile visit",
  linkedinInMail: "LinkedIn InMail",
  linkedinVoiceNote: "LinkedIn voice note",
  linkedinFollow: "LinkedIn follow",
  linkedinLikeLastPost: "Like last LinkedIn post",
  linkedinCommentLastPost: "Comment on last LinkedIn post",
  linkedinEndorse: "LinkedIn endorsement",
  linkedinWithdrawInvitation: "Withdraw LinkedIn invite",
  whatsappMessage: "WhatsApp message",
  sms: "SMS",
  phone: "Call",
  manual: "Manual task",
  api: "API call",
  sendToAnotherCampaign: "Send to another campaign",
  conditional: "Condition",
};
