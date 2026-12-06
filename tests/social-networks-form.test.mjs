import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";

test("the owner can edit each URL and visibility choice independently, including after a failed save", async (t) => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/admin/social-networks" });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { createRoot } = await import("react-dom/client");
  const { SocialNetworksForm } = await import("../src/components/admin-forms.tsx");
  const root = createRoot(document.querySelector("#root"));
  t.after(async () => {
    await act(async () => root.unmount());
    dom.window.close();
  });
  const initial = {
    linkedin: { url: "https://www.linkedin.com/company/get-automated-ai/", visible: true },
    facebook: { url: "https://www.facebook.com/getautomatedai/", visible: true },
    instagram: { url: "", visible: false },
  };
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "/api/admin/social-networks");
    assert.equal(options.method, "PUT");
    const body = JSON.parse(options.body);
    requests.push(body);
    if (requests.length === 1)
      return Response.json({ error: "Save failed." }, { status: 503 });
    return Response.json({ networks: body.networks, version: body.version + 1 });
  });
  await act(async () => root.render(createElement(
    AppRouterContext.Provider, { value: { refresh() {} } },
    createElement(SocialNetworksForm, { initial, version: 3 }),
  )));
  const field = (name) => document.querySelector(`[name="${name}"]`);
  const submit = () => act(async () => document.querySelector("form").requestSubmit());
  const rows = [...document.querySelectorAll('[role="group"]')];
  assert.deepEqual(rows.map((row) => row.querySelector("span").textContent), ["LinkedIn", "Facebook", "Instagram"]);
  for (const row of rows)
    assert.equal(row.querySelector(".check-field").textContent.trim(), "Show on the website");
  assert.equal(field("instagram-url").value, "");

  await act(async () => {
    field("linkedin-visible").click();
    field("instagram-visible").click();
    const facebook = field("facebook-url");
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(facebook, "");
    facebook.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  await submit();
  assert.match(document.querySelector('[role="status"]').textContent, /Save failed/);
  const expected = {
    linkedin: { ...initial.linkedin, visible: false },
    facebook: { url: "", visible: true },
    instagram: { url: "", visible: true },
  };
  assert.deepEqual(requests[0], { networks: expected, version: 3 });
  await submit();
  assert.deepEqual(requests[1], requests[0]);
  assert.match(document.querySelector('[role="status"]').textContent, /settings saved/i);
  await submit();
  assert.equal(requests[2].version, 4);
});
