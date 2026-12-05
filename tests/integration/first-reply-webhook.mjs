import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { db } from "../../src/server/db.ts";
import { recommendAssessment } from "../../src/lib/assessment.ts";
import { warsawToday } from "../../src/lib/follow-up.ts";

export async function listenForFirstReplyWebhooks() {
  const url = process.env.N8N_FIRST_REPLY_WEBHOOK_URL;
  if (!url) return;
  assert.equal(url, "http://127.0.0.1:45680/test-first-reply");
  const received = [];
  const errors = [];
  const responses = new Map();
  const expected = new Map();
  let checks = 0;
  const server = createServer(async (request, response) => {
    try {
      assert.equal(request.method, "POST");
      assert.equal(request.url, "/test-first-reply");
      assert.equal(request.headers["content-type"], "application/json");
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks));
      const parent = (
        await db().query("SELECT * FROM enquiries WHERE id=$1", [body.id])
      ).rows[0];
      const delivery = (
        await db().query("SELECT * FROM reply_deliveries WHERE enquiry_id=$1", [
          body.id,
        ])
      ).rows[0];
      const followUps = (
        await db().query(
          `SELECT delivery.* FROM follow_up_deliveries delivery
           JOIN follow_up_drafts draft ON draft.id=delivery.draft_id
           WHERE delivery.enquiry_id=$1 AND delivery.status='accepted'
           ORDER BY draft.number`,
          [body.id],
        )
      ).rows;
      assert(parent, "The enquiry still exists when its event arrives");
      assert.equal(
        delivery?.status,
        "accepted",
        "A separate database connection must see the committed acceptance",
      );
      assert.deepEqual(body, {
        id: parent.id,
        createdAt: parent.created_at.toISOString(),
        name: parent.name,
        email: parent.email,
        company: parent.company,
        enquiryRoute: parent.enquiry_route,
        businessWebsite: parent.business_website,
        currentTools: parent.current_tools,
        area: parent.area,
        teamSize: parent.team_size,
        message: parent.message,
        assessment: parent.assessment,
        privacyNoticeVersion: parent.privacy_notice_version,
        privacyAcknowledged: true,
        conversation: {
          firstReply: {
            id: delivery.id,
            direction: "outbound",
            from: delivery.payload.from,
            to: delivery.payload.to,
            replyTo: delivery.payload.replyTo,
            subject: delivery.payload.subject,
            message: delivery.payload.text,
            acceptedAt: delivery.accepted_at.toISOString(),
          },
          followUps: followUps.map((followUp) => ({
            id: followUp.id,
            direction: "outbound",
            from: followUp.payload.from,
            to: followUp.payload.to,
            replyTo: followUp.payload.replyTo,
            subject: followUp.payload.subject,
            message: followUp.payload.text,
            acceptedAt: followUp.accepted_at.toISOString(),
          })),
        },
      });
      checks += 6;
      received.push(body);
      const code = responses.get(body.id) ?? 204;
      response.writeHead(
        code,
        code === 307 ? { Location: "/must-not-forward-conversation" } : {},
      );
    } catch (error) {
      errors.push(error);
      response.writeHead(500);
    } finally {
      response.end();
    }
  });
  server.listen(45680, "127.0.0.1");
  await once(server, "listening");
  const failIfErrored = () => {
    if (errors.length) throw errors[0];
  };
  return {
    respondWith: (id, status) => responses.set(id, status),
    async expect(id, count = 1) {
      expected.set(id, count);
      for (let attempt = 0; attempt < 100; attempt++) {
        failIfErrored();
        if (received.filter((item) => item.id === id).length >= count) break;
        await delay(25);
      }
      // Give after-response callbacks time to expose an unwanted duplicate.
      await delay(75);
      failIfErrored();
      const events = received.filter((item) => item.id === id);
      assert.equal(events.length, count);
      checks++;
      return events.at(-1);
    },
    async check() {
      await delay(75);
      failIfErrored();
      assert.deepEqual(
        received.map((item) => item.id).sort(),
        [...expected].flatMap(([id, count]) => Array(count).fill(id)).sort(),
      );
      return checks + 1;
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

export async function checkFirstReplyWebhooks({ call, status, db, probe }) {
  if (!probe) return 0;
  const ids = [];
  let checks = 0;
  const equal = (actual, expected) => {
    assert.deepEqual(actual, expected);
    checks++;
  };
  const original = "An original generated draft that the owner will rewrite.";
  const edited =
    "Hello Alex,\n\nHere is the owner's reviewed reply with updated details.\n\nBest regards,\nStepan";
  const answers = {
    version: 1,
    area: "sales",
    teamSize: "small",
    workflowDescription: "Keep track of enquiries and replies",
    tools: "Gmail and Google Sheets",
    frequency: "daily",
    difficulty: "chasing",
    goal: "speed",
    timing: "soon",
  };
  const assessment = {
    ...answers,
    recommendation: recommendAssessment(answers),
  };
  try {
    for (const responseCode of [204, 503, 307]) {
      const id = randomUUID();
      ids.push(id);
      await db().query(
        `INSERT INTO enquiries(id,submission_id,name,email,company,area,team_size,
          message,privacy_notice_version,assessment,enquiry_route,business_website,
          current_tools,notes,notification_status,confirmation_status)
         VALUES($1,$2,'First reply visitor','first-reply@example.test','Example Studio',
          'sales','small','Help us follow up on enquiries.','enquiry-v4',$3,
          'enquiry-process review','https://example.test','Gmail and Google Sheets',
          'PRIVATE OWNER NOTE','sent','sent')`,
        [id, randomUUID(), responseCode === 204 ? assessment : null],
      );
      await db().query(
        `INSERT INTO prospect_jobs(id,enquiry_id,status,result)
         VALUES($1,$2,'completed',$3)`,
        [
          randomUUID(),
          id,
          { method: "webhook-reply-v1", replyDraft: original, replySource: "ai" },
        ],
      );
      probe.respondWith(id, responseCode);
      status(
        await call(
          `/api/admin/enquiries/${id}/prospect/reply-draft`,
          "PATCH",
          { text: edited, version: 0, ready: true },
          true,
        ),
        200,
      );
      const base = `/api/admin/enquiries/${id}/reply`;
      const response = await call(
        `${base}/preview`,
        "POST",
        {
          reviewVersion: 1,
          enquiryVersion: 1,
          subject: `Reviewed reply (${responseCode})`,
          followUp: { action: "PRIVATE INTERNAL REMINDER", date: warsawToday() },
        },
        true,
      );
      status(response, 200);
      const preview = await response.json();
      await probe.expect(id, 0);
      const approval = { deliveryId: preview.id, confirmed: true };
      const sent = await call(`${base}/send`, "POST", approval, true);
      status(sent, 200);
      equal((await sent.json()).status, "accepted");
      const event = await probe.expect(id);
      equal(event.conversation.firstReply.message, preview.text);
      assert(event.conversation.firstReply.message.startsWith(edited));
      assert(!JSON.stringify(event).includes(original));
      assert(!JSON.stringify(event).includes("PRIVATE OWNER NOTE"));
      assert(!JSON.stringify(event).includes("PRIVATE INTERNAL REMINDER"));
      checks += 4;
      equal(event.assessment, responseCode === 204 ? assessment : null);
      status(await call(`${base}/send`, "POST", approval, true), 200);
      await probe.expect(id);
      equal(
        (
          await db().query(
            "SELECT status,attempts FROM reply_deliveries WHERE enquiry_id=$1",
            [id],
          )
        ).rows[0],
        { status: "accepted", attempts: 1 },
      );
    }
  } finally {
    await db().query("DELETE FROM enquiries WHERE id=ANY($1::uuid[])", [ids]);
  }
  return checks;
}
