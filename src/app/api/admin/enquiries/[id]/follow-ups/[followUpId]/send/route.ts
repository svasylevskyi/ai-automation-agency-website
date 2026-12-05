import { z } from "zod";
import { after } from "next/server";
import { replySendSchema } from "@/lib/reply-delivery";
import {
  apiError,
  json,
  readJson,
  requireApiOwner,
  sameOrigin,
} from "@/server/http";
import { sendFollowUp } from "@/server/follow-up-delivery";
import { postFirstReplyWebhook } from "@/server/first-reply-webhook";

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
    const input = replySendSchema.parse(await readJson(request, 1000));
    return json(
      await sendFollowUp(id, followUpId, input.deliveryId, (payload) => {
        after(() => postFirstReplyWebhook(payload));
      }),
    );
  } catch (error) {
    return apiError(error);
  }
}
