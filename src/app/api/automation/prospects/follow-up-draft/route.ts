import { followUpDraftSchema } from "@/lib/follow-up-drafts";
import { requireReplyDraftCallback } from "@/server/enquiry-reply-drafts";
import { saveFollowUpDraft } from "@/server/follow-up-drafts";
import { apiError, json, readJson } from "@/server/http";

export async function POST(request: Request) {
  try {
    requireReplyDraftCallback(request);
    const input = followUpDraftSchema.parse(await readJson(request, 30000));
    return json(await saveFollowUpDraft(input));
  } catch (error) {
    return apiError(error);
  }
}
