import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { outboundHistoryPayload } from "../src/server/outbound-history.ts";

test("outbound history keeps the original submission contract and excludes private and unsent data", () => {
  const enquiry = {
    id: randomUUID(),
    created_at: new Date("2026-12-01T10:00:00Z"),
    name: "Alex",
    email: "alex@example.test",
    company: "Example Studio",
    enquiry_route: null,
    business_website: "https://example.test",
    current_tools: "Google Workspace",
    area: "operations",
    team_size: "small",
    message: "Could you help us process enquiries?",
    assessment: null,
    privacy_notice_version: "enquiry-v4",
    notes: "Owner's private notes",
    next_action: "Private action",
    status: "contacted",
    version: 5,
    drafts: ["Unsent draft"],
  };
  const message = (text, acceptedAt) => ({
    id: randomUUID(),
    accepted_at: new Date(acceptedAt),
    payload: {
      from: "website@example.test",
      to: enquiry.email,
      replyTo: "hello@example.test",
      subject: "Your enquiry",
      text,
      html: "<p>Private HTML representation</p>",
      messageId: "<private-mail-transport-id@example.test>",
    },
    claim: randomUUID(),
    provider_message_id: "private-provider-reference",
  });
  const first = message("Approved first reply\n\nGet Automated", "2026-12-01T11:00:00Z");
  const followUps = [
    message("Owner-edited follow-up 1\n\nGet Automated", "2026-12-04T11:15:00Z"),
    message("Owner-edited follow-up 2\n\nGet Automated", "2026-12-10T12:15:00Z"),
  ];
  const initial = outboundHistoryPayload(enquiry, first);
  const later = outboundHistoryPayload(enquiry, first, followUps);
  assert.deepEqual(Object.keys(later).sort(), [
    "id", "createdAt", "name", "email", "company", "enquiryRoute",
    "businessWebsite", "currentTools", "area", "teamSize", "message",
    "assessment", "privacyNoticeVersion", "privacyAcknowledged", "conversation",
  ].sort());
  assert.deepEqual(
    { ...later, conversation: undefined },
    { ...initial, conversation: undefined },
  );
  assert.deepEqual(later.conversation.firstReply, initial.conversation.firstReply);
  assert.deepEqual(initial.conversation.followUps, []);
  assert.deepEqual(later.conversation.followUps, followUps.map((row) => ({
    id: row.id,
    direction: "outbound",
    from: row.payload.from,
    to: row.payload.to,
    replyTo: row.payload.replyTo,
    subject: row.payload.subject,
    message: row.payload.text,
    acceptedAt: row.accepted_at.toISOString(),
  })));
  const serialized = JSON.stringify(later);
  for (const excluded of [
    enquiry.notes, enquiry.next_action, enquiry.drafts[0], first.claim,
    first.payload.html, first.payload.messageId, first.provider_message_id,
  ]) assert(!serialized.includes(excluded));
});
