import type { PublicBrand } from "@/server/settings";
import { privacyHref } from "@/lib/legal";
import { analyticsConfig } from "@/server/analytics";
import { AnalyticsPreferences } from "./analytics-preferences";
import { Brand } from "./brand";
import { HomeLink } from "./home-link";
import { SocialLinks } from "./social-links";

export function SiteFooter({
  brand,
  home = false,
}: {
  brand: PublicBrand;
  home?: boolean;
}) {
  const analytics = analyticsConfig();
  const privacyUrl = privacyHref(brand.privacyUrl);
  return (
    <footer className="site-footer">
      <div className="wrap footer-inner">
        <div>
          <Brand brand={brand} footer />
          <SocialLinks links={brand.socialLinks} />
          <p>Practical AI automation. Built around your business.</p>
        </div>
        <div>
          <p>
            Illustrative workflows. Every engagement starts with an assessment.
          </p>
          <nav className="legal-links" aria-label="Legal information">
            <a href="/enquiry-follow-up-automation">
              Enquiry &amp; follow-up service
            </a>
            <a href={privacyUrl}>Privacy Policy</a>
            <a href="/terms">Website Terms</a>
            {analytics && (
              <AnalyticsPreferences measurementId={analytics.measurementId} privacyUrl={privacyUrl} />
            )}
          </nav>
        </div>
        <HomeLink className="back-to-top">
          {home ? "Back to top ↑" : "Back to website"}
        </HomeLink>
      </div>
    </footer>
  );
}
