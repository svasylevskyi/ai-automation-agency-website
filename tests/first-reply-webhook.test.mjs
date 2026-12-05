import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { env } from "../src/server/env.ts";
import { postFirstReplyWebhook } from "../src/server/first-reply-webhook.ts";

const config = {
  DATABASE_URL: "postgresql://test:test@localhost/agency_test",
  APP_URL: "http://localhost:3000",
  BETTER_AUTH_SECRET: randomBytes(48).toString("base64url"),
  MAIL_PROVIDER: "smtp",
  PROSPECT_AUTOMATION_ENABLED: "false",
  N8N_REPLY_DRAFT_TOKEN: "",
  N8N_ENQUIRY_WEBHOOK_URL: "https://n8n.example.test/webhook/submission",
  N8N_FIRST_REPLY_WEBHOOK_URL: "",
};
const destination =
  "https://n8n.example.test/webhook/first-reply?token=private-test-token";
const payload = {
  id: randomUUID(),
  createdAt: "2026-12-04T09:30:00.000Z",
  name: "Alex Morgan",
  email: "alex@example.test",
  company: "Example Studio",
  enquiryRoute: null,
  businessWebsite: "",
  currentTools: "",
  area: "operations",
  teamSize: "small",
  message: "Private enquiry content",
  assessment: null,
  privacyNoticeVersion: "enquiry-v4",
  privacyAcknowledged: true,
  conversation: {
    firstReply: {
      id: randomUUID(),
      direction: "outbound",
      from: "website@mail.get-automated.ai",
      to: "alex@example.test",
      replyTo: "hello@get-automated.ai",
      subject: "Following up on your enquiry",
      message: "Hello Alex,\n\nOwner-edited response.\n\nGet Automated\nhttps://get-automated.ai",
      acceptedAt: "2026-12-04T09:45:00.000Z",
    },
    followUps: [],
  },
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

test("first-reply notification is disabled by default and never falls back to the submission URL", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("No request should be made");
  });
  const log = t.mock.method(console, "error", () => {});
  await configured(async () => {
    delete process.env.N8N_FIRST_REPLY_WEBHOOK_URL;
    assert.equal(env().N8N_FIRST_REPLY_WEBHOOK_URL, "");
    await postFirstReplyWebhook(payload);
    for (const disabled of ["", "   "]) {
      process.env.N8N_FIRST_REPLY_WEBHOOK_URL = disabled;
      await postFirstReplyWebhook(payload);
    }
    assert.equal(
      env().N8N_ENQUIRY_WEBHOOK_URL,
      config.N8N_ENQUIRY_WEBHOOK_URL,
    );
  });
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(log.mock.callCount(), 0);
});

test("first-reply webhook posts the approved contract only to its own URL with a bounded non-redirecting request", async (t) => {
  const controller = new AbortController();
  const timeout = t.mock.method(AbortSignal, "timeout", (milliseconds) => {
    assert.equal(milliseconds, 5000);
    return controller.signal;
  });
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, destination);
    assert.equal(options.method, "POST");
    assert.deepEqual(options.headers, { "Content-Type": "application/json" });
    assert.deepEqual(JSON.parse(options.body), payload);
    assert.equal(options.redirect, "manual");
    assert.equal(options.cache, "no-store");
    assert.equal(options.signal, controller.signal);
    return new Response("Successful response body is ignored", { status: 202 });
  });
  await configured(async () => {
    process.env.N8N_FIRST_REPLY_WEBHOOK_URL = `  ${destination}  `;
    await postFirstReplyWebhook(payload);
  });
  assert.equal(timeout.mock.callCount(), 1);
  assert.equal(fetch.mock.callCount(), 1);
});

test("rejected redirects and HTTP failures never retry or expose webhook URLs and conversation content", async (t) => {
  const logs = [];
  t.mock.method(console, "error", (...args) => logs.push(args));
  let responseStatus = 307;
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    new Response("Private provider response", {
      status: responseStatus,
      headers: { Location: "https://other.example.test/steal" },
    }),
  );
  const statuses = [301, 307, 401, 429, 503];
  await configured(async () => {
    process.env.N8N_FIRST_REPLY_WEBHOOK_URL = destination;
    for (const status of statuses) {
      responseStatus = status;
      await assert.doesNotReject(postFirstReplyWebhook(payload));
    }
  });
  assert.equal(fetch.mock.callCount(), statuses.length);
  assert.deepEqual(logs, statuses.map((status) => [
    "First reply webhook rejected",
    { id: payload.id, deliveryId: payload.conversation.firstReply.id, status },
  ]));
});

test("invalid destinations, network errors and timeouts are isolated and log identifiers only", async (t) => {
  const logs = [];
  t.mock.method(console, "error", (...args) => logs.push(args));
  let failure = new Error(`${destination}: ${payload.message}`);
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw failure;
  });
  await configured(async () => {
    for (const invalid of ["invalid-private-url", "file:///private-path", "ftp://private.example.test"]) {
      process.env.N8N_FIRST_REPLY_WEBHOOK_URL = invalid;
      await assert.doesNotReject(postFirstReplyWebhook(payload));
    }
    assert.equal(fetch.mock.callCount(), 0);
    process.env.N8N_FIRST_REPLY_WEBHOOK_URL = destination;
    await assert.doesNotReject(postFirstReplyWebhook(payload));
    failure = new DOMException("Private timeout details", "TimeoutError");
    await assert.doesNotReject(postFirstReplyWebhook(payload));
  });
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(logs.length, 5);
  for (const log of logs) assert.deepEqual(log, [
    "First reply webhook delivery failed",
    { id: payload.id, deliveryId: payload.conversation.firstReply.id },
  ]);
});

test("follow-up notifications reuse the configured URL and identify the newly accepted email on failure", async (t) => {
  const followUp = {
    ...payload.conversation.firstReply,
    id: randomUUID(),
    message: "The approved follow-up, including the agency footer.",
    acceptedAt: "2026-12-07T09:45:00.000Z",
  };
  const history = {
    ...payload,
    conversation: { ...payload.conversation, followUps: [followUp] },
  };
  const logs = [];
  t.mock.method(console, "error", (...args) => logs.push(args));
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, destination);
    assert.deepEqual(JSON.parse(options.body), history);
    return new Response("Rejected", { status: 503 });
  });
  await configured(async () => {
    process.env.N8N_FIRST_REPLY_WEBHOOK_URL = destination;
    await postFirstReplyWebhook(history);
  });
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(logs, [[
    "First reply webhook rejected",
    { id: payload.id, deliveryId: followUp.id, status: 503 },
  ]]);
});
