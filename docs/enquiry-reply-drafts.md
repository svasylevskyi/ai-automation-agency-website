# Receive an n8n first-email draft for owner review

The **Prepare 1st email to prospect** workflow receives the existing enquiry webhook, generates an email body and posts it back to the website. The callback below accepts the two fields already produced by its **Send Draft to API** node. The supplied workflow export, its prompt, connections and JSON body expression are unchanged.

## HTTP Request node URL

```text
https://get-automated.ai/api/automation/prospects/reply-draft
```

Use **POST**, with an **application/json** body. This route becomes available after merging and deploying the website change; opening the URL in a browser does not submit a draft. For local testing, use the same path under your local website origin.

## One-time setup

1. Merge the PR and run the existing **Deploy website to Hetzner** workflow from `main`. No database migration or new service is needed for this increment.
2. Generate a separate random 32-byte token using your password manager or a cryptographically secure generator. A 64-character hexadecimal token is suitable. In the server's `/etc/agency/site.env`, set `N8N_REPLY_DRAFT_TOKEN` to that value. Keep the token out of Git, the URL and the request body. Leave the existing `N8N_ENQUIRY_WEBHOOK_URL` unchanged.
3. Restart the website in your verified server terminal:

   ```bash
   sudo systemctl restart agency-web.service
   ```

4. When filling in the URL in **Send Draft to API**, select **Authentication → Generic Credential Type → Bearer Auth**. Enter **only the token** in the credential field, without the `Bearer ` prefix; n8n adds that prefix. The token must match the server's `N8N_REPLY_DRAFT_TOKEN`. If using Header Auth instead, set **Name** to `Authorization` and **Value** to `Bearer YOUR_TOKEN`, with exactly one space after `Bearer`.

The supplied export has no authentication configured. **Entering only the URL is insufficient**: the API requires this credential and otherwise returns `401`. Credential selection is an operator setup step; the exported workflow file and its body expression are not modified by the website change. This token authorizes draft submission only; it is separate from the owner password and the older polling-worker token.

The callback is independent of `PROSPECT_AUTOMATION_ENABLED`. For the new webhook-only workflow, keep the old polling workflow inactive and set `PROSPECT_AUTOMATION_ENABLED=false` if you are retiring its queue processing. Do not enable polling just to receive this callback. This is a manual configuration choice; deploying the endpoint does not change existing schedules or feature flags. A blank `N8N_REPLY_DRAFT_TOKEN` disables the callback (`503`); set it to a new value and update the n8n credential to rotate it.

## Request contract

```http
POST /api/automation/prospects/reply-draft
Authorization: Bearer YOUR_TOKEN
Content-Type: application/json
```

```json
{
  "enquiryId": "2d34121e-af92-49dd-bfa7-4b5c98259e87",
  "message": "Hello Alex,\n\nThanks for explaining your enquiry process. Which step takes the most time today?\n\n[Your name]"
}
```

| Field | Requirement | Existing workflow expression |
| --- | --- | --- |
| `enquiryId` | UUID of an existing, open enquiry | `$('Enquiry Webhook').item.json.body.id` |
| `message` | Email body as a string, nonempty after trimming, at most 4,000 characters, with valid Unicode and no null character | `$json.output[0].content[0].text.reply` |

Only these two properties are accepted. Do not send the whole model response, `jobId`, a claim token, an email address, a subject or an approval flag. The request body is limited to 30,000 bytes. The message is stored as text and displayed safely in the existing editor.

The expression must evaluate to a string for `message`. If n8n omits it or returns an object, the API reports a validation error rather than saving an empty draft. The endpoint does not try to reinterpret a failed or incomplete model response.

## Responses and duplicate handling

A newly stored draft returns `200`:

```json
{
  "accepted": true,
  "enquiryId": "2d34121e-af92-49dd-bfa7-4b5c98259e87",
  "duplicate": false
}
```

Repeating the same original message for the same enquiry returns the same shape with `duplicate: true`. This confirms that the callback was already accepted. It does not reset owner edits, readiness, approval or sending records, and it adds no duplicate activity. The response never returns the saved email body.

| Status | Meaning | Next action |
| --- | --- | --- |
| `200` | Draft accepted, or identical original callback already accepted | Refresh the enquiry in admin. |
| `400` | Invalid JSON, UUID, message or unexpected properties | Inspect the final node's request using synthetic data. |
| `401` | Missing or incorrect bearer credential | Check the selected Bearer Auth credential (raw token only) and server token. |
| `404` | Enquiry is unknown or has been deleted | Check the webhook enquiry ID; callbacks never recreate deleted enquiries. |
| `409` | Enquiry is closed, preparation was cancelled, or a different draft/review already exists | Review the existing enquiry and draft. A new AI generation cannot overwrite it through this endpoint. |
| `413` | Request body exceeds the byte limit | Send only the two fields above with a bounded email body. |
| `415` | Content type is not `application/json` | Keep the node's JSON body mode. |
| `503` | Callback disabled or website/database temporarily unavailable | Check server configuration and availability, then retry the same payload. |

The first accepted draft wins. A different callback for the same enquiry is rejected even if the owner has not started editing. Repeating an accepted original payload after owner edits or approval remains a no-op. Closed enquiries reject callbacks, including repeats. Deleted enquiries and their drafts are not recreated.

An unfinished, unreviewed job from the older polling flow can be completed by this callback. Its old claim is invalidated so a delayed polling result cannot overwrite the received draft. An already completed polling draft is preserved and conflicts with a new callback. These safeguards do not prevent both workflows from spending time on the same enquiry, so run only the intended preparation workflow.

## Review in admin

Open **Admin → Enquiries → the enquiry → Prospect assistant** and refresh. The page shows **Reply draft received** and **Original draft source · AI-assisted**, followed by the existing **Your reply** editor. The inbox also marks the enquiry **Automation processed** once the callback is saved. This workflow supplies an email draft only, so no prospect brief, discovery questions or recommended action are invented.

The draft starts **ready for review**, with approval off. Edit it, replace `[Your name]`, and use **Save draft** or **Mark ready to send**. The existing [preview and explicit sending flow](approved-replies.md) remains available. Receiving, editing or marking a draft ready does not send an email; sending still requires approval of the preview.

The callback does not change the enquiry's sales status, notes or follow-up date. It records that a draft was received and shares the enquiry's existing retention and deletion lifecycle.

Subsequent follow-ups use the separate [follow-up draft callback](follow-up-drafts.md), with stage and predecessor metadata, and appear in **Follow-up emails**. Do not send follow-up drafts to this first-email endpoint.

## Check after deployment

Use a fresh, clearly labelled synthetic enquiry and an email address you control, because the existing submission process may send its normal acknowledgement. Confirm the n8n request returns `200`, then check the draft in admin, edit it and save. Repeat the same HTTP payload and confirm your edited version is preserved. A different `message` for that enquiry should return `409`.

This verifies the callback and review step. It does not require sending the drafted reply. Existing outbound webhook delivery behavior is unchanged: it is a single best-effort event without automatic retries. If no draft arrives, inspect that workflow's execution and final HTTP response; this endpoint adds no automatic retry or workflow scheduling.
