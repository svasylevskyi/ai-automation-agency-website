import { z } from "zod";
import { replyPreviewSchema } from "./reply-delivery";
import {
  enquiryReplyDraftSchema,
  replyDraftUpdateSchema,
  type ReplyReview,
} from "./prospect";

export const followUpDraftSchema = z.strictObject({
  enquiryId: z.uuid(),
  followUpNumber: z.number().int().min(1).max(3),
  previousMessageId: z.uuid(),
  intendedSendAt: z.iso
    .datetime({ offset: true })
    .refine((value) => {
      const date = new Date(value);
      return (
        Number.isFinite(date.getTime()) &&
        date.getUTCFullYear() > 0 &&
        date.getUTCFullYear() <= 9999
      );
    }, "Use a valid timestamp with an explicit timezone.")
    .transform((value) => new Date(value).toISOString()),
  message: enquiryReplyDraftSchema.shape.message,
});
export type FollowUpDraftInput = z.infer<typeof followUpDraftSchema>;

// Scheduling belongs to n8n. A follow-up preview must not change the separate
// owner next-action reminder supported by first replies.
export const followUpPreviewSchema = replyPreviewSchema.extend({
  followUp: z.null(),
});
export type FollowUpPreviewInput = z.infer<typeof followUpPreviewSchema>;

export const followUpDraftUpdateSchema = replyDraftUpdateSchema.refine(
  (value) => value.text.isWellFormed(),
  { message: "The reply contains invalid characters.", path: ["text"] },
);

export type FollowUpDraft = {
  id: string;
  enquiryId: string;
  number: number;
  previousMessageId: string;
  intendedSendAt: string;
  originalMessage: string;
  review: ReplyReview;
  createdAt: string;
  updatedAt: string;
};
