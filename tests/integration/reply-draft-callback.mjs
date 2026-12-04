import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { JSDOM } from "jsdom";

export async function checkReplyDraftCallback({ call, status, db }) {
  assert(process.env.N8N_REPLY_DRAFT_TOKEN, "Set a test callback token");
  const endpoint = "/api/automation/prospects/reply-draft";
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
  const legacyResult = {
    method: "rules-v1",
    brief: "An existing prospect brief.",
    discoveryQuestions: ["Which process should we review?"],
    nextAction: "Review the enquiry.",
    replyDraft: "An existing reply draft.",
  };
  async function fixture(jobStatus, result = null) {
    const enquiryId = randomUUID();
    ids.push(enquiryId);
    await db().query(
      `INSERT INTO enquiries(id,submission_id,name,email,area,team_size,message,
        privacy_notice_version,notes,notification_status,confirmation_status)
       VALUES($1,$2,'Callback visitor','callback@example.test','sales','small',
        'Help with our enquiry process.','enquiry-v4','Private owner note','sent','sent')`,
      [enquiryId, randomUUID()],
    );
    if (jobStatus) {
      await db().query(
        `INSERT INTO prospect_jobs(id,enquiry_id,status,result,claim_token,lease_until,attempts)
         VALUES($1,$2,$3,$4,$5,now()+interval '10 minutes',$6)`,
        [
          randomUUID(),
          enquiryId,
          jobStatus,
          result ? JSON.stringify(result) : null,
          randomUUID(),
          jobStatus === "failed" ? 5 : 1,
        ],
      );
    }
    return enquiryId;
  }
  async function state(enquiryId) {
    const [parent, job, activity, delivery] = await Promise.all([
      db().query("SELECT * FROM enquiries WHERE id=$1", [enquiryId]),
      db().query("SELECT * FROM prospect_jobs WHERE enquiry_id=$1", [enquiryId]),
      db().query(
        "SELECT * FROM enquiry_activity WHERE enquiry_id=$1 ORDER BY id",
        [enquiryId],
      ),
      db().query("SELECT * FROM reply_deliveries WHERE enquiry_id=$1", [enquiryId]),
    ]);
    return {
      parent: parent.rows[0],
      job: job.rows[0],
      activity: activity.rows,
      delivery: delivery.rows[0],
    };
  }
  async function accepted(input, duplicate = false) {
    const response = await callback(input);
    status(response, 200);
    equal(response.headers.get("cache-control"), "no-store");
    equal(await response.json(), {
      accepted: true,
      enquiryId: input.enquiryId,
      duplicate,
    });
  }
  async function unchangedReplay(input) {
    const before = await state(input.enquiryId);
    await accepted(input, true);
    status(
      await callback({ ...input, message: "A different generated draft." }),
      409,
    );
    equal(await state(input.enquiryId), before);
  }

  try {
    const enquiryId = await fixture();
    // This is the exact body shape produced by the uploaded final HTTP node.
    const webhook = { body: { id: enquiryId } };
    const model = {
      output: [
        {
          content: [
            {
              text: {
                reply:
                  "  Hello Alex,\n\nPlease review <img src=x onerror=alert(1)> as text.\n\n[Your name]\n  ",
              },
            },
          ],
        },
      ],
    };
    const input = {
      enquiryId: webhook.body.id,
      message: model.output[0].content[0].text.reply,
    };
    const original = input.message.trim();
    const initial = await state(enquiryId);
    status(await callback(input, { token: null }), 401);
    status(await callback(input, { token: "wrong" }), 401);
    status(
      await callback(input, { token: process.env.PROSPECT_AUTOMATION_TOKEN }),
      401,
    );
    status(await call(endpoint, "POST", input, true), 401);
    status(await call(endpoint), 405);
    for (const invalid of [
      {},
      [],
      { ...input, enquiryId: "not-a-uuid" },
      { enquiryId },
      { ...input, message: null },
      { ...input, message: { reply: "Nested replies are not the contract" } },
      { ...input, message: " \n " },
      { ...input, message: "x".repeat(4001) },
      { ...input, message: "Invalid\0text" },
      { ...input, message: "Unpaired surrogate \ud800" },
      { ...input, ready: true },
      { ...input, to: "someone-else@example.test" },
    ]) status(await callback(invalid), 400);
    status(await callback(input, { body: "{broken-json" }), 400);
    status(
      await callback(input, { body: JSON.stringify(JSON.stringify(input)) }),
      400,
    );
    status(await callback(input, { contentType: "text/plain" }), 415);
    status(await callback({ ...input, message: "x".repeat(50000) }), 413);
    equal(await state(enquiryId), initial);

    await accepted(input);
    const received = await state(enquiryId);
    equal(received.parent, initial.parent);
    equal(received.job.status, "completed");
    equal(received.job.result, {
      method: "webhook-reply-v1",
      replyDraft: original,
      replySource: "ai",
    });
    equal(
      [
        received.job.reply_text,
        received.job.reply_ready,
        received.job.reply_version,
      ],
      [null, false, 0],
    );
    verify(received.job.completed_at instanceof Date);
    equal(received.delivery, undefined);
    equal(received.activity.map(({ kind, details }) => ({ kind, details })), [
      { kind: "prospect_prepared", details: { source: "webhook" } },
    ]);
    await unchangedReplay(input);
    const page = await call(
      `/admin/enquiries/${enquiryId}`,
      "GET",
      undefined,
      true,
    );
    status(page, 200);
    const document = new JSDOM(await page.text()).window.document;
    equal(document.querySelector("#owner-reply-text")?.value, original);
    verify(
      document
        .querySelector(".reply-draft-editor")
        ?.textContent.includes("Draft ready for review"),
    );
    verify(
      document
        .querySelector(".reply-draft-editor")
        ?.textContent.includes("AI-assisted"),
    );
    equal(document.querySelector(".prospect-card img"), null);
    const headings = [...document.querySelectorAll(".prospect-card h3")].map(
      (node) => node.textContent,
    );
    for (const missing of [
      "Prospect brief",
      "Discovery questions",
      "Suggested next action",
    ])
      verify(!headings.includes(missing));
    const inbox = new JSDOM(
      await (await call("/admin?view=all", "GET", undefined, true)).text(),
    ).window.document;
    verify(
      inbox
        .querySelector(`a.enquiry-row[href="/admin/enquiries/${enquiryId}"]`)
        ?.textContent.includes("Automation processed"),
    );

    const draftUrl = `/api/admin/enquiries/${enquiryId}/prospect/reply-draft`;
    const previewUrl = `/api/admin/enquiries/${enquiryId}/reply/preview`;
    const previewInput = {
      reviewVersion: 1,
      enquiryVersion: 1,
      subject: "Your enquiry",
      followUp: null,
    };
    status(await call(previewUrl, "POST", previewInput, true), 409);
    const edit = {
      text: "Hello Alex,\n\nWhich source receives most of your enquiries?\n\nStepan",
      ready: false,
      version: 0,
    };
    let response = await call(draftUrl, "PATCH", edit, true);
    status(response, 200);
    equal(await response.json(), { ...edit, version: 1 });
    await unchangedReplay(input);
    response = await call(
      draftUrl,
      "PATCH",
      { ...edit, version: 1, ready: true },
      true,
    );
    status(response, 200);
    equal(await response.json(), { ...edit, ready: true, version: 2 });
    await unchangedReplay(input);
    response = await call(
      previewUrl,
      "POST",
      { ...previewInput, reviewVersion: 2 },
      true,
    );
    status(response, 200);
    const preview = await response.json();
    equal(preview.status, "preview");
    equal(preview.to, "callback@example.test");
    equal(preview.attempts, 0);
    verify(preview.text.includes(edit.text));
    await unchangedReplay(input);
    // Simulate provider states without sending mail. Callback retries must not
    // alter the exact already-approved envelope, review, attempts or timestamps.
    await db().query(
      `UPDATE reply_deliveries SET status='sending',attempts=1,claim=$2,
       approved_at=now(),first_attempt_at=now(),attempted_at=now() WHERE enquiry_id=$1`,
      [enquiryId, randomUUID()],
    );
    await unchangedReplay(input);
    await db().query(
      `UPDATE reply_deliveries SET status='accepted',claim=NULL,accepted_at=now(),
       provider_message_id='synthetic-provider-reference' WHERE enquiry_id=$1`,
      [enquiryId],
    );
    await unchangedReplay(input);

    const identicalId = await fixture();
    const pair = await Promise.all(
      [1, 2].map(() =>
        callback({ enquiryId: identicalId, message: "Same reply." }),
      ),
    );
    pair.forEach((result) => status(result, 200));
    equal(
      (await Promise.all(pair.map((result) => result.json())))
        .map((body) => body.duplicate)
        .sort(),
      [false, true],
    );
    equal((await state(identicalId)).activity.length, 1);
    const differentId = await fixture();
    const messages = ["First possible draft.", "Second possible draft."];
    const competing = await Promise.all(
      messages.map((message) => callback({ enquiryId: differentId, message })),
    );
    equal(competing.map((result) => result.status).sort(), [200, 409]);
    const winner =
      messages[competing.findIndex((result) => result.status === 200)];
    equal((await state(differentId)).job.result.replyDraft, winner);
    equal((await state(differentId)).activity.length, 1);

    for (const jobStatus of ["pending", "running", "failed"]) {
      const id = await fixture(jobStatus);
      const before = await state(id);
      await accepted({
        enquiryId: id,
        message: "Webhook draft supersedes unreviewed polling work.",
      });
      const after = await state(id);
      equal(after.parent, before.parent);
      equal(after.job.id, before.job.id);
      equal(after.job.status, "completed");
      equal([after.job.claim_token, after.job.lease_until], [null, null]);
      const stale = await fetch(
        process.env.APP_URL + "/api/automation/prospects/complete",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${process.env.PROSPECT_AUTOMATION_TOKEN}`,
          },
          body: JSON.stringify({
            jobId: before.job.id,
            claimToken: before.job.claim_token,
            result: legacyResult,
          }),
        },
      );
      status(stale, 409);
      equal(await state(id), after);
    }
    for (const [jobStatus, result] of [
      ["completed", legacyResult],
      ["cancelled", null],
    ]) {
      const id = await fixture(jobStatus, result);
      const before = await state(id);
      status(
        await callback({ enquiryId: id, message: "Must not replace this work." }),
        409,
      );
      equal(await state(id), before);
    }

    const boundaryId = await fixture();
    await accepted({ enquiryId: boundaryId, message: "x".repeat(4000) });
    equal((await state(boundaryId)).job.result.replyDraft.length, 4000);
    const closedId = await fixture();
    await db().query("UPDATE enquiries SET status='closed' WHERE id=$1", [
      closedId,
    ]);
    const closed = await state(closedId);
    status(await callback({ enquiryId: closedId, message: "Late reply." }), 409);
    equal(await state(closedId), closed);
    status(await callback({ enquiryId: randomUUID(), message: "Missing enquiry." }), 404);

    // Delete through the owner API, including its draft, preview and history;
    // a later successful-workflow retry must not recreate any of them.
    status(
      await call(
        `/api/admin/enquiries/${enquiryId}`,
        "DELETE",
        { version: 1 },
        true,
      ),
      200,
    );
    const deleted = await state(enquiryId);
    equal(deleted, {
      parent: undefined,
      job: undefined,
      activity: [],
      delivery: undefined,
    });
    status(await callback(input), 404);
    equal(await state(enquiryId), deleted);
  } finally {
    await db().query("DELETE FROM enquiries WHERE id=ANY($1::uuid[])", [ids]);
  }
  return checks;
}
