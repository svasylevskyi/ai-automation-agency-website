import type { SubmittedEnquiry } from "./enquiry-webhook";
import type {
  FirstReplyWebhookPayload,
  SentProspectMessage,
} from "./first-reply-webhook";

type EnquiryRecord = {
  id: string;
  created_at: Date;
  name: string;
  email: string;
  company: string;
  enquiry_route: SubmittedEnquiry["enquiryRoute"];
  business_website: string;
  current_tools: string;
  area: SubmittedEnquiry["area"];
  team_size: SubmittedEnquiry["teamSize"];
  message: string;
  assessment: SubmittedEnquiry["assessment"];
  privacy_notice_version: string;
};

export type AcceptedMessageRecord = {
  id: string;
  accepted_at: Date;
  payload: {
    from: string;
    to: string;
    replyTo: string;
    subject: string;
    text: string;
  };
};

function sentMessage(row: AcceptedMessageRecord): SentProspectMessage {
  return {
    id: row.id,
    direction: "outbound",
    from: row.payload.from,
    to: row.payload.to,
    replyTo: row.payload.replyTo,
    subject: row.payload.subject,
    message: row.payload.text,
    acceptedAt: row.accepted_at.toISOString(),
  };
}

// Explicit allowlists preserve the submission contract and keep owner notes,
// internal actions, drafts, delivery claims and provider metadata private.
export function outboundHistoryPayload(
  enquiry: EnquiryRecord,
  firstReply: AcceptedMessageRecord,
  followUps: AcceptedMessageRecord[] = [],
): FirstReplyWebhookPayload {
  return {
    id: enquiry.id,
    createdAt: enquiry.created_at.toISOString(),
    name: enquiry.name,
    email: enquiry.email,
    company: enquiry.company,
    enquiryRoute: enquiry.enquiry_route,
    businessWebsite: enquiry.business_website,
    currentTools: enquiry.current_tools,
    area: enquiry.area,
    teamSize: enquiry.team_size,
    message: enquiry.message,
    assessment: enquiry.assessment,
    privacyNoticeVersion: enquiry.privacy_notice_version,
    privacyAcknowledged: true,
    conversation: {
      firstReply: sentMessage(firstReply),
      followUps: followUps.map(sentMessage),
    },
  };
}
