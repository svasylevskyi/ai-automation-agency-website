import { statuses } from "./validation";
import { formatFollowUpDate } from "./follow-up";

type Details = {
  source?: string;
  from?: keyof typeof statuses;
  to?: keyof typeof statuses;
  action?: string;
  date?: string;
  channel?: string;
  attempt?: number;
  interrupted?: boolean;
  providerMessageId?: string;
  failureCode?: string;
  followUpNumber?: number;
  before?: { action: string; date: string };
  after?: { action: string; date: string };
};
const actionText = (value?: { action: string; date: string }) =>
  value?.action && value.date
    ? `${value.action} — ${formatFollowUpDate(value.date)}`
    : "None";
export function describeActivity(kind: string, details: Details) {
  const channel =
    details.channel === "reply"
      ? "Reviewed reply"
      : details.channel === "follow-up"
        ? `Follow-up ${details.followUpNumber ?? "email"}`
        : details.channel === "confirmation"
          ? "Visitor confirmation"
          : "Owner notification";
  switch (kind) {
    case "history_started":
      return "History tracking started. Earlier changes are not available.";
    case "received":
      return "Enquiry received.";
    case "prospect_queued":
      return "Prospect brief queued for n8n. No customer email scheduled.";
    case "prospect_prepared":
      return details.source === "webhook"
        ? "First email draft received from n8n for owner review. No customer email sent."
        : "Prospect brief and reply draft prepared for owner review. No customer email sent.";
    case "reply_draft_saved":
      return "Reply saved as a draft.";
    case "reply_draft_ready":
      return "Reply marked ready to send.";
    case "reply_send_approved":
      return "Owner approved the previewed first reply for sending.";
    case "reply_unconfirmed":
      return `Reply attempt ${details.attempt}: acceptance was not confirmed. Check the delivery record before retrying or replying manually.`;
    case "reply_follow_up_skipped":
      return "Reply accepted, but the chosen follow-up was not applied because the enquiry changed or the date passed. Review the current next action.";
    case "follow_up_draft_received":
      return `Follow-up ${details.followUpNumber} draft received from n8n for owner review. No customer email sent.`;
    case "follow_up_draft_saved":
      return `Follow-up ${details.followUpNumber} saved as a draft.`;
    case "follow_up_draft_ready":
      return `Follow-up ${details.followUpNumber} marked ready to send.`;
    case "follow_up_send_approved":
      return `Owner approved the previewed follow-up ${details.followUpNumber} for sending.`;
    case "follow_up_unconfirmed":
      return `Follow-up ${details.followUpNumber}, attempt ${details.attempt}: acceptance was not confirmed. Check the delivery record before retrying or replying manually.`;
    case "status_changed":
      return `Status: ${statuses[details.from!] ?? details.from} → ${statuses[details.to!] ?? details.to}.`;
    case "notes_updated":
      return "Private notes updated. Previous note text is not retained in history.";
    case "follow_up_scheduled":
      return `Follow-up scheduled: ${actionText(details.after)}.`;
    case "follow_up_changed":
      return `Follow-up changed from ${actionText(details.before)} to ${actionText(details.after)}.`;
    case "follow_up_cleared":
      return `Follow-up cleared without marking complete: ${actionText(details.before)}.`;
    case "follow_up_completed":
      return `Follow-up completed: ${actionText({ action: details.action!, date: details.date! })}.`;
    case "mail_attempted":
      return `${channel}: sending attempt ${details.attempt}.`;
    case "mail_sent":
      return `${channel}: accepted by email provider (attempt ${details.attempt}). This does not confirm inbox delivery or that it was read.${details.providerMessageId ? ` Provider reference: ${details.providerMessageId}.` : ""}`;
    case "mail_failed":
      if (details.interrupted)
        return `${channel}: attempt ${details.attempt} was interrupted. Delivery outcome is unknown; automatic retries have stopped.`;
      return `${channel}: attempt ${details.attempt} failed.${details.failureCode ? ` Error: ${details.failureCode}.` : ""}`;
    default:
      return "Enquiry updated.";
  }
}
