import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { JSDOM } from "jsdom";
import {
  getFollowUpDelivery,
  previewFollowUp,
  sendFollowUp,
} from "../../src/server/follow-up-delivery.ts";
import {
  saveFollowUpDraft,
  updateFollowUpDraft,
} from "../../src/server/follow-up-drafts.ts";
import { updateEnquiry } from "../../src/server/enquiries.ts";
import { warsawToday } from "../../src/lib/follow-up.ts";

export async function checkFollowUpDrafts({ call, status, db, probe }) {
  assert(process.env.N8N_REPLY_DRAFT_TOKEN, "Set a test callback token");
  const endpoint = "/api/automation/prospects/follow-up-draft";
  const ids = [];
  let checks = 0;
  const equal = (actual, expected) => {
    assert.deepEqual(actual, expected);
    checks++;
  };
  const verify = (value) => {
    assert(value);
    checks++;
  };
  const rejects = async (fn, code) => {
    await assert.rejects(fn, (error) => error.status === code);
    checks++;
  };
  const callback = (
    input,
    {
      token = process.env.N8N_REPLY_DRAFT_TOKEN,
      contentType = "application/json",
      body = JSON.stringify(input),
    } = {},
  ) =>
    fetch(process.env.APP_URL + endpoint, {
      method: "POST",
      headers: {
        "Content-Type": contentType,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body,
    });
  const initialBody =
    "Hello Alex,\n\nThank you for describing your enquiry process. Which source should we review first?\n\nBest regards,\nStepan";
  const original =
    "Hello Alex,\n\nAn original AI draft with <img src=x onerror=alert(1)> as text.\n\n[Your name]";
  const edited =
    "Hello Alex,\n\nWould a quick review of your enquiry process still be useful? Happy to answer any questions.\n\nBest regards,\nStepan";
  const previewInput = {
    reviewVersion: 1,
    enquiryVersion: 1,
    subject: "Your enquiry",
    followUp: null,
  };
  async function fixture(firstStatus = "accepted", daysAgo = 2) {
    const id = randomUUID(), firstId = randomUUID();
    ids.push(id);
    const acceptedAt = new Date(Date.now() - daysAgo * 86400000);
    const firstPayload = {
      from: "website@mail.get-automated.ai",
      to: "follow-up@example.test",
      replyTo: "hello@get-automated.ai",
      subject: "Your enquiry",
      text: `${initialBody}\n\nGet Automated\nhttps://get-automated.ai`,
      html: "<p>A previously accepted first reply.</p>",
      messageId: `<reply-${firstId}@get-automated.ai>`,
    };
    await db().query(
      `INSERT INTO enquiries(id,submission_id,name,email,company,area,team_size,
       message,privacy_notice_version,status,notes,next_action,follow_up_on,
       notification_status,confirmation_status)
       VALUES($1,$2,'Follow-up visitor','follow-up@example.test','Example Studio',
       'sales','small','Help us follow up on enquiries.','enquiry-v4','contacted',
       'PRIVATE OWNER NOTE','PRIVATE NEXT ACTION',$3,'sent','sent')`,
      [id, randomUUID(), warsawToday()],
    );
    await db().query(
      `INSERT INTO prospect_jobs(id,enquiry_id,status,result,reply_text,reply_ready,reply_version)
       VALUES($1,$2,'completed',$3,$4,true,1)`,
      [
        randomUUID(),
        id,
        { method: "webhook-reply-v1", replyDraft: initialBody, replySource: "ai" },
        initialBody,
      ],
    );
    await db().query(
      `INSERT INTO reply_deliveries(id,enquiry_id,review_version,enquiry_version,provider,
       status,payload,attempts,accepted_at,approved_at,first_attempt_at,attempted_at)
       VALUES($1,$2,1,1,'smtp',$3,$4,$5,$6,$6,$6,$6)`,
      [
        firstId, id, firstStatus, firstPayload,
        firstStatus === "accepted" ? 1 : 0,
        firstStatus === "accepted" ? acceptedAt : null,
      ],
    );
    return { id, firstId, firstPayload, acceptedAt };
  }
  const firstInput = (item, message = original) => ({
    enquiryId: item.id,
    followUpNumber: 1,
    previousMessageId: item.firstId,
    intendedSendAt: new Date(item.acceptedAt.getTime() + 3 * 86400000).toISOString(),
    message,
  });
  async function state(enquiryId) {
    const [parent, first, job, drafts, deliveries, activity] = await Promise.all([
      db().query("SELECT *,follow_up_on::text AS due_date FROM enquiries WHERE id=$1", [enquiryId]),
      db().query("SELECT * FROM reply_deliveries WHERE enquiry_id=$1", [enquiryId]),
      db().query("SELECT * FROM prospect_jobs WHERE enquiry_id=$1", [enquiryId]),
      db().query("SELECT * FROM follow_up_drafts WHERE enquiry_id=$1 ORDER BY number", [enquiryId]),
      db().query("SELECT * FROM follow_up_deliveries WHERE enquiry_id=$1 ORDER BY id", [enquiryId]),
      db().query("SELECT * FROM enquiry_activity WHERE enquiry_id=$1 ORDER BY id", [enquiryId]),
    ]);
    return {
      parent: parent.rows[0], first: first.rows[0], job: job.rows[0],
      drafts: drafts.rows, deliveries: deliveries.rows, activity: activity.rows,
    };
  }
  async function accepted(input, duplicate = false, knownId) {
    const response = await callback(input);
    status(response, 200);
    equal(response.headers.get("cache-control"), "no-store");
    const body = await response.json();
    verify(typeof body.followUpId === "string");
    equal(body, {
      accepted: true,
      enquiryId: input.enquiryId,
      followUpId: knownId ?? body.followUpId,
      followUpNumber: input.followUpNumber,
      duplicate,
    });
    return body.followUpId;
  }
  async function unchangedReplay(input, draftId) {
    const before = await state(input.enquiryId);
    await accepted(input, true, draftId);
    status(await callback({ ...input, message: "A different generated draft." }), 409);
    equal(await state(input.enquiryId), before);
  }
  async function attentionRows() {
    const rows = new Map();
    let path = "/admin?view=attention";
    while (path) {
      const response = await call(path, "GET", undefined, true);
      status(response, 200);
      const document = new JSDOM(await response.text()).window.document;
      for (const row of document.querySelectorAll("a.enquiry-row"))
        rows.set(row.getAttribute("href").split("/").at(-1), row.textContent);
      path = [...document.querySelectorAll(".pagination a")]
        .find((link) => link.textContent.startsWith("Next"))?.getAttribute("href");
    }
    return rows;
  }
  const originalFetch = globalThis.fetch;
  const keys = ["MAIL_PROVIDER", "MAIL_FROM", "RESEND_API_KEY", "NOTIFICATION_EMAIL"];
  const originalEnv = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    const item = await fixture("accepted", 1);
    const input = firstInput(item, `  ${original}\n `);
    const before = await state(item.id);
    verify((await attentionRows()).has(item.id));
    status(await callback(input, { token: null }), 401);
    status(await callback(input, { token: "wrong" }), 401);
    status(await callback(input, { token: process.env.PROSPECT_AUTOMATION_TOKEN }), 401);
    status(await call(endpoint, "POST", input, true), 401);
    status(await call(endpoint), 405);
    for (const invalid of [
      {}, [], { ...input, enquiryId: "not-a-uuid" },
      { ...input, previousMessageId: "not-a-uuid" },
      { ...input, previousMessageId: undefined },
      ...[0, 4, 1.5, "1"].map((followUpNumber) => ({ ...input, followUpNumber })),
      { ...input, intendedSendAt: "2026-12-07T10:00:00" },
      { ...input, intendedSendAt: "not-a-date" },
      { ...input, intendedSendAt: "2100-01-01T12:00:00Z" },
      { ...input, intendedSendAt: "2099-12-31T23:30:00Z" },
      { ...input, message: null }, { ...input, message: { reply: "Nested" } },
      { ...input, message: " \n " }, { ...input, message: "x".repeat(4001) },
      { ...input, message: "Invalid\0text" }, { ...input, message: "Invalid \ud800" },
      { ...input, ready: true }, { ...input, to: "different@example.test" },
    ]) status(await callback(invalid), 400);
    status(await callback(input, { body: "{broken-json" }), 400);
    status(await callback(input, { contentType: "text/plain" }), 415);
    status(await callback({ ...input, message: "x".repeat(50000) }), 413);
    status(await callback({ ...input, previousMessageId: randomUUID() }), 409);
    status(await callback({ ...input, followUpNumber: 2 }), 409);
    status(await callback({ ...input, intendedSendAt: item.acceptedAt.toISOString() }), 409);
    const other = await fixture();
    status(await callback({ ...input, previousMessageId: other.firstId }), 409);
    const pending = await fixture("preview");
    status(await callback(firstInput(pending)), 409);
    status(await callback({ ...input, enquiryId: randomUUID() }), 404);
    equal(await state(item.id), before);

    const draftId = await accepted(input);
    const received = await state(item.id);
    const expectedDate = warsawToday(new Date(input.intendedSendAt));
    equal(received.parent, {
      ...before.parent,
      next_action: "Follow up #1",
      due_date: expectedDate,
      follow_up_on: received.parent.follow_up_on,
      notes: original,
      version: before.parent.version + 1,
      updated_at: received.parent.updated_at,
    });
    verify(received.parent.updated_at >= before.parent.updated_at);
    equal(received.activity.filter((row) => row.kind === "notes_updated").length, 1);
    equal(received.activity.filter((row) => row.kind === "follow_up_changed").map((row) => row.details), [{
      before: { action: before.parent.next_action, date: before.parent.due_date },
      after: { action: "Follow up #1", date: expectedDate },
    }]);
    verify(!JSON.stringify(received.activity).includes(original));
    equal(received.first, before.first);
    equal(received.job, before.job);
    equal(received.drafts.length, 1);
    equal(received.drafts[0].original_message, original);
    equal(received.drafts[0].previous_message_id, item.firstId);
    equal(received.drafts[0].intended_send_at.toISOString(), input.intendedSendAt);
    equal([received.drafts[0].reply_text, received.drafts[0].reply_ready, received.drafts[0].reply_version], [null, false, 0]);
    equal(received.deliveries, []);
    // The new callback version protects these fields from a previously open editor.
    status(await call(`/api/admin/enquiries/${item.id}`, "PATCH", {
      version: before.parent.version,
      status: before.parent.status,
      notes: "Stale owner notes",
      nextAction: "Stale next action",
      followUpDate: before.parent.due_date,
    }, true), 409);
    equal(await state(item.id), received);
    equal((await attentionRows()).has(item.id), false);
    await unchangedReplay(input, draftId);
    // Equivalent timezone representations are the same schedule, not a conflict.
    const equivalentTime = new Date(new Date(input.intendedSendAt).getTime() + 3600000)
      .toISOString().replace("Z", "+01:00");
    await accepted({ ...input, intendedSendAt: equivalentTime }, true, draftId);
    const page = await call(`/admin/enquiries/${item.id}`, "GET", undefined, true);
    status(page, 200);
    const document = new JSDOM(await page.text()).window.document;
    verify(document.body.textContent.includes("Follow-up emails"));
    verify([...document.querySelectorAll("textarea")].some((node) => node.value === original));
    equal(document.querySelector('[name="nextAction"]').value, "Follow up #1");
    equal(document.querySelector('[name="followUpDate"]').value, expectedDate);
    equal(document.querySelector('textarea[name="notes"]').value, original);
    equal(document.querySelector('img[src="x"]'), null);

    const base = `/api/admin/enquiries/${item.id}/follow-ups/${draftId}`;
    const receivedPreview = { ...previewInput, enquiryVersion: received.parent.version };
    const edit = { text: original, ready: true, version: 0 };
    status(await call(base, "PATCH", edit), 401);
    status(await call(`${base}/preview`, "POST", previewInput), 401);
    status(await call(`${base}/send`, "POST", { deliveryId: randomUUID(), confirmed: true }), 401);
    status(await fetch(process.env.APP_URL + `${base}/send`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: process.env.APP_URL,
        Authorization: `Bearer ${process.env.N8N_REPLY_DRAFT_TOKEN}`,
      },
      body: JSON.stringify({ deliveryId: randomUUID(), confirmed: true }),
    }), 401);
    for (const path of [base, `${base}/preview`, `${base}/send`])
      status(await call(path, path === base ? "PATCH" : "POST", {}, true, "https://attacker.test"), 403);
    status(await call(`/api/admin/enquiries/${other.id}/follow-ups/${draftId}`, "PATCH", edit, true), 404);
    status(await call(`${base}/preview`, "POST", receivedPreview, true), 409);
    let response = await call(base, "PATCH", edit, true);
    status(response, 200);
    equal(await response.json(), { ...edit, version: 1 });
    status(await call(`${base}/preview`, "POST", receivedPreview, true), 400);
    response = await call(base, "PATCH", { text: edited, ready: false, version: 1 }, true);
    status(response, 200);
    equal(await response.json(), { text: edited, ready: false, version: 2 });
    status(await call(`${base}/preview`, "POST", { ...receivedPreview, reviewVersion: 2 }, true), 409);
    response = await call(base, "PATCH", { text: edited, ready: true, version: 2 }, true);
    status(response, 200);
    equal(await response.json(), { text: edited, ready: true, version: 3 });
    await unchangedReplay(input, draftId);
    status(await call(base, "PATCH", { text: "Stale edit", ready: true, version: 2 }, true), 409);
    status(await call(`${base}/preview`, "POST", receivedPreview, true), 409);
    const readyPreview = { ...receivedPreview, reviewVersion: 3 };
    status(await call(`${base}/preview`, "POST", { ...readyPreview, enquiryVersion: before.parent.version }, true), 409);
    status(await call(`${base}/preview`, "POST", { ...readyPreview, to: "different@example.test" }, true), 400);
    status(await call(`${base}/preview`, "POST", { ...readyPreview, followUp: { action: "Unexpected reminder", date: warsawToday() } }, true), 400);
    response = await call(`${base}/preview`, "POST", readyPreview, true);
    status(response, 200);
    const oldPreview = await response.json();
    response = await call(`${base}/preview`, "POST", readyPreview, true);
    status(response, 200);
    let preview = await response.json();
    equal(preview.status, "preview");
    equal(preview.to, "follow-up@example.test");
    equal(preview.followUp, null);
    equal(preview.attempts, 0);
    verify(preview.text.startsWith(edited));
    verify(preview.html.includes("Best regards,<br>Stepan"));
    verify(!preview.html.includes("PRIVATE OWNER NOTE"));
    status(await call(`${base}/send`, "POST", { deliveryId: oldPreview.id, confirmed: true }, true), 409);
    status(await call(`${base}/send`, "POST", { deliveryId: preview.id, confirmed: false }, true), 400);
    status(await call(`${base}/send`, "POST", { deliveryId: preview.id, confirmed: true, to: "other@example.test" }, true), 400);
    await unchangedReplay(input, draftId);
    // Editing a ready draft invalidates its immutable preview until previewed again.
    const finalText = edited + "\n\nA short reply is all we need.";
    status(await call(base, "PATCH", { text: finalText, ready: true, version: 3 }, true), 200);
    status(await call(`${base}/send`, "POST", { deliveryId: preview.id, confirmed: true }, true), 409);
    response = await call(`${base}/preview`, "POST", { ...readyPreview, reviewVersion: 4 }, true);
    status(response, 200);
    preview = await response.json();
    await probe?.expect(item.id, 0);
    const approval = { deliveryId: preview.id, confirmed: true };
    const pair = await Promise.all([1, 2].map(() => call(`${base}/send`, "POST", approval, true)));
    pair.forEach((result) => status(result, 200));
    let delivery = await getFollowUpDelivery(item.id, draftId);
    equal(delivery.status, "accepted");
    equal(delivery.attempts, 1);
    equal(delivery.text, preview.text);
    let event = await probe?.expect(item.id, 1);
    if (event) {
      equal(event.conversation.firstReply.id, item.firstId);
      equal(event.conversation.firstReply.message, item.firstPayload.text);
      equal(event.conversation.followUps.length, 1);
      equal(event.conversation.followUps[0].id, preview.id);
      equal(event.conversation.followUps[0].message, preview.text);
      verify(!JSON.stringify(event).includes("PRIVATE OWNER NOTE"));
      verify(!JSON.stringify(event).includes("PRIVATE NEXT ACTION"));
      verify(!JSON.stringify(event).includes("original AI draft"));
      verify(!JSON.stringify(event).includes("providerMessageId"));
    }
    status(await call(`${base}/send`, "POST", approval, true), 200);
    await probe?.expect(item.id, 1);
    equal((await getFollowUpDelivery(item.id, draftId)).attempts, 1);
    status(await call(base, "PATCH", { text: "Changed after sending", ready: true, version: 4 }, true), 409);
    status(await call(`${base}/preview`, "POST", { ...readyPreview, reviewVersion: 4 }, true), 409);
    await unchangedReplay(input, draftId);
    equal((await state(item.id)).first, before.first);
    equal((await state(item.id)).parent.next_action, received.parent.next_action);
    equal((await state(item.id)).parent.due_date, received.parent.due_date);
    equal((await state(item.id)).parent.notes, original);

    const sentIds = [delivery.id];
    for (const number of [2, 3]) {
      const intended = new Date(delivery.acceptedAt);
      if (number === 2) intended.setUTCDate(intended.getUTCDate() + 6);
      else intended.setUTCMonth(intended.getUTCMonth() + 2);
      const body = {
        enquiryId: item.id,
        followUpNumber: number,
        previousMessageId: delivery.id,
        intendedSendAt: intended.toISOString(),
        message: `Hello Alex,\n\nReviewed follow-up ${number}.\n\nStepan`,
      };
      status(await callback({ ...body, previousMessageId: item.firstId }), 409);
      const parentBeforeNext = (await state(item.id)).parent;
      const nextId = await accepted(body);
      const nextState = await state(item.id);
      equal(nextState.parent.next_action, `Follow up #${number}`);
      equal(nextState.parent.due_date, warsawToday(intended));
      equal(nextState.parent.notes, body.message);
      equal(nextState.parent.version, parentBeforeNext.version + 1);
      equal(nextState.parent.status, parentBeforeNext.status);
      const nextBase = `/api/admin/enquiries/${item.id}/follow-ups/${nextId}`;
      status(await call(nextBase, "PATCH", { text: body.message, ready: true, version: 0 }, true), 200);
      const version = (await state(item.id)).parent.version;
      response = await call(`${nextBase}/preview`, "POST", { ...previewInput, enquiryVersion: version }, true);
      status(response, 200);
      preview = await response.json();
      // The final webhook can fail without undoing provider acceptance or resending.
      if (number === 3) probe?.respondWith(item.id, 503);
      response = await call(`${nextBase}/send`, "POST", { deliveryId: preview.id, confirmed: true }, true);
      status(response, 200);
      delivery = await response.json();
      equal(delivery.status, "accepted");
      equal(delivery.attempts, 1);
      sentIds.push(delivery.id);
      event = await probe?.expect(item.id, number);
      if (event) {
        equal(event.conversation.followUps.map((message) => message.id), sentIds);
        equal(event.conversation.followUps.at(-1).message, preview.text);
        equal(event.conversation.firstReply.message, item.firstPayload.text);
      }
      await unchangedReplay(body, nextId);
      status(await call(`${nextBase}/send`, "POST", { deliveryId: preview.id, confirmed: true }, true), 200);
      await probe?.expect(item.id, number);
    }
    status(await callback({ ...input, followUpNumber: 4, previousMessageId: delivery.id }), 400);
    await unchangedReplay(input, draftId);
    const completed = await state(item.id);
    equal(completed.drafts.length, 3);
    equal(completed.deliveries.filter((row) => row.status === "accepted").length, 3);
    equal(completed.activity.filter((row) => row.kind === "mail_sent" && row.details.channel === "follow-up").length, 3);

    const concurrent = await fixture();
    const same = firstInput(concurrent, "A single draft despite concurrent callbacks.");
    const competing = await Promise.all([1, 2].map(() => callback(same)));
    competing.forEach((result) => status(result, 200));
    equal((await Promise.all(competing.map((result) => result.json()))).map((body) => body.duplicate).sort(), [false, true]);
    equal((await state(concurrent.id)).drafts.length, 1);
    const different = await fixture();
    const alternatives = await Promise.all(["One draft.", "A competing draft."].map((message) => callback(firstInput(different, message))));
    equal(alternatives.map((response) => response.status).sort(), [200, 409]);
    equal((await state(different.id)).drafts.length, 1);
    equal((await state(different.id)).parent.version, 2);
    equal((await state(different.id)).parent.notes, (await state(different.id)).drafts[0].original_message);

    // The enquiry stores the Warsaw day, not the UTC day or the date written
    // before an arbitrary request offset. The draft keeps the full instant.
    for (const [intendedSendAt, expectedDay] of [
      ["2026-01-15T23:30:00Z", "2026-01-16"],
      ["2026-07-15T22:30:00Z", "2026-07-16"],
      ["2026-07-16T00:30:00+05:00", "2026-07-15"],
    ]) {
      const boundary = await fixture();
      await db().query("UPDATE reply_deliveries SET accepted_at='2020-01-01T12:00:00Z' WHERE id=$1", [boundary.firstId]);
      await accepted({ ...firstInput(boundary, "A follow-up near a date boundary."), intendedSendAt });
      const saved = await state(boundary.id);
      equal(saved.parent.due_date, expectedDay);
      equal(saved.drafts[0].intended_send_at.toISOString(), new Date(intendedSendAt).toISOString());
    }

    const due = await fixture("accepted", 10);
    const dueInput = firstInput(due, "Already due drafts remain reviewable.");
    const dueId = await accepted(dueInput);
    const dueToday = await fixture();
    await accepted({
      ...firstInput(dueToday, "Today's follow-up needs attention."),
      intendedSendAt: `${warsawToday()}T12:00:00+01:00`,
    });
    const attention = await attentionRows();
    verify(attention.get(due.id)?.includes("Follow up #1"));
    verify(attention.get(due.id)?.includes("Overdue"));
    verify(attention.get(dueToday.id)?.includes("Due today"));

    // Retried deliveries must not restore generated notes over later owner
    // changes or reopen an action that the owner already completed.
    const dueBeforeEdit = (await state(due.id)).parent;
    status(await call(`/api/admin/enquiries/${due.id}`, "PATCH", {
      version: dueBeforeEdit.version,
      status: "in_progress",
      notes: "Owner notes written after receiving the draft.",
      nextAction: "A different owner action",
      followUpDate: warsawToday(),
    }, true), 200);
    await unchangedReplay(dueInput, dueId);
    const dueBeforeCompletion = (await state(due.id)).parent;
    status(await call(`/api/admin/enquiries/${due.id}/follow-up`, "POST", { version: dueBeforeCompletion.version }, true), 200);
    await unchangedReplay(dueInput, dueId);
    const dueAfterCompletion = (await state(due.id)).parent;
    equal(dueAfterCompletion.next_action, "");
    equal(dueAfterCompletion.due_date, null);
    equal(dueAfterCompletion.notes, "Owner notes written after receiving the draft.");
    equal((await attentionRows()).has(due.id), false);

    const closed = await fixture();
    const closedInput = firstInput(closed);
    const closedId = await accepted(closedInput);
    await updateFollowUpDraft(closed.id, closedId, { text: edited, ready: true, version: 0 });
    const closedVersion = (await state(closed.id)).parent.version;
    const closedPreview = await previewFollowUp(closed.id, closedId, { ...previewInput, enquiryVersion: closedVersion });
    await updateEnquiry(closed.id, {
      version: closedVersion,
      status: "closed",
      notes: "PRIVATE OWNER NOTE",
      nextAction: "",
      followUpDate: null,
    });
    status(await callback(closedInput), 409);
    status(await call(`/api/admin/enquiries/${closed.id}/follow-ups/${closedId}`, "PATCH", { text: edited, ready: true, version: 1 }, true), 409);
    await rejects(() => previewFollowUp(closed.id, closedId, previewInput), 409);
    await rejects(() => sendFollowUp(closed.id, closedId, closedPreview.id), 409);

    // A follow-up and its exact message snapshot are deleted with the parent.
    status(await call(`/api/admin/enquiries/${item.id}`, "DELETE", { version: completed.parent.version }, true), 200);
    const deleted = await state(item.id);
    equal(deleted, { parent: undefined, first: undefined, job: undefined, drafts: [], deliveries: [], activity: [] });
    status(await callback(input), 404);
    equal(await getFollowUpDelivery(item.id, draftId), null);

    // Only the transport below is mocked; all claims, retries, snapshots and
    // after-commit notifications use the real database and production services.
    Object.assign(process.env, {
      MAIL_PROVIDER: "resend", MAIL_FROM: "website@mail.get-automated.ai",
      RESEND_API_KEY: "re_fake_test_key", NOTIFICATION_EMAIL: "hello@get-automated.ai",
    });
    const requests = [], acceptedEvents = [];
    let fail = true;
    globalThis.fetch = async (url, options) => {
      if (url !== "https://api.resend.com/emails") return originalFetch(url, options);
      requests.push({ body: JSON.parse(options.body), key: options.headers["Idempotency-Key"] });
      await new Promise((resolve) => setTimeout(resolve, 25));
      return fail ? Response.json({ error: "unavailable" }, { status: 503 }) : Response.json({ id: randomUUID() });
    };
    const onAccepted = async (payload) => {
      const message = payload.conversation.followUps.at(-1);
      const row = (await db().query("SELECT * FROM follow_up_deliveries WHERE id=$1", [message.id])).rows[0];
      equal(row.status, "accepted");
      equal(message.acceptedAt, row.accepted_at.toISOString());
      equal(message.message, row.payload.text);
      acceptedEvents.push(payload);
    };
    async function prepared() {
      const parent = await fixture();
      const result = await saveFollowUpDraft(firstInput(parent, edited));
      await updateFollowUpDraft(parent.id, result.followUpId, { text: edited, ready: true, version: 0 });
      const enquiryVersion = (await state(parent.id)).parent.version;
      const draftPreview = await previewFollowUp(parent.id, result.followUpId, { ...previewInput, enquiryVersion });
      return { ...parent, draftId: result.followUpId, preview: draftPreview, enquiryVersion };
    }
    const retry = await prepared();
    let result = await sendFollowUp(retry.id, retry.draftId, retry.preview.id, onAccepted);
    equal(result.status, "unconfirmed");
    equal(result.retryAllowed, true);
    equal(acceptedEvents.length, 0);
    equal(requests[0].body.to, [retry.preview.to]);
    equal(requests[0].body.from, retry.preview.from);
    equal(requests[0].body.reply_to, retry.preview.replyTo);
    equal(requests[0].body.subject, retry.preview.subject);
    equal(requests[0].body.text, retry.preview.text);
    equal(requests[0].body.html, retry.preview.html);
    await rejects(() => updateFollowUpDraft(retry.id, retry.draftId, { text: "Changed", ready: true, version: 1 }), 409);
    await rejects(() => saveFollowUpDraft({ ...firstInput(retry), followUpNumber: 2, previousMessageId: retry.preview.id }), 409);
    await updateEnquiry(retry.id, { version: retry.enquiryVersion, status: "in_progress", notes: "Changed owner note", nextAction: "New action", followUpDate: warsawToday() });
    process.env.MAIL_FROM = "different@mail.get-automated.ai";
    fail = false;
    result = await sendFollowUp(retry.id, retry.draftId, retry.preview.id, onAccepted);
    equal(result.status, "accepted");
    equal(result.attempts, 2);
    equal(requests[1], requests[0]);
    equal(acceptedEvents.length, 1);
    equal((await state(retry.id)).parent.next_action, "New action");
    await sendFollowUp(retry.id, retry.draftId, retry.preview.id, onAccepted);
    equal(requests.length, 2);
    equal(acceptedEvents.length, 1);

    const stale = await prepared();
    await db().query("UPDATE follow_up_deliveries SET created_at=now()-interval '16 minutes' WHERE draft_id=$1", [stale.draftId]);
    await rejects(() => sendFollowUp(stale.id, stale.draftId, stale.preview.id, onAccepted), 409);
    const refreshed = await previewFollowUp(stale.id, stale.draftId, { ...previewInput, enquiryVersion: stale.enquiryVersion });
    await updateEnquiry(stale.id, { version: stale.enquiryVersion, status: "in_progress", notes: "New notes", nextAction: "Review", followUpDate: warsawToday() });
    await rejects(() => sendFollowUp(stale.id, stale.draftId, refreshed.id, onAccepted), 409);
    equal(requests.length, 2);

    const recovering = await prepared();
    await db().query(`UPDATE follow_up_deliveries SET status='sending',attempts=1,approved_at=now(),
      first_attempt_at=now()-interval '10 minutes',attempted_at=now()-interval '6 minutes' WHERE draft_id=$1`, [recovering.draftId]);
    verify((await getFollowUpDelivery(recovering.id, recovering.draftId)).retryAllowed);
    equal((await sendFollowUp(recovering.id, recovering.draftId, recovering.preview.id, onAccepted)).status, "accepted");
    equal(requests.length, 3);
    equal(acceptedEvents.length, 2);
    const expired = await prepared();
    await db().query(`UPDATE follow_up_deliveries SET status='unconfirmed',attempts=1,
      first_attempt_at=now()-interval '24 hours',attempted_at=now()-interval '24 hours' WHERE draft_id=$1`, [expired.draftId]);
    equal((await getFollowUpDelivery(expired.id, expired.draftId)).retryAllowed, false);
    await rejects(() => sendFollowUp(expired.id, expired.draftId, expired.preview.id, onAccepted), 409);
    await db().query("UPDATE follow_up_deliveries SET first_attempt_at=now(),attempts=5 WHERE draft_id=$1", [expired.draftId]);
    await rejects(() => sendFollowUp(expired.id, expired.draftId, expired.preview.id, onAccepted), 409);
    await db().query("UPDATE follow_up_deliveries SET provider='smtp',attempts=1 WHERE draft_id=$1", [expired.draftId]);
    process.env.MAIL_PROVIDER = "smtp";
    await rejects(() => sendFollowUp(expired.id, expired.draftId, expired.preview.id, onAccepted), 409);
    equal(requests.length, 3);
    equal(acceptedEvents.length, 2);

    process.env.MAIL_PROVIDER = "resend";
    const failedHook = await prepared();
    let hookCalls = 0;
    result = await sendFollowUp(failedHook.id, failedHook.draftId, failedHook.preview.id, () => {
      hookCalls++;
      throw new Error("Synthetic scheduling failure");
    });
    equal(result.status, "accepted");
    equal(hookCalls, 1);
    await sendFollowUp(failedHook.id, failedHook.draftId, failedHook.preview.id, onAccepted);
    equal(requests.length, 4);
    equal(acceptedEvents.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of keys)
      originalEnv[key] === undefined ? delete process.env[key] : (process.env[key] = originalEnv[key]);
    await db().query("DELETE FROM enquiries WHERE id=ANY($1::uuid[])", [ids]);
  }
  return checks;
}
