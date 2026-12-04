import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { prepareProspect } from "../automation/prospect-rules.mjs";
const dom = new JSDOM('<div id="root"></div>', {
  url: "https://example.test/admin",
});
for (const key of [
  "window",
  "document",
  "HTMLElement",
  "HTMLTextAreaElement",
  "Event",
])
  globalThis[key] = dom.window[key];
Object.defineProperty(globalThis, "navigator", {
  value: dom.window.navigator,
  configurable: true,
});
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = await import("react-dom/client");
const { ProspectAssistant } =
  await import("../src/components/prospect-assistant.tsx");
const root = createRoot(document.getElementById("root"));
const props = {
  id: "fixture",
  version: 3,
  closed: false,
  enabled: true,
  job: null,
};
const calls = [];
const originalFetch = globalThis.fetch;
const render = async (changes) =>
  act(async () =>
    root.render(
      createElement(
        AppRouterContext.Provider,
        { value: { refresh() {} } },
        createElement(ProspectAssistant, { ...props, ...changes }),
      ),
    ),
  );
const button = (text) =>
  [...document.querySelectorAll("button")].find((el) =>
    el.textContent.includes(text),
  );
test("assistant respects paused/closed states and surfaces a queue conflict without losing the enquiry", async () => {
  globalThis.fetch = async (url, options) => {
    calls.push({ url, ...options });
    return Response.json(
      { error: "This enquiry changed. Reload." },
      { status: 409 },
    );
  };
  try {
    await render({ enabled: false });
    assert.equal(button("Prepare brief"), undefined);
    await render({ closed: true });
    assert.equal(button("Prepare brief"), undefined);
    await render({});
    await act(async () => button("Prepare brief").click());
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "/api/admin/enquiries/fixture/prospect");
    assert.deepEqual(JSON.parse(calls[0].body), { version: 3 });
    assert.match(
      document.querySelector('[role="status"]').textContent,
      /This enquiry changed/,
    );
    assert.equal(button("Prepare brief").disabled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
test("webhook drafts use the existing review editor without claiming a brief or automatic approval", async () => {
  const callbackCalls = [];
  const original = 'Hello Alex,\n\nCould you describe one enquiry? <img src=x onerror="alert(1)">\n\n[Your name]';
  const job = {
    status: "completed",
    attempts: 0,
    createdAt: "2026-12-04T10:00:00Z",
    completedAt: "2026-12-04T10:00:05Z",
    result: {
      method: "webhook-reply-v1",
      replyDraft: original,
      replySource: "ai",
    },
    review: { text: null, ready: false, version: 0 },
  };
  globalThis.fetch = async (url, options) => {
    callbackCalls.push({ url, ...options });
    const body = JSON.parse(options.body);
    return Response.json({ text: body.text, ready: body.ready, version: 1 });
  };
  try {
    await render({ enabled: false, callbackEnabled: true });
    assert.match(document.body.textContent, /No reply draft received/);
    assert.doesNotMatch(document.body.textContent, /Automation is paused/);
    assert.equal(button("Prepare brief"), undefined);

    await render({ enabled: false, callbackEnabled: true, job });
    assert.match(document.body.textContent, /Reply draft received/);
    assert.match(document.body.textContent, /Draft ready for review/);
    assert.match(document.body.textContent, /Original draft source · AI-assisted/);
    assert.doesNotMatch(
      document.body.textContent,
      /Prospect brief|Discovery questions|Suggested next action|processing attempts|use rules|Automation is paused/,
    );
    assert.equal(document.querySelector("img"), null);
    const textarea = document.querySelector("textarea");
    assert.equal(textarea.value, original);
    assert.equal(textarea.readOnly, false);
    assert.equal(button("Preview email").disabled, true);
    assert.equal(button("Send reply"), undefined);
    assert.equal(callbackCalls.length, 0);

    const revised = "Hello Alex,\n\nWhich enquiry source should we review first?\n\nStepan";
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")
        .set.call(textarea, revised);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => button("Mark ready to send").click());
    assert.equal(callbackCalls.length, 1);
    assert.equal(callbackCalls[0].url, "/api/admin/enquiries/fixture/prospect/reply-draft");
    assert.equal(callbackCalls[0].method, "PATCH");
    assert.deepEqual(JSON.parse(callbackCalls[0].body), {
      text: revised,
      ready: true,
      version: 0,
    });
    assert.equal(button("Preview email").disabled, false);
    assert.equal(button("Send reply"), undefined);
    assert.equal(document.querySelector(".reply-draft-editor details p").textContent, original);
  } finally {
    globalThis.fetch = originalFetch;
    await render({ job: null });
  }
});
test("copying a draft uses the clipboard only, renders untrusted text safely and falls back to selection", async () => {
  const result = prepareProspect({
    enquiry: { area: "other", teamSize: "small", message: "", company: "" },
  }).result;
  result.brief = '<img src=x onerror="alert(1)">';
  const job = {
    status: "completed",
    attempts: 1,
    createdAt: "2026-11-06T12:00:00Z",
    completedAt: "2026-11-06T12:01:00Z",
    result,
    review: { text: null, ready: false, version: 0 },
  };
  let copied;
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      async writeText(text) {
        copied = text;
      },
    },
  });
  globalThis.fetch = async () => {
    throw new Error("Copy must not call an API");
  };
  try {
    for (const [source, label] of [
      ["ai", "AI-assisted"],
      ["rules-fallback", "Rule-based fallback"],
      ["rules", "Rule-based"],
      [undefined, "Rule-based"],
    ]) {
      await render({
        job: { ...job, result: { ...result, replySource: source } },
      });
      assert.equal(
        document.querySelector(".reply-draft-editor .privacy-note").textContent,
        `Original draft source · ${label}`,
      );
    }
    await render({ job });
    assert.equal(document.querySelector("img"), null);
    assert.equal(button("Prepare brief"), undefined);
    await act(async () => button("Copy reply draft").click());
    assert.equal(copied, result.replyDraft);
    const textarea = document.querySelector("textarea");
    const revised = "Which deal stages should appear in your Friday report?";
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      ).set.call(textarea, revised);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => button("Copy reply draft").click());
    assert.equal(copied, revised);
    assert.equal(
      document.querySelector(".reply-draft-editor details p").textContent,
      result.replyDraft,
    );
    navigator.clipboard.writeText = async () => {
      throw new Error("Clipboard unavailable");
    };
    await act(async () => button("Copy reply draft").click());
    assert.equal(document.activeElement, textarea);
    assert.equal(textarea.selectionStart, 0);
    assert.equal(textarea.selectionEnd, revised.length);
    assert.match(
      document.querySelector('[role="status"]').textContent,
      /Draft selected/,
    );
  } finally {
    globalThis.fetch = originalFetch;
    await act(async () => root.unmount());
  }
});
