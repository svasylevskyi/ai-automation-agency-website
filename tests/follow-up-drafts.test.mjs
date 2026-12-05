import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  followUpDraftSchema,
  followUpDraftUpdateSchema,
  followUpPreviewSchema,
} from "../src/lib/follow-up-drafts.ts";
import { describeActivity } from "../src/lib/activity.ts";
import { POST } from "../src/app/api/automation/prospects/follow-up-draft/route.ts";

const config = {
  DATABASE_URL: "postgresql://test:test@localhost/agency_test",
  APP_URL: "http://localhost:3000",
  BETTER_AUTH_SECRET: randomBytes(48).toString("base64url"),
  PROSPECT_AUTOMATION_ENABLED: "false",
  PROSPECT_AUTOMATION_TOKEN: "",
  N8N_REPLY_DRAFT_TOKEN: randomBytes(32).toString("base64url"),
};
async function configured(run) {
  const before = Object.fromEntries(
    Object.keys(config).map((key) => [key, process.env[key]]),
  );
  Object.assign(process.env, config);
  try {
    await run();
  } finally {
    for (const [key, value] of Object.entries(before))
      value === undefined
        ? delete process.env[key]
        : (process.env[key] = value);
  }
}
const input = () => ({
  enquiryId: randomUUID(),
  followUpNumber: 1,
  previousMessageId: randomUUID(),
  intendedSendAt: "2026-12-07T10:45:00.000+01:00",
  message: "Hello Alex,\n\nWould a short call next week help?\n\nStepan",
});
const request = (body, headers = {}) =>
  new Request(`${config.APP_URL}/api/automation/prospects/follow-up-draft`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.N8N_REPLY_DRAFT_TOKEN}`,
      ...headers,
    },
    body,
  });

test("follow-up callback carries the selected stage and preceding sent email, with a normalized due time", () => {
  const valid = input();
  const prepared = {
    enquiry: { id: valid.enquiryId },
    followUpPlan: {
      number: valid.followUpNumber,
      previousMessageId: valid.previousMessageId,
      intendedSendAt: valid.intendedSendAt,
    },
  };
  const model = { output: [{ content: [{ text: { reply: `  ${valid.message}  ` } }] }] };
  const parsed = followUpDraftSchema.parse({
    enquiryId: prepared.enquiry.id,
    followUpNumber: prepared.followUpPlan.number,
    previousMessageId: prepared.followUpPlan.previousMessageId,
    intendedSendAt: prepared.followUpPlan.intendedSendAt,
    message: model.output[0].content[0].text.reply,
  });
  assert.deepEqual(parsed, { ...valid, intendedSendAt: "2026-12-07T09:45:00.000Z" });
  assert.deepEqual(
    parsed,
    followUpDraftSchema.parse({ ...valid, intendedSendAt: "2026-12-07T09:45:00Z" }),
  );
  assert(followUpDraftSchema.safeParse({ ...valid, message: "ą".repeat(4000) }).success);
});

test("follow-up validation rejects ambiguous times, malformed content and fields that could grant approval", async () => {
  await configured(async () => {
    const valid = input();
    for (const invalid of [
      null, [], {},
      { ...valid, enquiryId: "not-an-id" },
      { ...valid, previousMessageId: "not-an-id" },
      ...[0, 4, 1.5, "1", null].map((followUpNumber) => ({ ...valid, followUpNumber })),
      ...["", "2026-12-07", "2026-12-07T10:45:00", "2026-02-30T10:45:00Z", "0000-01-01T10:45:00Z"]
        .map((intendedSendAt) => ({ ...valid, intendedSendAt })),
      ...[null, { reply: "wrong shape" }, " \n ", "x".repeat(4001), "Invalid\0text", "Invalid\ud800text"]
        .map((message) => ({ ...valid, message })),
      { ...valid, ready: true },
      { ...valid, status: "accepted" },
      { ...valid, to: "someone-else@example.test" },
    ]) {
      assert.equal((await POST(request(JSON.stringify(invalid)))).status, 400);
    }
    assert.equal((await POST(request("not JSON"))).status, 400);
    assert.equal((await POST(request(JSON.stringify(valid), { "Content-Type": "text/plain" }))).status, 415);
    assert.equal((await POST(request("x".repeat(30001)))).status, 413);
  });
});

test("follow-up callback uses the existing draft credential and authenticates before reading content", async () => {
  await configured(async () => {
    for (const authorization of ["", "Bearer wrong", config.N8N_REPLY_DRAFT_TOKEN]) {
      const response = await POST(request("not JSON", { Authorization: authorization }));
      assert.equal(response.status, 401);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.doesNotMatch(await response.text(), new RegExp(config.N8N_REPLY_DRAFT_TOKEN));
    }
    process.env.N8N_REPLY_DRAFT_TOKEN = "";
    assert.equal((await POST(request("{}"))).status, 503);
  });
});

test("review edits and previews cannot inject recipients or schedule a separate reminder", () => {
  const review = { text: "A reviewed follow-up", ready: true, version: 0 };
  assert(followUpDraftUpdateSchema.safeParse(review).success);
  assert(!followUpDraftUpdateSchema.safeParse({ ...review, text: "Invalid\ud800text" }).success);
  assert(!followUpDraftUpdateSchema.safeParse({ ...review, text: "Invalid\0text" }).success);
  assert(!followUpDraftUpdateSchema.safeParse({ ...review, to: "injected@example.test" }).success);
  const preview = { reviewVersion: 1, enquiryVersion: 1, subject: "Your enquiry", followUp: null };
  assert(followUpPreviewSchema.safeParse(preview).success);
  assert(!followUpPreviewSchema.safeParse({
    ...preview,
    followUp: { action: "Replace owner reminder", date: "2026-12-08" },
  }).success);
  assert(!followUpPreviewSchema.safeParse({ ...preview, to: "injected@example.test" }).success);
});

test("activity identifies each follow-up stage and distinguishes readiness from provider acceptance", () => {
  assert.equal(
    describeActivity("follow_up_draft_received", { followUpNumber: 2 }),
    "Follow-up 2 draft received from n8n for owner review. No customer email sent.",
  );
  assert.equal(describeActivity("follow_up_draft_ready", { followUpNumber: 1 }), "Follow-up 1 marked ready to send.");
  assert.match(
    describeActivity("mail_sent", { channel: "follow-up", followUpNumber: 3, attempt: 1 }),
    /^Follow-up 3: accepted by email provider.*does not confirm inbox delivery/,
  );
  assert.match(
    describeActivity("follow_up_unconfirmed", { followUpNumber: 2, attempt: 1 }),
    /Follow-up 2, attempt 1: acceptance was not confirmed/,
  );
});
