import type { PoolClient } from "pg";
import type { z } from "zod";
import type {
  FollowUpDraft,
  FollowUpDraftInput,
  followUpDraftUpdateSchema,
} from "../lib/follow-up-drafts";
import type { ReplyReview } from "../lib/prospect";
import { followUpDate, warsawToday } from "../lib/follow-up";
import { recordActivity } from "./activity";
import { db, transaction } from "./db";
import { saveLockedEnquiry } from "./enquiries";
import { HttpError } from "./http";

/** Call while holding the parent enquiry lock, before saving or sending a stage. */
export async function requireFollowUpPredecessor(
  client: PoolClient,
  enquiryId: string,
  number: number,
  previousMessageId: string,
): Promise<Date> {
  const first = (
    await client.query(
      "SELECT id,accepted_at FROM reply_deliveries WHERE enquiry_id=$1 AND status='accepted'",
      [enquiryId],
    )
  ).rows[0];
  if (!first?.accepted_at)
    throw new HttpError(
      409,
      "The first reply must be accepted before preparing a follow-up.",
    );

  const sent = (
    await client.query(
      `SELECT delivery.id,delivery.accepted_at,draft.number
       FROM follow_up_deliveries delivery
       JOIN follow_up_drafts draft ON draft.id=delivery.draft_id
       WHERE delivery.enquiry_id=$1 AND draft.enquiry_id=$1 AND delivery.status='accepted'
       ORDER BY draft.number`,
      [enquiryId],
    )
  ).rows;
  if (
    number < 1 ||
    number > 3 ||
    sent.length !== number - 1 ||
    sent.some((row, index) => row.number !== index + 1 || !row.accepted_at)
  )
    throw new HttpError(
      409,
      "This follow-up does not match the next stage of the enquiry.",
    );
  const previous = sent.at(-1) ?? first;
  if (previous.id !== previousMessageId)
    throw new HttpError(
      409,
      "The previous message does not match the last accepted email for this enquiry.",
    );
  return previous.accepted_at;
}

export async function listFollowUpDrafts(
  enquiryId: string,
): Promise<FollowUpDraft[]> {
  const { rows } = await db().query(
    "SELECT * FROM follow_up_drafts WHERE enquiry_id=$1 ORDER BY number",
    [enquiryId],
  );
  return rows.map((row) => ({
    id: row.id,
    enquiryId: row.enquiry_id,
    number: row.number,
    previousMessageId: row.previous_message_id,
    intendedSendAt: row.intended_send_at.toISOString(),
    originalMessage: row.original_message,
    review: {
      text: row.reply_text,
      ready: row.reply_ready,
      version: row.reply_version,
    },
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  }));
}

export async function saveFollowUpDraft(input: FollowUpDraftInput) {
  return transaction(async (client) => {
    // All callback, owner and delivery operations take the parent lock first.
    const parent = (
      await client.query(
        `SELECT id,status,version,notes,next_action,follow_up_on::text AS due_date
         FROM enquiries WHERE id=$1 FOR UPDATE`,
        [input.enquiryId],
      )
    ).rows[0];
    if (!parent) throw new HttpError(404, "Enquiry no longer available.");
    if (parent.status === "closed")
      throw new HttpError(409, "This enquiry is closed.");

    const existing = (
      await client.query(
        "SELECT * FROM follow_up_drafts WHERE enquiry_id=$1 AND number=$2 FOR UPDATE",
        [input.enquiryId, input.followUpNumber],
      )
    ).rows[0];
    const acknowledgement = (id: string, duplicate: boolean) => ({
      accepted: true,
      enquiryId: input.enquiryId,
      followUpId: id,
      followUpNumber: input.followUpNumber,
      duplicate,
    });
    if (existing) {
      // The immutable original identifies a lost-response retry. A late retry
      // must not change the owner's edits, approval or any accepted delivery.
      if (
        existing.previous_message_id === input.previousMessageId &&
        existing.intended_send_at.toISOString() === input.intendedSendAt &&
        existing.original_message === input.message
      )
        return acknowledgement(existing.id, true);
      throw new HttpError(
        409,
        "A draft already exists for this follow-up. Review it in admin; callbacks cannot replace it.",
      );
    }

    const acceptedAt = await requireFollowUpPredecessor(
      client,
      input.enquiryId,
      input.followUpNumber,
      input.previousMessageId,
    );
    if (new Date(input.intendedSendAt).getTime() <= acceptedAt.getTime())
      throw new HttpError(
        409,
        "The follow-up time must be after the previous email was accepted.",
      );

    // The enquiry reminder is date-only in Warsaw; retain the exact timestamp
    // separately on the draft. Validate against the same range as admin edits.
    const dueDate = warsawToday(new Date(input.intendedSendAt));
    if (!followUpDate.safeParse(dueDate).success)
      throw new HttpError(
        400,
        "The intendedSendAt date in Warsaw must be between 2000 and 2099.",
      );

    const { rows } = await client.query(
      `INSERT INTO follow_up_drafts(enquiry_id,number,previous_message_id,intended_send_at,original_message)
       VALUES($1,$2,$3,$4,$5) RETURNING id`,
      [
        input.enquiryId,
        input.followUpNumber,
        input.previousMessageId,
        input.intendedSendAt,
        input.message,
      ],
    );
    // A new stage replaces the enquiry's current action and notes atomically.
    // Identical callbacks return above so later owner edits remain untouched.
    await saveLockedEnquiry(client, parent, {
      status: parent.status,
      notes: input.message,
      nextAction: `Follow up #${input.followUpNumber}`,
      followUpDate: dueDate,
    });
    await recordActivity(client, input.enquiryId, "follow_up_draft_received", {
      followUpNumber: input.followUpNumber,
    });
    return acknowledgement(rows[0].id, false);
  });
}

export async function updateFollowUpDraft(
  enquiryId: string,
  draftId: string,
  input: z.infer<typeof followUpDraftUpdateSchema>,
): Promise<ReplyReview> {
  return transaction(async (client) => {
    const parent = (
      await client.query(
        "SELECT status FROM enquiries WHERE id=$1 FOR UPDATE",
        [enquiryId],
      )
    ).rows[0];
    if (!parent) throw new HttpError(404, "Enquiry no longer available.");
    if (parent.status === "closed")
      throw new HttpError(409, "This enquiry is closed.");
    const draft = (
      await client.query(
        "SELECT * FROM follow_up_drafts WHERE enquiry_id=$1 AND id=$2 FOR UPDATE",
        [enquiryId, draftId],
      )
    ).rows[0];
    if (!draft) throw new HttpError(404, "Follow-up draft no longer available.");
    const approved = await client.query(
      "SELECT id FROM follow_up_deliveries WHERE enquiry_id=$1 AND draft_id=$2 AND status <> 'preview'",
      [enquiryId, draftId],
    );
    if (approved.rowCount)
      throw new HttpError(
        409,
        "This follow-up has already been approved. Its delivery record cannot be edited.",
      );

    if (
      (draft.reply_text ?? draft.original_message) === input.text &&
      draft.reply_ready === input.ready
    )
      return {
        text: draft.reply_text,
        ready: draft.reply_ready,
        version: draft.reply_version,
      };
    if (draft.reply_version !== input.version)
      throw new HttpError(
        409,
        "The saved follow-up changed. Copy your edits, then reload to review the latest version.",
      );
    const { rows } = await client.query(
      `UPDATE follow_up_drafts SET reply_text=$3,reply_ready=$4,
        reply_version=reply_version+1,updated_at=now()
       WHERE enquiry_id=$1 AND id=$2
       RETURNING reply_text AS text,reply_ready AS ready,reply_version AS version`,
      [enquiryId, draftId, input.text, input.ready],
    );
    await client.query("UPDATE enquiries SET updated_at=now() WHERE id=$1", [
      enquiryId,
    ]);
    await recordActivity(
      client,
      enquiryId,
      input.ready ? "follow_up_draft_ready" : "follow_up_draft_saved",
      { followUpNumber: draft.number },
    );
    return rows[0];
  });
}
