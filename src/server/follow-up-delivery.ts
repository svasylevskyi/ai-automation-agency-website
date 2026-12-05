import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db, transaction } from "./db";
import { env } from "./env";
import { getBrand } from "./settings";
import { HttpError } from "./http";
import { recordActivity } from "./activity";
import { requireFollowUpPredecessor } from "./follow-up-drafts";
import {
  deliverMail,
  MailDeliveryError,
  type MailAcceptance,
} from "./mail-delivery";
import { replyMessage, type ReplyDelivery } from "../lib/reply-delivery";
import type { FollowUpPreviewInput } from "../lib/follow-up-drafts";
import type { FirstReplyWebhookPayload } from "./first-reply-webhook";
import {
  outboundHistoryPayload,
  type AcceptedMessageRecord,
} from "./outbound-history";

const selection = `SELECT *,
  status IN ('sending','unconfirmed') AND provider='resend' AND attempts < 5
    AND first_attempt_at > now()-interval '23 hours'
    AND (status <> 'sending' OR attempted_at < now()-interval '5 minutes') AS retry_allowed
  FROM follow_up_deliveries WHERE enquiry_id=$1 AND draft_id=$2`;

export async function getFollowUpDelivery(
  enquiryId: string,
  draftId: string,
): Promise<ReplyDelivery | null> {
  const row = (await db().query(selection, [enquiryId, draftId])).rows[0];
  if (!row) return null;
  return {
    id: row.id,
    status: row.status,
    reviewVersion: row.review_version,
    enquiryVersion: row.enquiry_version,
    from: row.payload.from,
    to: row.payload.to,
    replyTo: row.payload.replyTo,
    subject: row.payload.subject,
    text: row.payload.text,
    html: row.payload.html,
    provider: row.provider,
    providerMessageId: row.provider_message_id,
    attempts: row.attempts,
    acceptedAt: row.accepted_at?.toISOString() ?? null,
    updatedAt: row.updated_at.toISOString(),
    retryAllowed: row.retry_allowed,
    // Calendar scheduling belongs to n8n, not the first-reply reminder form.
    followUp: null,
    followUpOutcome: "none",
  };
}

export async function previewFollowUp(
  enquiryId: string,
  draftId: string,
  input: FollowUpPreviewInput,
) {
  const config = env();
  const brand = await getBrand();
  if (!z.email().safeParse(brand.contactEmail).success)
    throw new HttpError(
      409,
      "Set your working public business email in Settings before replying.",
    );
  await transaction(async (client) => {
    const parent = (
      await client.query("SELECT * FROM enquiries WHERE id=$1 FOR UPDATE", [
        enquiryId,
      ])
    ).rows[0];
    if (!parent) throw new HttpError(404, "Enquiry no longer available.");
    if (parent.status === "closed" || parent.version !== input.enquiryVersion)
      throw new HttpError(
        409,
        "This enquiry changed or is closed. Reload and review it before replying.",
      );
    const draft = (
      await client.query(
        "SELECT * FROM follow_up_drafts WHERE enquiry_id=$1 AND id=$2 FOR UPDATE",
        [enquiryId, draftId],
      )
    ).rows[0];
    if (!draft) throw new HttpError(404, "Follow-up draft no longer available.");
    if (
      !draft.reply_ready ||
      !draft.reply_text ||
      draft.reply_version !== input.reviewVersion
    )
      throw new HttpError(
        409,
        "Save and mark the current follow-up ready before previewing.",
      );
    await requireFollowUpPredecessor(
      client,
      enquiryId,
      draft.number,
      draft.previous_message_id,
    );
    if (
      /\[(your name|recipient name|customer name|company name)\]/i.test(
        draft.reply_text,
      )
    )
      throw new HttpError(
        400,
        "Replace the name placeholders in the reply before sending.",
      );
    const deliveryId = randomUUID();
    const payload = {
      ...replyMessage(brand, config.APP_URL, input.subject, draft.reply_text),
      from: config.MAIL_FROM,
      to: z.email().parse(parent.email),
      messageId: `<follow-up-${deliveryId}@${new URL(config.APP_URL).hostname}>`,
    };
    const saved = await client.query(
      `INSERT INTO follow_up_deliveries(id,enquiry_id,draft_id,review_version,enquiry_version,provider,payload)
       VALUES($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT(draft_id) DO UPDATE SET id=EXCLUDED.id,review_version=EXCLUDED.review_version,
         enquiry_version=EXCLUDED.enquiry_version,provider=EXCLUDED.provider,payload=EXCLUDED.payload,
         created_at=now(),updated_at=now()
       WHERE follow_up_deliveries.status='preview' RETURNING id`,
      [
        deliveryId,
        enquiryId,
        draftId,
        draft.reply_version,
        parent.version,
        config.MAIL_PROVIDER,
        JSON.stringify(payload),
      ],
    );
    if (!saved.rowCount)
      throw new HttpError(
        409,
        "This follow-up has already been approved. Reload to see its delivery record.",
      );
  });
  return getFollowUpDelivery(enquiryId, draftId);
}

export async function sendFollowUp(
  enquiryId: string,
  draftId: string,
  deliveryId: string,
  onAccepted?: (payload: FirstReplyWebhookPayload) => void | Promise<void>,
) {
  const config = env();
  const claim = randomUUID();
  const claimed = await transaction(async (client) => {
    const parent = (
      await client.query("SELECT * FROM enquiries WHERE id=$1 FOR UPDATE", [
        enquiryId,
      ])
    ).rows[0];
    if (!parent) throw new HttpError(404, "Enquiry no longer available.");
    const row = (
      await client.query(selection + " FOR UPDATE", [enquiryId, draftId])
    ).rows[0];
    if (!row || row.id !== deliveryId)
      throw new HttpError(
        409,
        "This preview was replaced. Preview the current follow-up again.",
      );
    if (row.status === "accepted") return false;
    // Repeated clicks observe an active claim without sending a second email.
    if (row.status === "sending" && !row.retry_allowed) return false;
    if (parent.status === "closed")
      throw new HttpError(409, "Reopen this enquiry before sending a follow-up.");
    const draft = (
      await client.query(
        "SELECT * FROM follow_up_drafts WHERE enquiry_id=$1 AND id=$2 FOR UPDATE",
        [enquiryId, draftId],
      )
    ).rows[0];
    if (!draft) throw new HttpError(404, "Follow-up draft no longer available.");
    await requireFollowUpPredecessor(
      client,
      enquiryId,
      draft.number,
      draft.previous_message_id,
    );
    if (row.provider !== config.MAIL_PROVIDER)
      throw new HttpError(
        409,
        "The mail provider changed. Restore the original provider before retrying, or preview again if not yet approved.",
      );
    if (row.status === "preview") {
      if (
        !draft.reply_ready ||
        draft.reply_version !== row.review_version ||
        parent.version !== row.enquiry_version ||
        row.created_at.getTime() < Date.now() - 15 * 60000 ||
        row.payload.from !== config.MAIL_FROM
      )
        throw new HttpError(
          409,
          "This preview expired or the enquiry, follow-up or sender changed. Preview again before sending.",
        );
      await recordActivity(client, enquiryId, "follow_up_send_approved", {
        followUpNumber: draft.number,
      });
    } else if (!row.retry_allowed) {
      throw new HttpError(
        409,
        "Safe retries are unavailable. Check the provider's delivery log before replying manually; the previous attempt may have sent.",
      );
    }
    await client.query(
      `UPDATE follow_up_deliveries SET status='sending',claim=$2,attempts=attempts+1,
       approved_at=COALESCE(approved_at,now()),first_attempt_at=COALESCE(first_attempt_at,now()),
       attempted_at=now(),updated_at=now(),failure_code=NULL WHERE id=$1`,
      [deliveryId, claim],
    );
    await client.query("UPDATE enquiries SET updated_at=now() WHERE id=$1", [
      enquiryId,
    ]);
    await recordActivity(client, enquiryId, "mail_attempted", {
      channel: "follow-up",
      followUpNumber: draft.number,
      attempt: row.attempts + 1,
    });
    return true;
  });
  if (!claimed) return getFollowUpDelivery(enquiryId, draftId);

  // Commit the approval before I/O, then hold the parent lock for the bounded
  // provider call so closure/deletion cannot slip between sending and recording.
  const notification = await transaction(async (client) => {
    const parent = (
      await client.query("SELECT * FROM enquiries WHERE id=$1 FOR UPDATE", [
        enquiryId,
      ])
    ).rows[0];
    if (!parent) return;
    const row = (
      await client.query(
        `SELECT delivery.*,draft.number FROM follow_up_deliveries delivery
         JOIN follow_up_drafts draft ON draft.id=delivery.draft_id
         WHERE delivery.enquiry_id=$1 AND delivery.draft_id=$2 AND delivery.id=$3 AND delivery.claim=$4
         FOR UPDATE OF delivery`,
        [enquiryId, draftId, deliveryId, claim],
      )
    ).rows[0];
    if (!row) return;
    let accepted: MailAcceptance | undefined;
    let failureCode: string | undefined;
    if (parent.status === "closed") failureCode = "enquiry_closed_before_send";
    else {
      try {
        accepted = await deliverMail(config, row.payload);
      } catch (error) {
        failureCode =
          error instanceof MailDeliveryError
            ? error.code
            : "follow_up_send_unconfirmed";
      }
    }
    if (accepted) {
      await recordActivity(client, enquiryId, "mail_sent", {
        channel: "follow-up",
        followUpNumber: row.number,
        attempt: row.attempts,
        provider: row.provider,
        ...(accepted.providerMessageId
          ? { providerMessageId: accepted.providerMessageId }
          : {}),
      });
    } else {
      await recordActivity(client, enquiryId, "follow_up_unconfirmed", {
        followUpNumber: row.number,
        attempt: row.attempts,
        failureCode,
      });
    }
    await client.query(
      `UPDATE follow_up_deliveries SET status=$2,claim=NULL,
       accepted_at=CASE WHEN $2='accepted' THEN now() ELSE NULL END,
       provider_message_id=$3,failure_code=$4,updated_at=now() WHERE id=$1`,
      [
        deliveryId,
        accepted ? "accepted" : "unconfirmed",
        accepted?.providerMessageId ?? null,
        failureCode ?? null,
      ],
    );
    await client.query("UPDATE enquiries SET updated_at=now() WHERE id=$1", [
      enquiryId,
    ]);
    if (accepted) {
      const firstReply = (
        await client.query<AcceptedMessageRecord>(
          "SELECT id,payload,accepted_at FROM reply_deliveries WHERE enquiry_id=$1 AND status='accepted'",
          [enquiryId],
        )
      ).rows[0];
      const followUps = (
        await client.query<AcceptedMessageRecord>(
          `SELECT delivery.id,delivery.payload,delivery.accepted_at FROM follow_up_deliveries delivery
           JOIN follow_up_drafts draft ON draft.id=delivery.draft_id
           WHERE delivery.enquiry_id=$1 AND delivery.status='accepted' ORDER BY draft.number`,
          [enquiryId],
        )
      ).rows;
      return outboundHistoryPayload(parent, firstReply, followUps);
    }
  });
  // Notify only after the accepted delivery and its history have committed.
  // An accepted repeat never reaches this hook, including after a lost response.
  if (notification && onAccepted) {
    try {
      await onAccepted(notification);
    } catch {
      console.error("Follow-up webhook scheduling failed", {
        id: enquiryId,
        deliveryId,
      });
    }
  }
  return getFollowUpDelivery(enquiryId, draftId);
}
