# Outbound conversation webhook

After the owner sends the first reply or a [follow-up](follow-up-drafts.md) from admin, the website can notify the n8n drafting workflow with the enquiry and all accepted outbound emails. This outbound webhook has its own URL. The [existing enquiry-submission webhook](enquiry-webhook.md), its payload and `N8N_ENQUIRY_WEBHOOK_URL` remain unchanged.

The new event is scheduled after the mail provider confirms acceptance and the website commits that result to PostgreSQL. It runs after the admin HTTP response, without waiting for n8n before showing the email result. A preview, “Mark ready” action, rejected send or unconfirmed provider attempt produces no event. A successful recovery of an unconfirmed email attempt can produce the event when acceptance is first saved.

## Configure the separate destination

1. Create the new n8n Webhook trigger for **POST** and make its production URL available. Configure the receiving workflow to acknowledge promptly with a successful `2xx` response.
2. Merge and deploy the website change using the existing deployment process. Follow-up support applies migration `013-follow-up-drafts.sql`; no new service or mail-provider configuration is needed.
3. In `/etc/agency/site.env`, add the new production URL:

   ```dotenv
   N8N_FIRST_REPLY_WEBHOOK_URL=https://n8n.example.com/webhook/YOUR_FIRST_REPLY_WEBHOOK_PATH
   ```

   Use the URL of the follow-up drafting workflow. The same setting now receives first-reply and subsequent follow-up acceptances; keep it if already configured. Keep `N8N_ENQUIRY_WEBHOOK_URL` as it is. A blank or missing `N8N_FIRST_REPLY_WEBHOOK_URL` disables only this notification.

4. Restart the website in the server terminal:

   ```bash
   sudo systemctl restart agency-web.service
   ```

For local development, set the new URL in `.env.local` and restart the website. Use an HTTP(S) URL reachable from the website server, with HTTPS for a remote receiver. Keep the configured URL server-side and out of Git because it can contain a webhook secret.

This outbound notification uses the configured URL and `Content-Type: application/json`. It does not send an Authorization header. `N8N_REPLY_DRAFT_TOKEN` belongs to the separate inbound draft callback and is not reused here. Enabling this URL does not replay previously accepted replies or enable the older polling workflow.

## Exact JSON contract

The body retains all 14 fields of the submission webhook and appends one `conversation` object. The example shows the event after the first reply, before any follow-ups have been sent, using synthetic enquiry details and illustrative sender addresses:

```json
{
  "id": "2d34121e-af92-49dd-bfa7-4b5c98259e87",
  "createdAt": "2026-12-04T09:30:00.000Z",
  "name": "Alex Morgan",
  "email": "alex@example.test",
  "company": "Example Studio",
  "enquiryRoute": "enquiry-process review",
  "businessWebsite": "https://example.test",
  "currentTools": "Gmail and Google Sheets",
  "area": "operations",
  "teamSize": "small",
  "message": "We handle enquiries in Gmail and track follow-ups in Google Sheets.",
  "assessment": null,
  "privacyNoticeVersion": "enquiry-v4",
  "privacyAcknowledged": true,
  "conversation": {
    "firstReply": {
      "id": "68cdadbf-ea20-4f4a-9b6c-766c2fdf1866",
      "direction": "outbound",
      "from": "website@mail.get-automated.ai",
      "to": "alex@example.test",
      "replyTo": "hello@get-automated.ai",
      "subject": "Following up on your enquiry",
      "message": "Hello Alex,\n\nThank you for your enquiry. Which part of handling enquiries takes the most time today?\n\nBest regards,\nStepan\n\nGet Automated\nhttps://get-automated.ai",
      "acceptedAt": "2026-12-04T09:45:00.000Z"
    },
    "followUps": []
  }
}
```

An enquiry with a guided assessment includes its full saved `assessment` object and recommendation, as in the submission webhook. Existing empty strings and nullable fields retain their original meaning. The top-level `message` remains the prospect's enquiry; the nested `firstReply.message` is the response sent by the agency.

| New field | Meaning |
| --- | --- |
| `conversation.firstReply.id` | Stable UUID of the website's accepted email delivery record. Use it to recognise repeated notifications or manual workflow replays. |
| `direction` | Always `outbound`: Get Automated to the prospect. |
| `from`, `to`, `replyTo`, `subject` | The actual envelope and subject preserved in the approved email snapshot. |
| `message` | The exact sent plain-text content, including owner edits and the agency-name/website footer. It is not the original AI draft or a fresh rendering. |
| `acceptedAt` | UTC ISO timestamp saved when the website recorded provider acceptance. It is not confirmation of inbox delivery or reading. |
| `conversation.followUps` | `[]` after the first reply. After each accepted follow-up, contains all accepted follow-ups in stage order, using the same fields as `firstReply`. Each `id` is that follow-up's accepted delivery UUID. |

Scheduled reminders, unsent drafts and unconfirmed attempts are not included in `followUps`. This event contains no incoming-mail history; the top-level enquiry remains the prospect's original input. HTML, admin notes, delivery credentials and provider-specific metadata are not added to the payload. See [follow-up drafts](follow-up-drafts.md) for a populated history example and the callback contract.

In n8n's Webhook output, use:

```text
$json.body.id
$json.body.message
$json.body.conversation.firstReply.id
$json.body.conversation.firstReply.message
$json.body.conversation.firstReply.acceptedAt
$json.body.conversation.followUps
```

For subsequent stages, use the last `followUps` entry as the previous sent message and its `acceptedAt` as the scheduling base. Notifications also run after the third follow-up; stop the drafting/Calendar branch when `followUps.length >= 3`. Use the latest sent delivery's `id` to recognise a repeated notification, rather than always using the unchanged first reply ID.

## Delivery behavior

The website makes one best-effort JSON POST for a newly recorded first-reply or follow-up acceptance. The request has a five-second timeout, follows no redirects and ignores a successful response body. There are no automatic webhook retries or backfills. Repeated or concurrent Send requests for an already accepted email do not notify n8n again.

A rejected response, invalid destination or network failure is logged with identifiers and, when available, the HTTP status. Logs do not include the URL, payload, prospect's text or credentials. A webhook failure does not roll back the accepted email, mark it failed or trigger another email send.

An interruption after the database commit, a server restart or a failed request can prevent notification. This is not a durable delivery queue or an exactly-once delivery guarantee. Inspect the n8n execution and website logs when a notification is missing; do not resend an accepted prospect email to recover a webhook notification.

## Verify after deployment

Use a fresh, clearly labelled synthetic enquiry and an email address you control, because submission sends the normal acknowledgement and the explicit Send action sends the reviewed reply.

1. Submit the enquiry and confirm the original n8n submission webhook receives its existing payload without `conversation`.
2. Review and edit the generated draft in admin. Save, mark ready and preview it. Confirm the new workflow has not run yet.
3. Explicitly send the reply. Confirm provider acceptance in admin and one POST to the new n8n webhook. Check that the enquiry ID matches the original event, `firstReply.message` contains your final edits and footer, and `followUps` is an empty array.
4. Check the email in the controlled inbox. Refresh the enquiry and confirm its accepted delivery remains visible without another webhook execution.
5. Receive and send a follow-up through **Follow-up emails**. Confirm the next event preserves `firstReply` and includes that actual sent email in `followUps`, including owner edits, footer and acceptance timestamp. A repeated request for its already accepted delivery must not add another event.

Use mocked transports or local Mailpit for failure and duplicate-request tests. The automated checks exercise the new payload and notification timing while retaining the existing submission-webhook checks.
