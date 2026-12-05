import { z } from "zod";
import { followUpPreviewSchema } from "@/lib/follow-up-drafts";
import {
  apiError,
  json,
  readJson,
  requireApiOwner,
  sameOrigin,
} from "@/server/http";
import { previewFollowUp } from "@/server/follow-up-delivery";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; followUpId: string }> },
) {
  try {
    sameOrigin(request);
    await requireApiOwner(request);
    const params = await context.params;
    const id = z.uuid().parse(params.id);
    const followUpId = z.uuid().parse(params.followUpId);
    const input = followUpPreviewSchema.parse(await readJson(request, 5000));
    return json(await previewFollowUp(id, followUpId, input));
  } catch (error) {
    return apiError(error);
  }
}
