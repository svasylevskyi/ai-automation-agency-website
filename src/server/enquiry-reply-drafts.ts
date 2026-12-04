import { randomUUID, timingSafeEqual } from "node:crypto";
import type { EnquiryReplyDraft, WebhookReplyResult } from "../lib/prospect";
import { recordActivity } from "./activity";
import { transaction } from "./db";
import { env } from "./env";
import { HttpError } from "./http";

export function replyDraftCallbackEnabled() {
  return Boolean(env().N8N_REPLY_DRAFT_TOKEN);
}

export function requireReplyDraftCallback(request: Request) {
  const token = env().N8N_REPLY_DRAFT_TOKEN;
  if (!token)
    throw new HttpError(503, "Reply draft callbacks are not configured.");
  const expected = Buffer.from(`Bearer ${token}`);
  const actual = Buffer.from(request.headers.get("authorization") ?? "");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
    throw new HttpError(401, "Reply draft authentication required.");
}

export async function saveEnquiryReplyDraft(input: EnquiryReplyDraft) {
  return transaction(async (client) => {
    // Serialize callbacks with owner edits, sending, closure and deletion.
    // Match their parent-enquiry-then-job lock order.
    const enquiry = (
      await client.query(
        "SELECT status FROM enquiries WHERE id=$1 FOR UPDATE",
        [input.enquiryId],
      )
    ).rows[0];
    if (!enquiry) throw new HttpError(404, "Enquiry no longer available.");
    if (enquiry.status === "closed")
      throw new HttpError(409, "This enquiry is closed.");

    const job = (
      await client.query(
        "SELECT * FROM prospect_jobs WHERE enquiry_id=$1 FOR UPDATE",
        [input.enquiryId],
      )
    ).rows[0];
    // Compare against the immutable original, never the owner's edited reply.
    // Lost responses can be retried even after review or sending, with no writes.
    if (
      job?.status === "completed" &&
      job.result?.method === "webhook-reply-v1" &&
      job.result.replyDraft === input.message
    )
      return { accepted: true, enquiryId: input.enquiryId, duplicate: true };

    if (job?.status === "cancelled")
      throw new HttpError(409, "Preparation for this enquiry was cancelled.");
    if (
      job &&
      (job.status === "completed" ||
        job.result !== null ||
        job.reply_text !== null ||
        job.reply_ready ||
        job.reply_version > 0)
    )
      throw new HttpError(
        409,
        "A reply draft already exists. Review it in admin; callbacks cannot replace it.",
      );
    const delivery = await client.query(
      "SELECT id FROM reply_deliveries WHERE enquiry_id=$1",
      [input.enquiryId],
    );
    if (delivery.rowCount)
      throw new HttpError(409, "A first reply has already been prepared for sending.");

    const result: WebhookReplyResult = {
      method: "webhook-reply-v1",
      replyDraft: input.message,
      replySource: "ai",
    };
    if (job) {
      // Supersede unfinished legacy preparation. Its late completion must fail
      // the claim-token check rather than overwrite this draft.
      await client.query(
        `UPDATE prospect_jobs SET status='completed',result=$2,
          claim_token=NULL,lease_until=NULL,completed_at=now(),updated_at=now()
         WHERE id=$1`,
        [job.id, JSON.stringify(result)],
      );
    } else {
      await client.query(
        `INSERT INTO prospect_jobs(id,enquiry_id,status,result,completed_at)
         VALUES($1,$2,'completed',$3,now())`,
        [randomUUID(), input.enquiryId, JSON.stringify(result)],
      );
    }
    // Initial review defaults remain text=null, ready=false, version=0. Only
    // owner actions can edit/approve/send, change sales status or set follow-up.
    await recordActivity(client, input.enquiryId, "prospect_prepared", {
      source: "webhook",
    });
    return { accepted: true, enquiryId: input.enquiryId, duplicate: false };
  });
}
