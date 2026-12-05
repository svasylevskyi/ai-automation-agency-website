import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";

const dom = new JSDOM('<div id="root"></div>', {
  url: "https://example.test/admin",
});
for (const key of [
  "window", "document", "HTMLElement", "HTMLInputElement",
  "HTMLTextAreaElement", "Event",
]) globalThis[key] = dom.window[key];
Object.defineProperty(globalThis, "navigator", {
  value: dom.window.navigator, configurable: true,
});
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = await import("react-dom/client");
const { FollowUpDrafts } = await import("../src/components/follow-up-drafts.tsx");

const originalFetch = globalThis.fetch;
const draft = (number = 1) => ({
  id: `draft-${number}`,
  enquiryId: "enquiry-id",
  number,
  previousMessageId: "previous-id",
  intendedSendAt: "2026-12-07T09:45:00.000Z",
  originalMessage: 'Hello Alex, <img src=x onerror="alert(1)">\n\nStepan',
  review: { text: null, ready: false, version: 0 },
  createdAt: "2026-12-04T10:00:00.000Z",
  updatedAt: "2026-12-04T10:00:00.000Z",
  delivery: null,
});
const delivery = {
  id: "preview-id", status: "preview", reviewVersion: 1, enquiryVersion: 3,
  from: "website@mail.get-automated.ai", to: "alex@example.test",
  replyTo: "hello@get-automated.ai", subject: "Your enquiry: next steps",
  text: "Reviewed follow-up", html: "<p>Reviewed follow-up</p>",
  provider: "resend", providerMessageId: null, attempts: 0, acceptedAt: null,
  updatedAt: "2026-12-04T10:01:00.000Z", retryAllowed: false,
  followUp: null, followUpOutcome: "none",
};
const button = (container, text) =>
  [...container.querySelectorAll("button")].find((item) => item.textContent === text);

async function setup(props = {}) {
  const root = createRoot(document.getElementById("root"));
  const render = async (extra = {}) => act(async () => root.render(
    createElement(AppRouterContext.Provider, { value: { refresh() {} } },
      createElement(FollowUpDrafts, {
        drafts: [draft()], enquiryVersion: 3, closed: false,
        firstReplyAccepted: true, initialSubject: "Your enquiry: next steps",
        ...props, ...extra,
      }),
    ),
  ));
  await render();
  return { render, close: async () => act(async () => root.unmount()) };
}
async function changeText(textarea, value) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")
      .set.call(textarea, value);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

test("follow-ups show numbered status, Warsaw schedule and immutable sent history with unique controls", async () => {
  const first = draft();
  first.delivery = {
    ...delivery, status: "accepted", acceptedAt: "2026-12-04T10:01:00.000Z",
  };
  const ui = await setup({ drafts: [first, draft(2)] });
  try {
    const items = document.querySelectorAll(".follow-up-draft");
    assert.equal(items.length, 2);
    assert.equal(items[0].open, false);
    assert.equal(items[1].open, true);
    assert.match(items[0].querySelector("summary").textContent, /Follow-up 1.*Accepted by email provider/);
    assert.match(items[1].querySelector("summary").textContent, /Follow-up 2.*Needs review/);
    assert.match(items[1].textContent, /07\/12\/2026, 10:45:00 \(Warsaw\)/);
    assert.equal(items[0].querySelector("textarea").readOnly, true);
    assert.equal(items[1].querySelector("textarea").readOnly, false);
    assert.equal(document.querySelector("img"), null);
    const ids = [...document.querySelectorAll("[id]")].map((node) => node.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.equal(items[0].querySelector("iframe").getAttribute("sandbox"), "");
    assert.equal(button(items[0], "Send follow-up now"), undefined);
    assert.match(items[1].textContent, /sends immediately/);
    assert.doesNotMatch(items[1].textContent, /Schedule a follow-up reminder/);
  } finally { await ui.close(); }
});

test("marking a follow-up ready only saves; sending requires a fresh preview and explicit confirmation", async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url, method: options.method, body });
    if (options.method === "PATCH")
      return Response.json({ text: body.text, ready: body.ready, version: body.version + 1 });
    return Response.json(url.endsWith("/preview") ? delivery : {
      ...delivery, status: "accepted", acceptedAt: "2026-12-04T10:02:00.000Z",
      updatedAt: "2026-12-04T10:02:00.000Z",
    });
  };
  const ui = await setup();
  try {
    const item = document.querySelector(".follow-up-draft");
    assert.equal(button(item, "Preview email").disabled, true);
    assert.equal(button(item, "Send follow-up now"), undefined);
    await changeText(item.querySelector("textarea"), "Hello Alex, is this still a priority?\n\nStepan");
    await act(async () => button(item, "Mark ready to send").click());
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], {
      url: "/api/admin/enquiries/enquiry-id/follow-ups/draft-1",
      method: "PATCH",
      body: { text: "Hello Alex, is this still a priority?\n\nStepan", ready: true, version: 0 },
    });
    assert.equal(button(item, "Send follow-up now"), undefined);
    await act(async () => button(item, "Preview email").click());
    assert.equal(calls[1].url, "/api/admin/enquiries/enquiry-id/follow-ups/draft-1/preview");
    assert.deepEqual(calls[1].body, {
      subject: "Your enquiry: next steps", reviewVersion: 1,
      enquiryVersion: 3, followUp: null,
    });
    assert.equal(button(item, "Send follow-up now").disabled, true);
    await act(async () => item.querySelector('input[type="checkbox"]').click());
    assert.equal(button(item, "Send follow-up now").disabled, false);
    await act(async () => button(item, "Send follow-up now").click());
    assert.deepEqual(calls[2], {
      url: "/api/admin/enquiries/enquiry-id/follow-ups/draft-1/send", method: "POST",
      body: { deliveryId: "preview-id", confirmed: true },
    });
    assert.equal(button(item, "Send follow-up now"), undefined);
    assert.equal(item.querySelector("textarea").readOnly, true);
    assert.equal(button(item, "Mark ready to send").disabled, true);
    assert.match(item.textContent, /Accepted by the email provider/);
  } finally { globalThis.fetch = originalFetch; await ui.close(); }
});

test("unsaved edits keep their original version across refresh, survive conflicts and block preview", async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push(JSON.parse(options.body));
    return Response.json({ error: "The draft changed. Refresh and review it again." }, { status: 409 });
  };
  const initial = { ...draft(), review: { text: "Saved", ready: true, version: 1 } };
  const ui = await setup({ drafts: [initial] });
  try {
    await changeText(document.querySelector("textarea"), "My unsaved edits");
    await ui.render({ drafts: [{ ...initial, review: { text: "Another tab's edits", ready: true, version: 2 } }] });
    assert.equal(document.querySelector("textarea").value, "My unsaved edits");
    assert.equal(button(document, "Preview email").disabled, true);
    await act(async () => button(document, "Mark ready to send").click());
    assert.equal(calls[0].version, 1);
    assert.equal(document.querySelector("textarea").value, "My unsaved edits");
    assert.match(document.body.textContent, /The draft changed/);
    await ui.render({ closed: true });
    assert.equal(document.querySelector("textarea").readOnly, true);
    assert.equal(button(document, "Mark ready to send").disabled, true);
    assert.equal(button(document, "Preview email").disabled, true);
  } finally { globalThis.fetch = originalFetch; await ui.close(); }
});

test("another tab's replacement preview cannot inherit confirmation even when review versions match", async () => {
  const initial = { ...draft(), review: { text: "Saved", ready: true, version: 1 } };
  let previewCount = 0;
  globalThis.fetch = async (url) => {
    assert.match(url, /\/preview$/);
    previewCount++;
    return Response.json({
      ...delivery,
      id: previewCount === 1 ? "preview-a" : "preview-c",
      updatedAt: previewCount === 1 ? "2026-12-04T10:01:00.000Z" : "2026-12-04T10:03:00.000Z",
    });
  };
  const ui = await setup({ drafts: [initial] });
  try {
    await act(async () => button(document, "Preview email").click());
    await act(async () => document.querySelector('input[type="checkbox"]').click());
    assert.equal(button(document, "Send follow-up now").disabled, false);
    await ui.render({ drafts: [{
      ...initial,
      delivery: {
        ...delivery, id: "preview-b", subject: "Changed in another tab",
        updatedAt: "2026-12-04T10:02:00.000Z",
      },
    }] });
    assert.equal(button(document, "Send follow-up now"), undefined);
    assert.equal(document.querySelector("iframe"), null);
    assert.equal(previewCount, 1);
    await act(async () => button(document, "Preview email").click());
    assert.equal(button(document, "Send follow-up now").disabled, true);
    assert.equal(document.querySelector('input[type="checkbox"]').checked, false);
  } finally { globalThis.fetch = originalFetch; await ui.close(); }
});
