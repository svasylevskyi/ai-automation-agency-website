import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { issueChallenge } from "../../src/server/spam.ts";

export async function checkAnalyticsEnquiries({ call, status, db }) {
  const capture = process.env.GA4_TEST_CAPTURE;
  if (!capture) return;
  await db().query("DELETE FROM request_limits");
  const events = async () => (await readFile(capture, "utf8")).trim().split("\n").filter(Boolean).map(JSON.parse);
  const token = () => issueChallenge(Date.now() - 3000);
  const submit = (body, choice = "granted") => fetch(process.env.APP_URL + "/api/enquiries", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: process.env.APP_URL,
      Cookie: "ga_consent_v1=" + choice,
      "X-GA-Client-Id": "123456.789012",
      "X-GA-Session-Id": "1700000000",
    },
    body: JSON.stringify(body),
  });

  for (const path of ["/", "/enquiry-follow-up-automation", "/privacy", "/terms"]) {
    const html = await (await call(path)).text();
    assert.match(html, /Cookie settings/);
    assert.doesNotMatch(html, /googletagmanager\.com|fixture-api-secret/);
  }
  assert.doesNotMatch(await (await call("/admin/login")).text(), /Cookie settings|G-TEST123456/);
  for (const [index, route] of [undefined, "enquiry-process review", "custom automation"].entries()) {
    const body = {
      name: "Synthetic Analytics Visitor", email: "ga" + index + "@example.test",
      area: "sales", teamSize: "small", message: "Verify synthetic analytics during integration testing.",
      enquiryRoute: route, privacyAcknowledged: true, token: token(),
    };
    status(await submit({ ...body, website: "honeypot" }), 201);
    status(await submit({ ...body, message: "" }), 400);
    status(await submit(body), 201);
    status(await submit(body), 201);
    if (index === 0) {
      status(await submit({ ...body, token: token() }, "denied"), 201);
      const saved = await db().query("SELECT id FROM enquiries WHERE email=$1", [body.email]);
      assert.equal(saved.rowCount, 2);
    }
  }

  for (let i = 0; i < 50 && (await events()).length < 3; i++) await delay(50);
  // after() runs independently of the HTTP response. Include any duplicate deliveries.
  await delay(200);
  const recorded = await events();
  assert.deepEqual(recorded.map((body) => body.events[0].params.enquiry_route).sort(), [
    "custom_automation", "general", "process_review",
  ]);
  assert.doesNotMatch(JSON.stringify(recorded), /example\.test|Synthetic Analytics|honeypot/);
}
