import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { analyticsChoice, clientHeader, sessionHeader } from "../src/lib/analytics.ts";
import { analyticsConfig, reportSavedEnquiry } from "../src/server/analytics.ts";

const stream = "G-TEST123456";
const config = { GA4_ENABLED: "true", GA4_MEASUREMENT_ID: stream, GA4_API_SECRET: "test-secret" };

test("GA4 requires explicit configuration and an unambiguous consent cookie", () => {
  for (const override of [{ GA4_ENABLED: "false" }, { GA4_MEASUREMENT_ID: "123" }, { GA4_API_SECRET: "" }]) {
    assert.equal(analyticsConfig({ ...config, ...override }), null);
  }
  assert.equal(analyticsConfig({}), null);
  assert.deepEqual(analyticsConfig(config), { measurementId: stream, apiSecret: "test-secret" });
  assert.equal(analyticsChoice("other=1; ga_consent_v1=granted"), "granted");
  for (const cookie of ["", "xga_consent_v1=granted", "ga_consent_v1=granted; ga_consent_v1=denied"]) {
    assert.equal(analyticsChoice(cookie), null);
  }
});

test("Measurement Protocol needs consent and both identifiers, sends only fixed fields and isolates delivery failures", async (t) => {
  const prior = Object.fromEntries(Object.keys(config).map((key) => [key, process.env[key]]));
  Object.assign(process.env, config);
  t.after(() => {
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const granted = { Cookie: "ga_consent_v1=granted", [clientHeader]: "123.456", [sessionHeader]: "1700000000" };
  const sent = [];
  const send = async (url, init) => {
    assert.equal(url.origin + url.pathname, "https://region1.google-analytics.com/mp/collect");
    assert.equal(url.searchParams.get("measurement_id"), stream);
    assert.equal(url.searchParams.get("api_secret"), "test-secret");
    assert.deepEqual(init.headers, { "Content-Type": "application/json" });
    sent.push(JSON.parse(init.body));
    return new Response(null, { status: 204 });
  };
  for (const override of [{ Cookie: "" }, { Cookie: "ga_consent_v1=denied" }, { [clientHeader]: "private@example.test" }, { [sessionHeader]: "" }]) {
    await reportSavedEnquiry(new Headers({ ...granted, ...override }), undefined, send);
  }
  process.env.GA4_ENABLED = "false";
  await reportSavedEnquiry(new Headers(granted), undefined, send);
  assert.equal(sent.length, 0);
  process.env.GA4_ENABLED = "true";
  for (const [route, label] of [[undefined, "general"], ["enquiry-process review", "process_review"], ["custom automation", "custom_automation"]]) {
    await reportSavedEnquiry(new Headers({ ...granted, "User-Agent": "private", "X-Forwarded-For": "10.0.0.1" }), route, send);
    assert.deepEqual(sent.at(-1), {
      client_id: "123.456", consent: { ad_user_data: "DENIED", ad_personalization: "DENIED" },
      events: [{ name: "generate_lead", params: { session_id: 1700000000, engagement_time_msec: 1, enquiry_route: label } }],
    });
  }
  const log = t.mock.method(console, "warn", () => {});
  await reportSavedEnquiry(new Headers(granted), undefined, async () => { throw Error("test-secret"); });
  assert.deepEqual(log.mock.calls[0].arguments, ["GA4 lead delivery unavailable."]);
});

test("the public controls gate the tag, sanitise page views, preserve choices and stop a pending enquiry on withdrawal", async () => {
  const dom = new JSDOM("<div id='root'></div>", {
    url: "https://example.test/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=ai_in_business&utm_content=visitor%40example.test&email=private#customer",
    referrer: "https://www.linkedin.com/in/private?contact=visitor",
  });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { createRoot } = await import("react-dom/client");
  const { AnalyticsPreferences } = await import("../src/components/analytics-preferences.tsx");
  const { analyticsHeaders, syncAnalytics } = await import("../src/lib/browser-analytics.ts");
  const root = createRoot(document.querySelector("#root"));
  const click = async (label) => {
    const button = [...document.querySelectorAll("button")].find((item) => item.textContent === label);
    assert.ok(button, label);
    await act(async () => button.click());
  };
  const tagEvents = () => (window.dataLayer || []).map((args) => Array.from(args)).filter(([cmd]) => cmd === "event");
  const settings = () => document.querySelector(".cookie-settings");
  const choices = () => document.querySelector(".analytics-preferences");
  try {
    await act(async () => root.render(createElement(AnalyticsPreferences, { measurementId: stream, privacyUrl: "/privacy" })));
    assert.ok(choices());
    assert.equal(document.querySelector("script"), null);
    assert.equal(document.cookie, "");
    await click("Reject analytics");
    assert.equal(choices(), null);
    assert.equal(document.querySelector("script"), null);
    assert.equal(document.cookie, "ga_consent_v1=denied");
    assert.deepEqual(await analyticsHeaders(), {});
    await click("Cookie settings");
    assert.match(choices().textContent, /currently off/);
    await click("Accept analytics");
    const script = document.querySelector("script");
    assert.equal(script.src, "https://www.googletagmanager.com/gtag/js?id=" + stream);
    assert.equal(script.referrerPolicy, "no-referrer");
    await click("Cookie settings");
    await click("Reject analytics");
    script.dispatchEvent(new window.Event("load"));
    assert.deepEqual(tagEvents(), []);
    await click("Cookie settings");
    await click("Accept analytics");
    assert.equal(document.activeElement, settings());
    assert.equal(document.querySelectorAll("script").length, 1);
    const [cmd, event, page] = tagEvents()[0];
    assert.deepEqual([cmd, event], ["event", "page_view"]);
    assert.equal(page.page_referrer, "https://www.linkedin.com");
    assert.equal(page.page_location, "https://example.test/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=ai_in_business");
    assert.equal(page.page_title, "Home");
    syncAnalytics(stream);
    window.history.pushState({}, "", "#contact");
    syncAnalytics(stream);
    assert.equal(tagEvents().length, 1);
    window.history.pushState({}, "", "/privacy");
    syncAnalytics(stream);
    assert.equal(tagEvents().length, 2);
    assert.equal(tagEvents()[1][2].page_referrer, "https://example.test/");
    window.history.pushState({}, "", "/admin/private");
    syncAnalytics(stream);
    assert.equal(window["ga-disable-" + stream], true);
    assert.deepEqual(await analyticsHeaders(), {});
    assert.equal(tagEvents().length, 2);
    window.history.pushState({}, "", "/terms");
    syncAnalytics(stream);
    assert.deepEqual(await analyticsHeaders(), {}); // Tag callbacks blocked.
    window.gtag = (_cmd, _id, key, callback) => callback(key === "client_id" ? "123.456" : 1700000000);
    assert.deepEqual(await analyticsHeaders(), { [clientHeader]: "123.456", [sessionHeader]: "1700000000" });
    const callbacks = [];
    window.gtag = (_cmd, _id, _key, callback) => callbacks.push(callback);
    const pending = analyticsHeaders();
    document.cookie = "_ga=fake; Path=/";
    document.cookie = "_ga_TEST123456=fake; Domain=example.test; Path=/";
    document.cookie = "necessary=keep; Path=/";
    await click("Cookie settings");
    await click("Reject analytics");
    callbacks[0]("123.456");
    callbacks[1](1700000000);
    assert.deepEqual(await pending, {});
    assert.doesNotMatch(document.cookie, /_ga=/);
    assert.doesNotMatch(document.cookie, /_ga_TEST123456=/);
    assert.match(document.cookie, /necessary=keep/);
    assert.equal(window["ga-disable-" + stream], true);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});
