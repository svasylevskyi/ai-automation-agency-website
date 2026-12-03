import {
  analyticsChoice,
  clientHeader,
  consentCookie,
  consentLifetime,
  sessionHeader,
  validClientId,
  validSessionId,
  type AnalyticsChoice,
} from "./analytics";

type Tag = (...args: unknown[]) => void;
type AnalyticsWindow = Window & { gtag?: Tag; dataLayer?: IArguments[] };

const titles: Record<string, string> = {
  "/": "Home",
  "/enquiry-follow-up-automation": "Enquiry and sales follow-up",
  "/privacy": "Privacy Policy",
  "/terms": "Website Terms",
};

// Send only campaign values used in public links. Discard arbitrary query strings and hashes.
const campaignLabels = {
  utm_source: /^(linkedin|google|newsletter|facebook|instagram|youtube|tiktok|bing)$/,
  utm_medium: /^(organic_social|social|email|referral|organic|cpc)$/,
  utm_campaign: /^(ai_in_business|enquiry_follow_up)$/,
  utm_content: /^(personal|company|(?:article|post|part)_[1-9]\d{0,2}_(?:personal|company))$/,
};
let measurementId = "";
let loaded = false;
let configured = false;
let measuring = false;
let previousPath = "";
let deniedWithoutStorage = false;

export function publicAnalyticsPath(path: string) {
  return Object.hasOwn(titles, path);
}

export function readChoice() {
  if (deniedWithoutStorage) return "denied";
  try {
    return analyticsChoice(document.cookie);
  } catch {
    return null;
  }
}

export function writeChoice(choice: AnalyticsChoice) {
  deniedWithoutStorage = false;
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  try {
    document.cookie = consentCookie + "=" + choice +
      "; Path=/; Max-Age=" + consentLifetime + "; SameSite=Lax" + secure;
  } catch {
    // The browser may refuse to persist this choice.
  }
  // Honour an explicit withdrawal even when an older grant cookie is read-only.
  deniedWithoutStorage = choice === "denied" && readChoice() !== "denied";
}

function pageDetails(path: string) {
  const { origin, search } = window.location;
  const page = new URL(path, origin);
  const query = new URLSearchParams(search);
  for (const [key, labels] of Object.entries(campaignLabels)) {
    const value = query.get(key);
    if (value && labels.test(value)) page.searchParams.set(key, value);
  }

  let referrer = previousPath ? origin + previousPath : "";
  if (!previousPath && document.referrer) {
    try {
      const url = new URL(document.referrer);
      if (url.origin === origin) {
        if (publicAnalyticsPath(url.pathname)) referrer = origin + url.pathname;
      } else if (url.protocol === "https:" || url.protocol === "http:") {
        referrer = url.origin;
      }
    } catch {
      // Ignore malformed referrers.
    }
  }
  return { page_location: page.href, page_title: titles[path], page_referrer: referrer };
}

export function stopAnalytics(id: string, clearCookies: boolean) {
  // Google checks this flag before collecting or writing cookies for the stream.
  Reflect.set(window, "ga-disable-" + id, true);
  measuring = false;
  previousPath = "";
  if (!clearCookies) return;
  for (const name of ["_ga", "_ga_" + id.slice(2)]) {
    for (const domain of ["", "; Domain=" + window.location.hostname]) {
      try {
        document.cookie = name + "=; Path=/; Max-Age=0; SameSite=Lax" + domain;
      } catch {
        // Storage is blocked.
      }
    }
  }
}

export function syncAnalytics(id: string) {
  const path = window.location.pathname;
  if (readChoice() !== "granted" || !publicAnalyticsPath(path)) {
    stopAnalytics(id, false);
    return;
  }
  const browser = window as AnalyticsWindow;
  Reflect.set(browser, "ga-disable-" + id, false);
  measurementId = id;
  if (!browser.gtag) {
    browser.dataLayer ??= [];
    // gtag.js consumes the arguments objects pushed by Google's command stub.
    browser.gtag = function () {
      browser.dataLayer!.push(arguments);
    };
    browser.gtag("consent", "default", {
      analytics_storage: "denied",
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
    });
    browser.gtag("js", new Date());
  }
  if (!loaded) {
    if (!document.getElementById("agency-ga4")) {
      const script = document.createElement("script");
      script.id = "agency-ga4";
      script.async = true;
      script.referrerPolicy = "no-referrer";
      script.src = "https://www.googletagmanager.com/gtag/js?id=" + id;
      script.onload = () => {
        loaded = true;
        syncAnalytics(id);
      };
      script.onerror = () => script.remove();
      document.head.appendChild(script);
    }
    return;
  }
  if (!measuring) {
    browser.gtag("consent", "update", { analytics_storage: "granted" });
    measuring = true;
  }
  if (previousPath === path) return;
  const page = pageDetails(path);
  browser.gtag("set", page);
  if (!configured) {
    browser.gtag("config", id, {
      send_page_view: false,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      cookie_domain: window.location.hostname,
      cookie_expires: consentLifetime,
      cookie_update: false,
    });
    configured = true;
  }
  browser.gtag("event", "page_view", { ...page, send_to: id });
  previousPath = path;
}

export async function analyticsHeaders(): Promise<Record<string, string>> {
  const tag = (window as AnalyticsWindow).gtag;
  if (!tag || !measuring || !publicAnalyticsPath(window.location.pathname) || readChoice() !== "granted") {
    return {};
  }
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const get = (key: string) => new Promise<unknown>((resolve) => tag("get", measurementId, key, resolve));
    // The form must still submit promptly when a content blocker suppresses callbacks.
    const ids = await Promise.race([
      Promise.all([get("client_id"), get("session_id")]),
      new Promise<null>((resolve) => { timeout = setTimeout(() => resolve(null), 150); }),
    ]);
    if (!ids || !measuring || readChoice() !== "granted") return {};
    const [clientId, sessionId] = ids;
    if (validClientId(clientId) && validSessionId(String(sessionId)))
      return { [clientHeader]: clientId, [sessionHeader]: String(sessionId) };
  } catch {
    // Analytics is optional.
  } finally {
    clearTimeout(timeout);
  }
  return {};
}
