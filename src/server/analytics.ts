import {
  analyticsChoice,
  clientHeader,
  sessionHeader,
  validClientId,
  validSessionId,
} from "../lib/analytics";
import type { EnquiryRoute } from "../lib/enquiry-routes";

const routeLabels: Record<EnquiryRoute, string> = {
  "enquiry-process review": "process_review",
  "custom automation": "custom_automation",
};

export function analyticsConfig(source: NodeJS.ProcessEnv = process.env) {
  const measurementId = source.GA4_MEASUREMENT_ID?.trim() ?? "";
  const apiSecret = source.GA4_API_SECRET?.trim();
  if (source.GA4_ENABLED !== "true" || !/^G-[A-Z0-9]{4,20}$/.test(measurementId) || !apiSecret) {
    return null;
  }
  return { measurementId, apiSecret };
}

// Only a new, committed enquiry reaches this callback. Do not retain analytics IDs on the enquiry.
export async function reportSavedEnquiry(headers: Headers, route?: EnquiryRoute, send = fetch) {
  const config = analyticsConfig();
  if (!config || analyticsChoice(headers.get("cookie") ?? "") !== "granted") return;
  const clientId = headers.get(clientHeader);
  const sessionId = headers.get(sessionHeader) ?? "";
  if (!validClientId(clientId) || !validSessionId(sessionId)) return;

  const url = new URL("https://region1.google-analytics.com/mp/collect");
  url.searchParams.set("measurement_id", config.measurementId);
  url.searchParams.set("api_secret", config.apiSecret);
  try {
    const response = await send(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(2500),
      body: JSON.stringify({
        client_id: clientId,
        consent: { ad_user_data: "DENIED", ad_personalization: "DENIED" },
        events: [{
          name: "generate_lead",
          params: {
            session_id: Number(sessionId),
            engagement_time_msec: 1,
            enquiry_route: route ? routeLabels[route] : "general",
          },
        }],
      }),
    });
    if (!response.ok) console.warn("GA4 lead delivery returned HTTP", response.status);
  } catch {
    // The failed request URL contains the API secret.
    console.warn("GA4 lead delivery unavailable.");
  }
}
