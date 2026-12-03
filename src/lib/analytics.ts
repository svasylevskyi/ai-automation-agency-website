export const consentCookie = "ga_consent_v1";
export const consentLifetime = 180 * 24 * 60 * 60;
export const clientHeader = "X-GA-Client-Id";
export const sessionHeader = "X-GA-Session-Id";
export type AnalyticsChoice = "granted" | "denied";

export function analyticsChoice(cookies: string): AnalyticsChoice | null {
  const values = cookies
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(consentCookie + "="));
  if (values.length !== 1) return null;
  const value = values[0].slice(consentCookie.length + 1);
  return value === "granted" || value === "denied" ? value : null;
}

export function validClientId(value: unknown): value is string {
  return typeof value === "string" && /^\d{1,20}\.\d{1,20}$/.test(value);
}

export function validSessionId(value: string) {
  return /^[1-9]\d{0,12}$/.test(value);
}
