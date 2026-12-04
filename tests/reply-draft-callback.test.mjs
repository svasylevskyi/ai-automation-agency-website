import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { enquiryReplyDraftSchema } from "../src/lib/prospect.ts";
import { describeActivity } from "../src/lib/activity.ts";
import { env } from "../src/server/env.ts";
import {
  replyDraftCallbackEnabled,
  requireReplyDraftCallback,
} from "../src/server/enquiry-reply-drafts.ts";
import { POST } from "../src/app/api/automation/prospects/reply-draft/route.ts";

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
const request = (body, headers = {}) =>
  new Request(`${config.APP_URL}/api/automation/prospects/reply-draft`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.N8N_REPLY_DRAFT_TOKEN}`,
      ...headers,
    },
    body,
  });

test("callback accepts the exported node's two fields without a job, lease or invented brief", () => {
  const webhook = { body: { id: randomUUID() } };
  const model = {
    output: [{ content: [{ text: { reply: "  Hello Alex,\n\nLet’s review your process.\n\n[Your name]  " } }] }],
  };
  const payload = JSON.parse(JSON.stringify({
    enquiryId: webhook.body.id,
    message: model.output[0].content[0].text.reply,
  }));
  assert.deepEqual(enquiryReplyDraftSchema.parse(payload), {
    enquiryId: webhook.body.id,
    message: model.output[0].content[0].text.reply.trim(),
  });
  assert(enquiryReplyDraftSchema.safeParse({
    enquiryId: webhook.body.id,
    message: "ą".repeat(4000),
  }).success);
});

test("callback authentication is separate from polling and rejects absent, wrong and URL credentials", async () => {
  await configured(async () => {
    assert.equal(replyDraftCallbackEnabled(), true);
    assert.doesNotThrow(() => requireReplyDraftCallback(request("{}")));
    for (const authorization of ["", "Bearer wrong", `Bearer ${"x".repeat(43)}`, config.N8N_REPLY_DRAFT_TOKEN]) {
      const response = await POST(request("not JSON", { Authorization: authorization }));
      assert.equal(response.status, 401);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.doesNotMatch(await response.text(), new RegExp(config.N8N_REPLY_DRAFT_TOKEN));
    }
    const urlToken = new Request(
      `${config.APP_URL}/api/automation/prospects/reply-draft?token=${config.N8N_REPLY_DRAFT_TOKEN}`,
      { method: "POST", body: "{}" },
    );
    assert.equal((await POST(urlToken)).status, 401);
    process.env.N8N_REPLY_DRAFT_TOKEN = "";
    assert.equal(replyDraftCallbackEnabled(), false);
    assert.equal((await POST(request("{}"))).status, 503);
    for (const token of ["short", "x".repeat(129), "x".repeat(42) + " ", "x".repeat(42) + "\n"]) {
      assert.throws(() => env({ ...config, N8N_REPLY_DRAFT_TOKEN: token }), /N8N_REPLY_DRAFT_TOKEN/);
    }
  });
});

test("HTTP callback rejects malformed, unsafe, oversized and overprivileged input before persistence", async () => {
  await configured(async () => {
    const valid = { enquiryId: randomUUID(), message: "Hello Alex" };
    for (const payload of [
      null, [], {},
      { ...valid, enquiryId: "not-a-uuid" },
      { ...valid, message: null },
      { ...valid, message: { reply: "Wrong shape" } },
      { enquiryId: valid.enquiryId },
      { ...valid, message: " \n " },
      { ...valid, message: "x".repeat(4001) },
      { ...valid, message: "Invalid\0text" },
      { ...valid, message: "Invalid\ud800text" },
      { ...valid, ready: true },
      { ...valid, to: "someone-else@example.test" },
      { ...valid, status: "contacted" },
      { ...valid, claimToken: randomUUID() },
    ]) {
      assert.equal((await POST(request(JSON.stringify(payload)))).status, 400);
    }
    assert.equal((await POST(request("not JSON"))).status, 400);
    assert.equal((await POST(request(JSON.stringify(valid), { "Content-Type": "text/plain" }))).status, 415);
    assert.equal((await POST(request("x".repeat(30001)))).status, 413);
  });
});

test("history accurately distinguishes a received email draft from the legacy full brief", () => {
  assert.equal(
    describeActivity("prospect_prepared", { source: "webhook" }),
    "First email draft received from n8n for owner review. No customer email sent.",
  );
  assert.match(describeActivity("prospect_prepared", {}), /brief and reply draft/);
});
