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
import { sendReply } from "@/server/reply-delivery";
import { postFirstReplyWebhook } from "@/server/first-reply-webhook";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    sameOrigin(request);
    await requireApiOwner(request);
    const id = z.uuid().parse((await context.params).id);
    const input = replySendSchema.parse(await readJson(request, 1000));
    return json(
      await sendReply(id, input.deliveryId, (payload) => {
        after(() => postFirstReplyWebhook(payload));
      }),
    );
  } catch (error) {
    return apiError(error);
  }
}
