# Review and send n8n follow-up drafts

After the first reply or a follow-up is accepted by the mail provider, the website calls the configured drafting webhook with the enquiry and its sent outbound history. n8n prepares the next follow-up and posts its body and schedule to the callback below. The owner reviews and explicitly sends it from the enquiry's **Follow-up emails** section.

Each new follow-up draft also updates the enquiry's current next action, follow-up date and private notes, so the existing **Needs attention** view shows the enquiry when its action is due.

This supports the agreed three follow-ups. The first-email callback, enquiry-submission webhook and existing first-reply delivery record remain separate and unchanged.

## HTTP Request node configuration

Set the follow-up workflow's final HTTP Request node to **POST**:

```text
https://get-automated.ai/api/automation/prospects/follow-up-draft
```

Use an `application/json` body and the same dedicated callback token already configured as `N8N_REPLY_DRAFT_TOKEN` on the website. In n8n, select **Generic Credential Type → Bearer Auth** and enter **only the token** in its credential field. Do not include the `Bearer ` prefix there; n8n adds it. If using Header Auth instead, the header name is `Authorization` and the complete header value is `Bearer YOUR_TOKEN`.

No additional mail-provider credential, environment variable or n8n-to-website send permission is needed. Deploy the website change through the usual process, which applies migration `013-follow-up-drafts.sql`. Keep the existing `N8N_ENQUIRY_WEBHOOK_URL` unchanged. The follow-up drafting destination continues to use `N8N_FIRST_REPLY_WEBHOOK_URL`, despite that variable's original name.

### Request contract

```json
{
  "enquiryId": "2d34121e-af92-49dd-bfa7-4b5c98259e87",
  "followUpNumber": 1,
  "previousMessageId": "68cdadbf-ea20-4f4a-9b6c-766c2fdf1866",
  "intendedSendAt": "2026-12-07T10:45:00.000+01:00",
  "message": "Hello Alex,\n\nIs improving your enquiry process still a priority? I would be happy to discuss the step that takes the most time.\n\nStepan"
}
```

| Field | Requirement |
| --- | --- |
| `enquiryId` | UUID of the existing, open enquiry. |
| `followUpNumber` | Integer `1`, `2` or `3`. The first reply is separate and is not numbered as a follow-up. |
| `previousMessageId` | Accepted delivery ID from `conversation.firstReply.id` for follow-up 1, or the last entry in `conversation.followUps` for later stages. This is the sent email's ID, not a draft ID, Calendar event ID or provider reference. |
| `intendedSendAt` | Valid ISO date/time with `Z` or an explicit offset. Must be after the previous email's recorded `acceptedAt`. For a new stage, its Warsaw calendar date must be between 2000 and 2099, matching the admin date field. A delayed callback may arrive after its planned time. The website stores the instant in UTC and displays it in Warsaw time. |
| `message` | Nonempty string after trimming, at most 4,000 characters, valid Unicode and no null character. |

Only these five fields are accepted. Do not include a recipient, approval flag, subject, entire model response or Calendar event. The request body limit is 30,000 bytes. The website obtains the recipient from the saved enquiry; the owner reviews the subject in the preview step.

With the previously discussed **Prepare Follow-up** node and the same LLM output shape as the first-email workflow, the HTTP node's JSON body expression is:

```javascript
{{ JSON.stringify({
  enquiryId: $('Prepare Follow-up').item.json.enquiry.id,
  followUpNumber: $('Prepare Follow-up').item.json.followUpPlan.number,
  previousMessageId: $('Prepare Follow-up').item.json.followUpPlan.previousMessageId,
  intendedSendAt: $('Prepare Follow-up').item.json.followUpPlan.intendedSendAt,
  message: $json.output[0].content[0].text.reply
}) }}
```

Adjust the node name if your workflow uses a different one. `message` must resolve to the reply string. Pass the stage and predecessor metadata from the preparation step, rather than asking the LLM to infer them.

### Responses and repeat requests

Both a new draft and an identical repeat return `200`:

```json
{
  "accepted": true,
  "enquiryId": "2d34121e-af92-49dd-bfa7-4b5c98259e87",
  "followUpId": "52c06749-3bd3-42cc-b6cf-c0803c517ca3",
  "followUpNumber": 1,
  "duplicate": false
}
```

`duplicate: true` means that stage's original message, previous delivery ID and normalized schedule already match. It is a no-op, including after owner edits, approval or sending. It also preserves any later changes to the enquiry's next action, follow-up date and private notes, including an action already marked complete. The response preserves the same draft ID and does not expose the body. A newly generated alternative cannot overwrite an existing stage through this endpoint.

| Status | Meaning / response |
| --- | --- |
| `200` | Draft saved, or identical original request already saved. Refresh the enquiry in admin. |
| `400` | Invalid field, number outside 1–3, unzoned timestamp, a new stage's Warsaw date outside 2000–2099, malformed JSON or extra property. Correct the body. |
| `401` | Missing or incorrect callback credential. Check the raw token in Bearer Auth. |
| `404` | Enquiry does not exist or has been deleted. Callbacks do not recreate it. |
| `409` | Closed enquiry, conflicting existing draft, skipped stage, predecessor not accepted or incorrect, or schedule not after predecessor acceptance. Review the saved enquiry and workflow input. |
| `413` | Request exceeds the body limit. |
| `415` | Content type is not `application/json`. |
| `503` | Callback disabled or website/database temporarily unavailable. Check configuration and retry the same payload. |

The first follow-up requires a first reply accepted through the website. Follow-up 2 requires accepted follow-up 1; follow-up 3 requires accepted follow-up 2. A draft returned late for another enquiry or another point in the sequence is rejected. Closed enquiries reject callbacks, including repeats. One accepted request per enquiry and stage preserves the original generated message for review history.

## Current enquiry action and Needs attention

When a new follow-up draft is accepted, the callback saves these enquiry fields in the same transaction as the draft:

| Admin field | Saved value |
| --- | --- |
| **Next action** | `Follow up #N`, where `N` is the request's `followUpNumber`; for example, `Follow up #2`. |
| **Follow-up date** | The calendar date of `intendedSendAt` in **Europe/Warsaw**. The enquiry field stores a date only; the follow-up draft retains its full planned timestamp. |
| **Private notes** | The incoming `message`, after the callback's existing whitespace trimming. This replaces the previous notes. |

For example, `2026-12-07T23:30:00Z` sets the enquiry's date to `2026-12-08`, because that instant is 00:30 on 8 December in Warsaw. The next accepted stage replaces these three fields with that stage's values. The enquiry's sales status is preserved, and the normal enquiry version and activity history record changes.

The inbox's existing date rules now apply to these callbacks: non-closed enquiries appear in **Needs attention** when their follow-up date is today or overdue in Warsaw. Future-dated enquiries remain under **All** and the status filters, unless their status is still **New**, which independently makes them need attention. This is a day-based reminder: an action planned for later today already needs attention today. Refresh the inbox or enquiry page to see newly received data.

Invalid or conflicting callbacks leave the draft and enquiry fields unchanged. Identical callback retries do not reset later owner edits or recreate a completed action. Drafts received before this synchronization was deployed are not backfilled, and replaying those already accepted callbacks remains a no-op. No additional migration, request field, environment variable or n8n configuration change is needed for this synchronization.

Editing a draft's email text later does not continuously synchronize private notes; this mapping runs when a new stage is received. Sending an email does not clear or complete the saved action. A subsequent new draft replaces it, or the owner can use **Mark saved follow-up complete**.

## Review and send from admin

1. Open **Admin → Enquiries → the enquiry → Follow-up emails**. Select **Refresh follow-up drafts** after n8n finishes. Pending drafts are expanded, accepted emails collapsed. Each shows its stage, review/delivery status and planned time in Warsaw.
2. Read **Original n8n draft**, edit **Your follow-up**, and replace placeholders such as `[Your name]`. Use **Save draft** or **Mark ready to send**. Readiness alone does not send anything.
3. Check the subject and select **Preview email**. The initial subject uses the first reply's subject. The preview shows the actual saved recipient, sender, Reply-To, branded HTML and plain-text content with the agency footer.
4. Tick the confirmation and select **Send follow-up now**. This sends immediately, even if the planned time is later. It is not a scheduling action.
5. After provider acceptance, the email is locked and its accepted timestamp and provider reference are visible. The website notifies the drafting webhook with the updated outbound history. The next draft appears after n8n returns it; refresh the page to see it.

The same preview/version/15-minute-expiry protections and bounded provider recovery rules as [reviewed first replies](approved-replies.md) apply. Changed or unsaved content must be saved and previewed again. An accepted email cannot be sent again through repeated clicks. A failed or uncertain send does not trigger the next draft. An explicit successful provider recovery triggers it only when acceptance is first recorded.

Follow-up sends preserve the current next action, date and notes; these fields are updated when the next new draft arrives, as described above. Closing the enquiry blocks follow-up review changes, preview and sending. Deletion and retention cascade to follow-up drafts, reviews and delivery payloads. Normal encrypted backups include the new tables. Activity history records draft receipt, enquiry field changes, review, approval and delivery outcomes without copying email bodies into each activity entry.

## Outbound conversation and schedule

After each newly accepted send, the existing drafting webhook receives all original enquiry fields and:

```json
{
  "conversation": {
    "firstReply": {
      "id": "68cdadbf-ea20-4f4a-9b6c-766c2fdf1866",
      "direction": "outbound",
      "from": "website@mail.get-automated.ai",
      "to": "alex@example.test",
      "replyTo": "hello@get-automated.ai",
      "subject": "Following up on your enquiry",
      "message": "The actual first reply with owner edits and agency footer",
      "acceptedAt": "2026-12-04T09:45:00.000Z"
    },
    "followUps": [
      {
        "id": "25c40d44-77c1-4258-b882-fbe1d91e9eff",
        "direction": "outbound",
        "from": "website@mail.get-automated.ai",
        "to": "alex@example.test",
        "replyTo": "hello@get-automated.ai",
        "subject": "Following up on your enquiry",
        "message": "The actual approved follow-up with owner edits and agency footer",
        "acceptedAt": "2026-12-07T09:45:00.000Z"
      }
    ]
  }
}
```

`followUps` contains only accepted outbound follow-ups in stage order. Pending drafts, failed sends and prospect replies are not included. `firstReply` and the 14 top-level enquiry fields keep their existing contract; the top-level `message` remains the original enquiry. Full details are in [the conversation webhook contract](first-reply-webhook.md).

n8n decides the next stage from the number of accepted follow-ups:

| Accepted `followUps` | Next stage | Planned time |
| --- | --- | --- |
| `0` | Follow-up 1 | First reply's `acceptedAt` plus 3 calendar days. |
| `1` | Follow-up 2 | Follow-up 1's `acceptedAt` plus 6 calendar days. |
| `2` | Follow-up 3 | Follow-up 2's `acceptedAt` plus 2 calendar months. |
| `3` or more | Stop | Do not draft or schedule another follow-up. |

Use Europe/Warsaw when adding these intervals, and use actual acceptance rather than the previous planned time or workflow execution time. The website validates the stage, predecessor and timestamp but does not calculate the cadence. The Google Calendar branch can keep its existing configuration, using the same `followUpPlan.intendedSendAt`.

The webhook is also called after follow-up 3 so it receives complete history; the preparation step must stop when `conversation.followUps.length >= 3`. Each notification remains a best-effort POST with a five-second timeout and no automatic retry or backfill. If a webhook fails, inspect n8n execution and website logs; do not resend an already accepted email to generate another notification.

## Later workflow increments

This change provides manual owner sending and callback receipt. It does not expose an automation-token send endpoint, send at Calendar times, create abandoned-draft reminders, synchronize incoming replies or detect that a prospect replied. Those are the separately planned Calendar-triggered and inbound-reply workflows. Until they are implemented, review the business inbox before sending follow-ups and close the enquiry when this sequence should stop.

## Check after deployment

Use an enquiry and email address you control. Send its first reply and confirm n8n returns follow-up 1 to the callback. Verify the planned time and body in **Follow-up emails**, plus `Follow up #1`, the corresponding Warsaw date and the incoming message in the enquiry editor. Confirm a due action appears in **Needs attention** and a future action on a contacted enquiry remains under **All**. Edit the draft or enquiry fields, replay the original callback, and confirm those edits remain intact. Preview and explicitly send; check the branded email in the controlled inbox and the next n8n webhook's `followUps` array. The next callback should identify follow-up 2 and the just-accepted follow-up's delivery ID as its predecessor, then replace the current action, date and notes with stage 2's values.

Run the same sequence through follow-up 3 with synthetic data if required; the next workflow invocation must stop without a fourth draft or Calendar event. Keep failure, stale-preview and concurrent-click experiments in automated tests or local Mailpit rather than retrying real prospect messages.
