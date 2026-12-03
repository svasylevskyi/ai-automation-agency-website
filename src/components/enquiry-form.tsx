"use client";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import type { PublicBrand } from "@/server/settings";
import { areas, teamSizes } from "@/lib/planner";
import { recommendAssessment, type AssessmentAnswers } from "@/lib/assessment";
import { AssessmentSummary, Recommendation } from "./assessment-summary";
import { privacyHref } from "@/lib/legal";
import { analyticsHeaders } from "@/lib/browser-analytics";
import { Arrow } from "./arrow";
import {
  enquiryRouteLabels,
  enquiryRoutes,
  type EnquiryRoute,
} from "@/lib/enquiry-routes";

export function EnquiryForm({
  brand,
  assessment,
  headingRef,
  onEditAssessment,
  onRemoveAssessment,
  onSent,
  enquiryRoute,
  onRouteChange,
}: {
  brand: PublicBrand;
  assessment: AssessmentAnswers | null;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onEditAssessment: () => void;
  onRemoveAssessment: () => void;
  onSent: () => void;
  enquiryRoute?: EnquiryRoute;
  onRouteChange?: (route: EnquiryRoute) => void;
}) {
  const service = !!enquiryRoute;
  const processReview = enquiryRoute === "enquiry-process review";
  const [token, setToken] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [fields, setFields] = useState<Record<string, string[]>>({});
  const [sent, setSent] = useState(false);
  const feedback = useRef<HTMLDivElement>(null);
  async function refreshToken() {
    try {
      const response = await fetch("/api/enquiry-token", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setToken(data.token);
      setMessage("");
    } catch {
      setMessage("The form could not be loaded. Please try refreshing it.");
    }
  }
  useEffect(() => {
    void refreshToken();
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    setPending(true);
    setFields({});
    setMessage("");
    try {
      const response = await fetch("/api/enquiries", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await analyticsHeaders()) },
        body: JSON.stringify({
          name: form.get("name"),
          email: form.get("email"),
          company: form.get("company"),
          area: service
            ? processReview
              ? "sales"
              : "other"
            : (assessment?.area ?? form.get("area")),
          teamSize: assessment?.teamSize ?? form.get("teamSize"),
          assessment: assessment ?? undefined,
          message: form.get("message"),
          ...(service
            ? {
                enquiryRoute,
                businessWebsite: form.get("businessWebsite"),
                currentTools: form.get("currentTools"),
              }
            : {}),
          privacyAcknowledged: form.get("privacyAcknowledged") === "on",
          website: form.get("website"),
          token,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        setFields(data.fields ?? {});
        throw new Error(data.error);
      }
      setSent(true);
      onSent();
      setMessage(data.message);
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "The connection was interrupted. Your text is still here; please try again.",
      );
    } finally {
      setPending(false);
      requestAnimationFrame(() => feedback.current?.focus());
    }
  }
  const errorFor = (name: string) =>
    fields[name] ? (
      <small className="field-error" id={`${name}-error`}>
        {fields[name].join(" ")}
      </small>
    ) : null;
  return (
    <div className="enquiry-card">
      <h3 ref={headingRef} tabIndex={-1}>
        {service
          ? processReview
            ? "Tell us about your enquiry process"
            : "Tell us about your automation challenge"
          : "Let’s start with your workflow."}
      </h3>
      <p>
        {service
          ? "Please describe the process without including customer records, passwords, or confidential information."
          : "Tell us what takes too much time. We’ll use your details to reply about your enquiry."}
      </p>
      {sent ? (
        <div
          className="notice success"
          ref={feedback}
          tabIndex={-1}
          role="status"
        >
          <strong>{message}</strong>
          <p>
            No need to send it again. We’ll review the context before getting in
            touch. A confirmation email should arrive shortly. Your enquiry is
            saved even if you do not receive it. This does not book or purchase
            services.
          </p>
        </div>
      ) : (
        <form onSubmit={submit}>
          {service && (
            <label className="field">
              <span>I’d like to discuss</span>
              <select
                name="enquiryRoute"
                value={enquiryRoute}
                disabled={pending}
                onChange={(event) =>
                  onRouteChange?.(event.target.value as EnquiryRoute)
                }
              >
                {enquiryRoutes.map((route) => (
                  <option key={route} value={route}>
                    {enquiryRouteLabels[route]}
                  </option>
                ))}
              </select>
              {errorFor("enquiryRoute")}
            </label>
          )}
          {assessment && (
            <section
              className="attached-assessment"
              aria-labelledby="attached-title"
            >
              <h4 id="attached-title">Your assessment is attached</h4>
              <p>
                Review the details below. They will be sent with your enquiry.
              </p>
              <AssessmentSummary answers={assessment} />
              <details className="assessment-review">
                <summary>Your recommendation</summary>
                <Recommendation result={recommendAssessment(assessment)} />
              </details>
              <div className="assessment-actions">
                <button
                  type="button"
                  className="text-link"
                  onClick={onEditAssessment}
                  disabled={pending}
                >
                  Edit assessment
                </button>
                <button
                  type="button"
                  className="text-link"
                  onClick={onRemoveAssessment}
                  disabled={pending}
                >
                  Remove assessment
                </button>
              </div>
              {errorFor("assessment")}
            </section>
          )}
          <div className="form-grid">
            <label className="field">
              <span>Your name</span>
              <input
                name="name"
                autoComplete="name"
                required
                minLength={2}
                maxLength={100}
                aria-invalid={!!fields.name}
                aria-describedby={fields.name ? "name-error" : undefined}
              />
              {errorFor("name")}
            </label>
            <label className="field">
              <span>{service ? "Work email" : "Email"}</span>
              <input
                name="email"
                type="email"
                autoComplete="email"
                required
                maxLength={254}
                aria-invalid={!!fields.email}
                aria-describedby={fields.email ? "email-error" : undefined}
              />
              {errorFor("email")}
            </label>
          </div>
          <label className="field">
            <span>
              {service ? "Business name" : "Company"} <small>(optional)</small>
            </span>
            <input name="company" autoComplete="organization" maxLength={120} />
          </label>
          {service && (
            <label className="field">
              <span>
                Business website <small>(optional)</small>
              </span>
              <input
                name="businessWebsite"
                type="url"
                autoComplete="url"
                placeholder="https://example.com"
                maxLength={500}
                aria-invalid={!!fields.businessWebsite}
                aria-describedby={
                  fields.businessWebsite ? "businessWebsite-error" : undefined
                }
              />
              {errorFor("businessWebsite")}
            </label>
          )}
          {!assessment && (
            <>
              {!service && (
                <label className="field">
                  <span>Where does work get stuck?</span>
                  <select name="area">
                    {Object.entries(areas).map(([key, value]) => (
                      <option value={key} key={key}>
                        {value}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="field">
                <span>Your team</span>
                <select name="teamSize">
                  {Object.entries(teamSizes).map(([key, value]) => (
                    <option value={key} key={key}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <label className="field">
            <span>
              {service
                ? processReview
                  ? "How do enquiries reach you, and what would you like to improve?"
                  : "What process would you like to improve?"
                : assessment
                  ? "Anything else you’d like us to know? (optional)"
                  : "What would you like to make easier?"}
            </span>
            <textarea
              name="message"
              rows={assessment ? 3 : 5}
              required={!assessment}
              minLength={assessment ? undefined : 20}
              maxLength={5000}
              placeholder={
                service
                  ? processReview
                    ? "For example: enquiries arrive through our website and email. We record them manually, and follow-up depends on whoever picks up the message."
                    : "Describe one process, where the work gets stuck, and the outcome you are looking for."
                  : assessment
                    ? "Add any extra context…"
                    : "The process, tools you use, and where the manual work happens…"
              }
              aria-invalid={!!fields.message}
              aria-describedby={fields.message ? "message-error" : undefined}
            />
            {errorFor("message")}
          </label>
          {service && (
            <label className="field">
              <span>
                {processReview
                  ? "Which tools do you use to manage enquiries and follow-up?"
                  : "Which tools do you use for this process?"}{" "}
                <small>(optional)</small>
              </span>
              <textarea
                name="currentTools"
                rows={2}
                maxLength={1000}
                aria-invalid={!!fields.currentTools}
                aria-describedby={
                  fields.currentTools ? "currentTools-error" : undefined
                }
              />
              {errorFor("currentTools")}
            </label>
          )}
          <p className="privacy-note" id="enquiry-privacy">
            Please leave out passwords and sensitive client information. Your
            contact details, message and any attached assessment are stored for
            the agency owner to review and respond. We do not add you to a
            marketing list. We also send a short receipt to your email address
            without including your message or assessment.{" "}
            <a
              href={privacyHref(brand.privacyUrl)}
              target="_blank"
              rel="noopener noreferrer"
            >
              Read the Privacy Policy
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
            .
            {brand.contactEmail && (
              <>
                {" "}
                For questions about your details, email{" "}
                <a href={`mailto:${brand.contactEmail}`}>
                  {brand.contactEmail}
                </a>
                .
              </>
            )}
          </p>
          <p className="privacy-note">
            The form and guide are provided under our{" "}
            <a href="/terms" target="_blank" rel="noopener noreferrer">
              Website Terms
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
            . Sending an enquiry does not book or purchase services.
          </p>
          <label className="check-field">
            <input
              type="checkbox"
              name="privacyAcknowledged"
              required
              aria-describedby="enquiry-privacy"
            />
            <span>I’ve read how my enquiry details will be used.</span>
          </label>
          <div className="honeypot" aria-hidden="true">
            <label>
              Website
              <input name="website" tabIndex={-1} autoComplete="off" />
            </label>
          </div>
          <button className="button" type="submit" disabled={pending || !token}>
            {pending
              ? "Sending…"
              : service
                ? processReview
                  ? "Request an enquiry-process review"
                  : "Discuss another automation challenge"
                : "Send enquiry"}{" "}
            <Arrow />
          </button>
          <div ref={feedback} tabIndex={-1} role="status" aria-live="polite">
            {message && <p className="notice error">{message}</p>}
          </div>
          {message && (
            <button
              type="button"
              className="text-link"
              onClick={refreshToken}
              disabled={pending}
            >
              Refresh form security check
            </button>
          )}
          <noscript>
            <p>
              This form needs JavaScript.
              {brand.contactEmail && (
                <>
                  {" "}
                  You can email{" "}
                  <a href={`mailto:${brand.contactEmail}`}>
                    {brand.contactEmail}
                  </a>
                  .
                </>
              )}
            </p>
          </noscript>
        </form>
      )}
      {brand.bookingUrl && (
        <p>
          <a className="text-link" href={brand.bookingUrl}>
            Prefer a call? Choose a time <Arrow />
          </a>
        </p>
      )}
    </div>
  );
}
