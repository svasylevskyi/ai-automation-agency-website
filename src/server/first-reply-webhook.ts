import type { SubmittedEnquiry } from "./enquiry-webhook";
import { env } from "./env";

export type SentProspectMessage = {
  id: string;
  direction: "outbound";
  from: string;
  to: string;
  replyTo: string;
  subject: string;
  message: string;
  acceptedAt: string;
};

export type FirstReplyWebhookPayload = Omit<SubmittedEnquiry, "createdAt"> & {
  createdAt: string;
  privacyAcknowledged: true;
  conversation: {
    firstReply: SentProspectMessage;
    // Accepted outbound emails only, in follow-up stage order.
    followUps: SentProspectMessage[];
  };
};

export async function postFirstReplyWebhook(payload: FirstReplyWebhookPayload) {
  const deliveryId = (
    payload.conversation.followUps.at(-1) ?? payload.conversation.firstReply
  ).id;
  try {
    const url = env().N8N_FIRST_REPLY_WEBHOOK_URL;
    if (!url) return;
    if (!["https:", "http:"].includes(new URL(url).protocol))
      throw new Error("Expected an HTTP(S) webhook");
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    await response.body?.cancel();
    if (!response.ok)
      console.error("First reply webhook rejected", {
        id: payload.id,
        deliveryId,
        status: response.status,
      });
  } catch {
    // The URL and error may contain secrets. Never log email content or retry
    // the email because this independent, best-effort notification failed.
    console.error("First reply webhook delivery failed", {
      id: payload.id,
      deliveryId,
    });
  }
}
