import { z } from "zod";
import { followUpDraftUpdateSchema } from "@/lib/follow-up-drafts";
import { updateFollowUpDraft } from "@/server/follow-up-drafts";
import {
  apiError,
  json,
  readJson,
  requireApiOwner,
  sameOrigin,
} from "@/server/http";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; followUpId: string }> },
) {
  try {
    sameOrigin(request);
    await requireApiOwner(request);
    const params = await context.params;
    const id = z.uuid().parse(params.id);
    const draftId = z.uuid().parse(params.followUpId);
    const input = followUpDraftUpdateSchema.parse(await readJson(request, 25000));
    return json(await updateFollowUpDraft(id, draftId, input));
  } catch (error) {
    return apiError(error);
  }
}
