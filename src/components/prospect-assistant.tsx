"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { prospectStatusLabels, type ProspectJob } from "@/lib/prospect";
import { ReplyDraftEditor } from "./reply-draft-editor";
import type { ReplyDelivery } from "@/lib/reply-delivery";

export function ProspectAssistant({
  id,
  version,
  closed,
  enabled,
  callbackEnabled = false,
  job,
  delivery = null,
}: {
  id: string;
  version: number;
  closed: boolean;
  enabled: boolean;
  callbackEnabled?: boolean;
  job: ProspectJob | null;
  delivery?: ReplyDelivery | null;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState("");
  const canQueue = !job || ["failed", "cancelled"].includes(job.status);
  const replyOnly = job?.result?.method === "webhook-reply-v1";
  async function queue() {
    setPending(true);
    setFeedback("");
    try {
      const response = await fetch(`/api/admin/enquiries/${id}/prospect`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setFeedback("Queued. Refresh after n8n has processed the enquiry.");
      router.refresh();
    } catch (error) {
      setFeedback(
        error instanceof Error ? error.message : "Could not queue the brief.",
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <section
      className="admin-card prospect-card"
      aria-labelledby="prospect-title"
    >
      <h2 id="prospect-title">Prospect assistant</h2>
      <p>
        Review the original enquiry and adapt the prepared draft. Sending
        requires your explicit approval of the email preview. Follow-up
        reminders are optional.
      </p>
      {!enabled && !callbackEnabled && (
        <p className="notice">
          Automation is paused. Enable it in the server configuration after
          connecting n8n.
        </p>
      )}
      <p>
        <strong>
          {replyOnly
            ? "Reply draft received"
            : job
              ? prospectStatusLabels[job.status]
              : callbackEnabled
                ? "No reply draft received"
                : "No brief requested"}
        </strong>
        {job && !replyOnly && ` · ${job.attempts} of 5 processing attempts`}
      </p>
      {!job && callbackEnabled && !closed && (
        <p className="privacy-note">
          Drafts returned by n8n appear here for review. Refresh after the
          workflow finishes.
        </p>
      )}
      {job && (
        <p className="privacy-note">
          {replyOnly ? "Received" : "Requested"}{" "}
          {new Date(
            replyOnly ? job.completedAt ?? job.createdAt : job.createdAt,
          ).toLocaleString("en-GB", {
            timeZone: "Europe/Warsaw",
          })}{" "}
          (Warsaw).
          {!replyOnly && job.completedAt &&
            ` Prepared ${new Date(job.completedAt).toLocaleString("en-GB", { timeZone: "Europe/Warsaw" })} (Warsaw).`}
        </p>
      )}
      {job?.result && (
        <>
          {job.result.method === "rules-v1" && (
            <>
              <p className="privacy-note">
                The brief, discovery questions and suggested next action use rules
                based on the submitted enquiry.
              </p>
              <h3>Prospect brief</h3>
              <p className="enquiry-message">{job.result.brief}</p>
              <h3>Discovery questions</h3>
              <ul>
                {job.result.discoveryQuestions.map((question, index) => (
                  <li key={index}>{question}</li>
                ))}
              </ul>
              <h3>Suggested next action</h3>
              <p>{job.result.nextAction}</p>
            </>
          )}
          <ReplyDraftEditor
            key={id}
            id={id}
            original={job.result.replyDraft}
            source={job.result.replySource}
            review={job.review}
            enquiryVersion={version}
            closed={closed}
            delivery={delivery}
          />
        </>
      )}
      {closed && (
        <p className="privacy-note">
          This enquiry is closed. Reopen it before sending a reply.
        </p>
      )}
      {enabled && !closed && canQueue && (
        <button
          type="button"
          className="button secondary"
          disabled={pending}
          onClick={queue}
        >
          {pending
            ? "Queuing…"
            : job
              ? "Retry preparation"
              : "Prepare brief in n8n"}
        </button>
      )}
      {job && ["pending", "running", "failed"].includes(job.status) && (
        <p className="privacy-note">
          n8n checks on its configured schedule. Interrupted work is retried
          after a ten-minute lease, up to five attempts. If this remains
          waiting, check the published n8n workflow and credentials. You can
          continue handling the enquiry manually.
        </p>
      )}
      <p role="status">{feedback}</p>
      <button
        type="button"
        className="text-link"
        onClick={() => router.refresh()}
      >
        Refresh preparation status
      </button>
    </section>
  );
}
