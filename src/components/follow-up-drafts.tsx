"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { FollowUpDraft } from "@/lib/follow-up-drafts";
import type { ReplyDelivery } from "@/lib/reply-delivery";
import { replyDraftLimit } from "@/lib/prospect";
import { ReplySender } from "./reply-sender";

type DraftWithDelivery = FollowUpDraft & { delivery: ReplyDelivery | null };

const warsawTime = (value: string) =>
  new Date(value).toLocaleString("en-GB", { timeZone: "Europe/Warsaw" });

function FollowUpEditor({
  draft,
  enquiryVersion,
  closed,
  initialSubject,
}: {
  draft: DraftWithDelivery;
  enquiryVersion: number;
  closed: boolean;
  initialSubject: string;
}) {
  const router = useRouter();
  const [confirmed, setConfirmed] = useState(draft.review);
  const [edit, setEdit] = useState<{ text: string; version: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [sendLocked, setSendLocked] = useState(false);
  const [feedback, setFeedback] = useState("");
  const saved =
    draft.review.version > confirmed.version ? draft.review : confirmed;
  const savedText = saved.text ?? draft.originalMessage;
  const text = edit?.text ?? savedText;
  const locked =
    sendLocked || !!(draft.delivery && draft.delivery.status !== "preview");
  const status =
    draft.delivery?.status === "accepted"
      ? "Accepted by email provider"
      : draft.delivery?.status === "unconfirmed"
        ? "Acceptance not confirmed"
        : locked
          ? "Approved — check delivery status"
          : edit
            ? "Unsaved changes"
            : saved.ready
              ? "Ready to send"
              : "Needs review";
  const valid = text.trim().length > 0;
  const controlId = `follow-up-${draft.id}-text`;

  async function save(ready: boolean) {
    setSaving(true);
    setFeedback("");
    try {
      const response = await fetch(
        `/api/admin/enquiries/${draft.enquiryId}/follow-ups/${draft.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text,
            ready,
            version: edit?.version ?? saved.version,
          }),
        },
      );
      const data = await response.json();
      if (!response.ok)
        throw new Error(
          data.fields?.text?.[0] ?? data.error ?? "Could not save the follow-up.",
        );
      setConfirmed(data);
      setEdit(null);
      setFeedback(
        ready
          ? "Follow-up saved and marked ready to send."
          : "Follow-up saved as a draft.",
      );
      router.refresh();
    } catch (error) {
      setFeedback(
        error instanceof Error
          ? error.message
          : "Could not save the follow-up. Your edits are still here.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <details
      className="follow-up-draft"
      open={draft.delivery?.status !== "accepted"}
    >
      <summary>
        <h3>Follow-up {draft.number}</h3>
        <span className="follow-up-draft-status">{status}</span>
        <span className="follow-up-draft-time">
          Planned for {warsawTime(draft.intendedSendAt)} (Warsaw)
        </span>
      </summary>
      <div className="follow-up-draft-content">
        <p className="privacy-note">
          Received {warsawTime(draft.createdAt)} (Warsaw). Sending from this page
          sends immediately, including before the planned time.
        </p>
        <details>
          <summary>Original n8n draft</summary>
          <p className="enquiry-message">{draft.originalMessage}</p>
        </details>
        <div className="field">
          <label htmlFor={controlId}>Your follow-up {draft.number}</label>
          <textarea
            id={controlId}
            rows={10}
            maxLength={replyDraftLimit}
            value={text}
            readOnly={saving || locked || closed}
            onChange={(event) => {
              const value = event.target.value;
              setEdit(
                value === savedText
                  ? null
                  : { text: value, version: edit?.version ?? saved.version },
              );
              setFeedback("");
            }}
          />
        </div>
        <div className="reply-draft-actions">
          <button
            type="button"
            className="button secondary"
            disabled={
              closed || locked || saving || !valid || (!edit && !saved.ready)
            }
            onClick={() => save(false)}
          >
            {saved.ready && !edit ? "Return to draft" : "Save draft"}
          </button>
          <button
            type="button"
            className="button"
            disabled={
              closed || locked || saving || !valid || (!edit && saved.ready)
            }
            onClick={() => save(true)}
          >
            Mark ready to send
          </button>
        </div>
        <p role="status">{feedback}</p>
        <ReplySender
          id={draft.enquiryId}
          followUp={{ id: draft.id, number: draft.number }}
          initialSubject={draft.delivery?.subject ?? initialSubject}
          reviewVersion={saved.version}
          enquiryVersion={enquiryVersion}
          ready={saved.ready && !edit && !saving}
          closed={closed}
          delivery={draft.delivery}
          onLock={setSendLocked}
        />
      </div>
    </details>
  );
}

export function FollowUpDrafts({
  drafts,
  enquiryVersion,
  closed,
  firstReplyAccepted,
  initialSubject = "Following up on your enquiry",
}: {
  drafts: DraftWithDelivery[];
  enquiryVersion: number;
  closed: boolean;
  firstReplyAccepted: boolean;
  initialSubject?: string;
}) {
  const router = useRouter();
  const acceptedCount = drafts.filter(
    (draft) => draft.delivery?.status === "accepted",
  ).length;
  const awaitingDraft =
    firstReplyAccepted && acceptedCount === drafts.length && acceptedCount < 3;
  return (
    <section className="admin-card follow-up-drafts" aria-labelledby="follow-ups-title">
      <h2 id="follow-ups-title">Follow-up emails</h2>
      <p>
        Review each prepared follow-up, mark it ready and approve its email
        preview before sending. Planned times are shown in Warsaw time.
      </p>
      {closed && (
        <p className="notice">
          This enquiry is closed. Reopen it before reviewing or sending a follow-up.
        </p>
      )}
      {!firstReplyAccepted && !drafts.length && (
        <p className="privacy-note">
          Send the first reply from Prospect assistant to start follow-up preparation.
        </p>
      )}
      {awaitingDraft && !closed && (
        <p className="privacy-note">
          Waiting for follow-up {acceptedCount + 1} from n8n. Refresh after the workflow finishes.
        </p>
      )}
      {drafts.map((draft) => (
        <FollowUpEditor
          key={draft.id}
          draft={draft}
          enquiryVersion={enquiryVersion}
          closed={closed}
          initialSubject={initialSubject}
        />
      ))}
      {acceptedCount === 3 && (
        <p className="notice">All three follow-ups have been accepted by the email provider.</p>
      )}
      <button type="button" className="text-link" onClick={() => router.refresh()}>
        Refresh follow-up drafts
      </button>
    </section>
  );
}
