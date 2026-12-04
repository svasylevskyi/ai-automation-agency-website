import type { SubmittedEnquiry } from "./enquiry-webhook";
import { env } from "./env";

export type FirstReplyWebhookPayload = Omit<SubmittedEnquiry, "createdAt"> & {
  createdAt: string;
  privacyAcknowledged: true;
  conversation: {
    firstReply: {
      id: string;
      direction: "outbound";
      from: string;
      to: string;
      replyTo: string;
      subject: string;
      message: string;
      acceptedAt: string;
    };
    // Later correspondence is not captured yet. Reminders are not messages.
    followUps: [];
  };
};

export async function postFirstReplyWebhook(payload: FirstReplyWebhookPayload) {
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
        deliveryId: payload.conversation.firstReply.id,
        status: response.status,
      });
  } catch {
    // The URL and error may contain secrets. Never log email content or retry
    // the email because this independent, best-effort notification failed.
    console.error("First reply webhook delivery failed", {
      id: payload.id,
      deliveryId: payload.conversation.firstReply.id,
    });
  }
}
