import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const initialNetworks = {
  linkedin: { url: "https://www.linkedin.com/company/get-automated-ai/", visible: true },
  facebook: { url: "https://www.facebook.com/getautomatedai/", visible: true },
  instagram: { url: "", visible: false },
};
const page = "/admin/social-networks";
const endpoint = "/api/admin/social-networks";

export async function checkSocialNetworks({ call, db, status }) {
  const read = async () => (await db().query(
    "SELECT networks, version FROM social_network_settings WHERE singleton",
  )).rows[0];
  const original = await read();
  const save = (networks, version) =>
    call(endpoint, "PUT", { networks, version }, true);

  async function checkPublicLinks(path, urls, hiddenUrl) {
    const response = await call(path);
    status(response, 200);
    const html = await response.text();
    if (hiddenUrl) assert.ok(!html.includes(hiddenUrl), "Hidden URL exposed in " + path);
    const document = JSDOM.fragment(html);
    for (const selector of [
      'header nav[aria-label="Main navigation"]',
      'header nav[aria-label="Mobile navigation"]',
      "footer",
    ]) {
      const region = document.querySelector(selector);
      assert.ok(region, selector + " missing on " + path);
      const links = [...region.querySelectorAll(".social-links a")];
      assert.deepEqual(links.map((link) => link.getAttribute("href")), urls, path + " " + selector);
      const group = region.querySelector(".social-links");
      if (!urls.length) {
        assert.equal(group, null);
        continue;
      }
      for (const link of links) {
        assert.ok(link.querySelector("svg"));
        const network = new URL(link.href).hostname.split(".")[1];
        assert.equal(link.target, "_blank");
        assert.ok(link.relList.contains("noopener"));
        assert.equal(link.getAttribute("aria-label")?.toLowerCase(), network + " (opens in a new tab)");
      }
      if (selector === "footer") {
        assert.ok(group.previousElementSibling.matches(".brand-footer"));
        assert.match(group.nextElementSibling.textContent, /Practical AI automation/);
      } else {
        assert.equal(group.previousElementSibling.textContent, "Questions");
        assert.equal(group.nextElementSibling.getAttribute("href"), "/#contact");
      }
    }
  }

  assert.deepEqual(original.networks, initialNetworks);
  const { linkedin, facebook } = initialNetworks;
  const instagram = { url: "https://www.instagram.com/agency-example/", visible: true };
  const all = { linkedin, facebook, instagram };
  try {
    status(await call(page), 307);
    status(await call(page, "GET", undefined, true), 200);
    status(await call(endpoint, "PUT", original), 401);
    status(await call(endpoint, "PUT", original, true, "https://example.test"), 403);
    await checkPublicLinks("/", [linkedin.url, facebook.url]);

    for (const url of [
      "javascript:void(0)",
      "http://www.linkedin.com/company/test/",
      "not a URL",
      "https://user@www.linkedin.com/company/test/",
    ]) {
      status(await save({ ...all, linkedin: { url, visible: true } }, original.version), 400);
    }
    assert.deepEqual(await read(), original);

    const saved = await save(all, original.version);
    status(saved, 200);
    const current = await saved.json();
    assert.deepEqual(current, { networks: all, version: original.version + 1 });
    status(await save(initialNetworks, original.version), 409);
    assert.deepEqual(await read(), current);
    for (const path of ["/", "/enquiry-follow-up-automation", "/privacy", "/terms"]) {
      await checkPublicLinks(path, [linkedin.url, facebook.url, instagram.url]);
    }

    const disabled = {
      linkedin: { ...linkedin, visible: false },
      facebook: { url: "", visible: true },
      instagram: { ...instagram, visible: false },
    };
    const hidden = await save(disabled, current.version);
    status(hidden, 200);
    const afterHide = await read();
    assert.deepEqual(afterHide.networks, disabled);
    await checkPublicLinks("/", [], instagram.url);

    status(await save({ ...disabled, instagram }, afterHide.version), 200);
    await checkPublicLinks("/privacy", [instagram.url], linkedin.url);
  } finally {
    await db().query(
      "UPDATE social_network_settings SET networks=$1, version=$2 WHERE singleton",
      [JSON.stringify(original.networks), original.version],
    );
  }
}
