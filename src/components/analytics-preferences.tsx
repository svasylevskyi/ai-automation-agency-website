"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import type { AnalyticsChoice } from "@/lib/analytics";
import {
  publicAnalyticsPath,
  readChoice,
  stopAnalytics,
  syncAnalytics,
  writeChoice,
} from "@/lib/browser-analytics";

export function AnalyticsPreferences({
  measurementId,
  privacyUrl,
}: {
  measurementId: string;
  privacyUrl: string;
}) {
  const pathname = usePathname();
  const [choice, setChoice] = useState<AnalyticsChoice | null>();
  const [editing, setEditing] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const channel = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    function refresh() {
      setChoice(readChoice());
      syncAnalytics(measurementId);
    }
    refresh();
    // Another tab can withdraw consent while this page is still open.
    try {
      channel.current = new window.BroadcastChannel("agency-analytics-preferences");
      channel.current.onmessage = refresh;
    } catch {
      // Focus and pageshow also cover restored tabs and unavailable channels.
    }
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      channel.current?.close();
      channel.current = null;
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
      document.removeEventListener("visibilitychange", refresh);
      if (!publicAnalyticsPath(window.location.pathname)) stopAnalytics(measurementId, false);
    };
  }, [measurementId, pathname]);

  useEffect(() => {
    if (editing) heading.current?.focus();
  }, [editing]);

  function close() {
    setEditing(false);
    setDismissed(true);
    if (editing) opener.current?.focus();
  }

  function choose(next: AnalyticsChoice) {
    if (next === "denied") stopAnalytics(measurementId, true);
    writeChoice(next);
    if (next === "granted") syncAnalytics(measurementId);
    setChoice(readChoice());
    close();
    channel.current?.postMessage("refresh");
  }

  const open = editing || (choice === null && !dismissed);
  return (
    <>
      <button
        type="button"
        className="cookie-settings"
        ref={opener}
        aria-expanded={open}
        aria-controls={open ? "analytics-preferences" : undefined}
        onClick={() => setEditing(true)}
      >
        Cookie settings
      </button>
      {open &&
        createPortal(
          <aside
            id="analytics-preferences"
            className="analytics-preferences"
            aria-labelledby="analytics-heading"
            onKeyDown={(event) => {
              if (editing && event.key === "Escape") close();
            }}
          >
            <h2 id="analytics-heading" tabIndex={-1} ref={heading}>
              Analytics cookies
            </h2>
            <p>
              May we use Google Analytics to measure visits and see which pages
              and campaigns lead to enquiries? You can send an enquiry either
              way. <a href={privacyUrl}>Privacy Policy</a>
            </p>
            {editing && choice && (
              <p>Analytics is currently {choice === "granted" ? "on" : "off"}.</p>
            )}
            <div className="analytics-actions">
              <button type="button" className="button secondary" onClick={() => choose("granted")}>
                Accept analytics
              </button>
              <button type="button" className="button secondary" onClick={() => choose("denied")}>
                Reject analytics
              </button>
            </div>
          </aside>,
          document.body,
        )}
    </>
  );
}
