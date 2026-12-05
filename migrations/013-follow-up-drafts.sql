-- Follow-ups have their own original draft, owner review and immutable delivery.
-- Keeping them separate preserves the existing first-reply contract and record.
CREATE TABLE follow_up_drafts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 enquiry_id uuid NOT NULL REFERENCES enquiries(id) ON DELETE CASCADE,
 number smallint NOT NULL CHECK(number BETWEEN 1 AND 3),
 previous_message_id uuid NOT NULL,
 intended_send_at timestamptz NOT NULL,
 original_message text NOT NULL CHECK(length(original_message) BETWEEN 1 AND 4000),
 reply_text text CHECK(length(reply_text) BETWEEN 1 AND 4000),
 reply_ready boolean NOT NULL DEFAULT false,
 reply_version integer NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(enquiry_id, number),
 CONSTRAINT follow_up_reply_review_check CHECK (
   (reply_version = 0 AND reply_text IS NULL AND NOT reply_ready) OR
   (reply_version > 0 AND reply_text IS NOT NULL)
 )
);

CREATE TABLE follow_up_deliveries (
 id uuid PRIMARY KEY,
 enquiry_id uuid NOT NULL REFERENCES enquiries(id) ON DELETE CASCADE,
 draft_id uuid NOT NULL UNIQUE REFERENCES follow_up_drafts(id) ON DELETE CASCADE,
 review_version integer NOT NULL CHECK(review_version > 0),
 enquiry_version integer NOT NULL CHECK(enquiry_version > 0),
 provider text NOT NULL CHECK(provider IN ('smtp','resend')),
 status text NOT NULL DEFAULT 'preview' CHECK(status IN ('preview','sending','accepted','unconfirmed')),
 payload jsonb NOT NULL,
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 claim uuid,
 approved_at timestamptz,
 first_attempt_at timestamptz,
 attempted_at timestamptz,
 accepted_at timestamptz,
 provider_message_id text,
 failure_code text,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX follow_up_deliveries_enquiry_idx ON follow_up_deliveries(enquiry_id);

ALTER TABLE enquiry_activity DROP CONSTRAINT enquiry_activity_kind_check;
ALTER TABLE enquiry_activity ADD CONSTRAINT enquiry_activity_kind_check CHECK (kind IN (
 'history_started','received','status_changed','notes_updated',
 'follow_up_scheduled','follow_up_changed','follow_up_cleared','follow_up_completed',
 'mail_attempted','mail_sent','mail_failed','prospect_queued','prospect_prepared',
 'reply_draft_saved','reply_draft_ready','reply_send_approved','reply_unconfirmed',
 'reply_follow_up_skipped','follow_up_draft_received','follow_up_draft_saved',
 'follow_up_draft_ready','follow_up_send_approved','follow_up_unconfirmed'
));
