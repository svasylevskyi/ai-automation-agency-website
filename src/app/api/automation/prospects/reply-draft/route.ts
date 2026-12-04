import { enquiryReplyDraftSchema } from "@/lib/prospect";
import {
  requireReplyDraftCallback,
  saveEnquiryReplyDraft,
} from "@/server/enquiry-reply-drafts";
import { apiError, json, readJson } from "@/server/http";

export async function POST(request: Request) {
  try {
    requireReplyDraftCallback(request);
    const input = enquiryReplyDraftSchema.parse(await readJson(request, 30000));
    return json(await saveEnquiryReplyDraft(input));
  } catch (error) {
    return apiError(error);
  }
}
