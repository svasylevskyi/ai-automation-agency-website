# Google Analytics for Get Automated

The public site measures visits and which channels lead to a newly saved enquiry. Collection starts disabled. The home, service, privacy and terms pages share one consent control. The admin inbox holds the complete enquiry count. Analytics covers visitors who accept and whose browser permits the tag.

## 1. Set up a business account and two properties

1. Sign in with the agency’s Google Workspace account at [Google Analytics](https://analytics.google.com/). Choose **Start measuring** on the welcome screen or **Admin → Create → Account**. Name the account **Get Automated**. Choose **Poland** for the applicable terms and review the data processing terms. For this setup, leave optional account data sharing off.
2. Create the first Standard GA4 property, **Get Automated – Test**. Use **Poland / Warsaw** reporting time and **PLN**. For the business profile, select the closest industry, the small-business size, and **Generate leads** if the wizard asks for objectives.
3. Choose **Web** for the platform. For a test site, use its URL. If testing only on localhost, use the canonical website URL `https://get-automated.ai` in the wizard and name the stream **Website – Test**. The measurement ID installed in your local app determines the destination. Turn **Enhanced measurement** off and create the stream.
4. In the same account, choose **Admin → Create → Property**. Repeat for **Get Automated – Production**, with the canonical HTTPS URL and stream name **Website – Production**. Close the tag installation instructions. The website integration loads the tag when a visitor accepts.
5. Apply the following settings to **both** properties. Use the account/property selector to check the property name before each group of changes.

[Google’s account, property and stream setup](https://support.google.com/analytics/answer/14183469) · [Google Analytics terms for Poland](https://marketingplatform.google.com/about/analytics/terms/pl/)

| Google Analytics Admin screen | Setting |
| --- | --- |
| Data collection and modification → Data streams → your web stream | Confirm **Enhanced measurement** is off, including automatic form and history tracking. Under **Redact data**, keep email redaction enabled. |
| Data collection and modification → Data collection | Leave **Google signals** and **User-provided data collection** off. Leave ads personalisation disabled wherever offered. Leave Google Ads unlinked under **Product links**. The application denies all three advertising consent signals. |
| Data collection and modification → Data retention | Choose **2 months** for event/user data where displayed. Turn **Reset user data on new activity** off and save. This setting governs detailed user/event data. Standard aggregated reports have separate retention. |
| Data display → Events | If `generate_lead` appears in **Recent events**, click its star. Otherwise use **+ Create event**, enter `generate_lead`, choose **Create with code** if prompted, and turn on **Mark as key event**. Select **Once per event** and leave the default monetary value unset. The server supplies this event. |
| Data display → Custom definitions → Custom dimensions → Create custom dimension | Set **Dimension name** to `Enquiry route`, **Scope** to `Event` and **Event parameter** to `enquiry_route`. Type the parameter if the selector has no suggestions yet. Save. The website sends `process_review`, `custom_automation` or `general` for the home form. |

[Retention](https://support.google.com/analytics/answer/7667196) · [Key events](https://support.google.com/analytics/answer/13128484) · [Event-scoped dimensions](https://support.google.com/analytics/answer/14239696) · [Google signals and advertising controls](https://support.google.com/analytics/answer/17016975)

## 2. Get the two values for each environment

In **Admin → Data collection and modification → Data streams**, open the relevant web stream. Copy its **Measurement ID**, beginning with `G-`. In the same stream open **Measurement Protocol API secrets**, review any acknowledgement shown, and choose **Create**. Use a descriptive nickname such as `website-test` or `website-production`. Copy the **Secret value** into your password manager alongside that stream’s ID.

The browser receives only the measurement ID. The API secret belongs in the corresponding server environment file. Keep secrets out of Git, browser code, screenshots and chat. [Google’s Measurement Protocol instructions](https://developers.google.com/analytics/devguides/collection/protocol/ga4/sending-events)

## 3. Verify using the test property

On a local checkout of this branch, follow the [local setup](windows-local-setup.md). Add these entries to `.env.local`, replacing the example values with the **test** stream credentials. Restart `npm run dev`. Use the local test database and Mailpit for synthetic enquiries.

```dotenv
GA4_ENABLED=true
GA4_MEASUREMENT_ID=G-YOURTESTID
GA4_API_SECRET=your-test-stream-secret
```

1. Open a fresh private window. In Developer Tools, inspect **Network** and **Application → Cookies**. Before choosing, then after **Reject analytics**, expect zero requests to Google Analytics or Google Tag Manager and no `_ga` cookies. A first-party `ga_consent_v1` cookie remembers the decision after a choice. Confirm the form still submits.
2. Open **Cookie settings → Accept analytics**. Visit the service and legal pages. Look for each actual page once in **Reports → Realtime**. In-page anchor changes should not add page views. A local test blocker may need to be paused for this positive test. DebugView can help inspect browser events when debug mode is enabled. [Verification reports](https://support.google.com/analytics/answer/9333790)
3. Submit a synthetic process review, a custom automation request and a home-page enquiry, once each. Confirm three new inbox records and three `generate_lead` events with the matching `enquiry_route` in Realtime. A page refresh, duplicate submission or validation error should add no lead event. The server reuses the consenting browser’s GA client and session identifiers for attribution. It sends no enquiry or prospect ID, contact details, answers or free text.
4. Withdraw via **Cookie settings → Reject analytics**. Verify that `_ga` and the stream cookie are removed on this website, further page visits add no events and the enquiry form still works. Check `/admin/login` and a signed-in admin page for absence of the tag. A GA outage or blocked tag may undercount consented visits and leads. Enquiries still go to the inbox.

## 4. Publish the privacy wording and enable production

Merge the reviewed PR, then run **GitHub Actions → Deploy website to Hetzner → Run workflow → main** with `GA4_ENABLED=false`. Under **Admin → Legal docs → Privacy Policy**, apply the edits below to your saved copy, review the resolved preview and save. If **Agency identity** links to an external policy, update that published destination as well. Keep the existing placeholders and any business-specific edits. The release leaves saved policies under owner control.

### Privacy Policy edits for activation

**Section 4.** Replace the paragraph beginning “The public website does not currently use advertising trackers or analytics cookies” with these paragraphs.

> We ask whether we may use Google Analytics on our public pages to understand which pages and marketing campaigns bring visitors here and lead to enquiries. Before you accept, browsing and sending an enquiry work without analytics. After you choose, a first-party preference cookie (ga_consent_v1) remembers your answer for up to 180 days.
>
> If you accept, Google Analytics uses first-party cookies (_ga and a stream-specific _ga_ cookie) with a configured lifetime of up to 180 days. It receives browser and session identifiers, device and browser information, public page visits, referring sites, approved campaign labels and, when a new enquiry is saved, its broad category. Google receives technical connection information when the browser contacts it. We exclude the private owner area and the details you enter in forms. We use these measurements for site and campaign reporting. Advertising features are disabled.
>
> Necessary authentication cookies support the private owner area. Sessions last up to 12 hours and may renew during use. The assessment works without analytics cookies. External sites you visit have their own cookie notices.

**Section 5.** Replace the sentence beginning “If we later introduce processing that relies on consent” with the following.

> Optional website analytics relies on your consent under Article 6(1)(a) GDPR. You can withdraw at any time using Cookie settings in the footer and selecting Reject analytics. This stops further collection on this browser and clears our analytics cookies. Withdrawal leaves earlier lawful processing unaffected.

**Section 6.** Add a supplier entry for the Polish Analytics agreement.

> Google Ireland Limited provides Google Analytics for public website measurement. Analytics receives the information described in section 4 when you accept analytics cookies.

**Section 7.** Add this paragraph after the existing transfer details.

> Google may process analytics data outside the EEA, including in the United States. Google’s data processing terms describe its subprocessors and applicable transfer safeguards, including European Commission Standard Contractual Clauses where applicable. You can request details of the safeguards using our privacy contact.

**Section 8.** Add this retention entry.

> We configure Google Analytics to retain detailed user and event data for two months, with the reset on new activity disabled. Standard aggregated reports can remain available longer. Browser cookie lifetimes and enquiry record retention are described separately.

**Section 10, final paragraph.** In the sentence beginning “Adding analytics, scheduling, CRM integrations”, replace “Adding analytics” with “Expanding analytics”. Keep the existing procedure for reviewing future changes. Record Google Analytics, the purposes, consent and the configured retention in your own processing records. [Google’s processor terms](https://business.safety.google/adsprocessorterms/) · [GDPR](https://eur-lex.europa.eu/eli/reg/2016/679/oj)

After the notice is public, edit the existing `/etc/agency/site.env` with `sudoedit`. Set `GA4_MEASUREMENT_ID` and `GA4_API_SECRET` to the **production** stream pair and set `GA4_ENABLED=true`. Keep the file’s existing ownership and permissions. Then run:

```bash
sudo systemctl restart agency-web
sudo systemctl is-active agency-web
curl -fsS https://get-automated.ai/api/health
```

Use a fresh private window to confirm the consent banner and one consented production visit in Realtime. The flag is read at runtime. To pause collection, set `GA4_ENABLED=false` and restart the service. Newly loaded pages will omit the tag and consent controls, and the server stops sending lead events immediately. A browser tab opened before the restart needs a reload to pick up the change.

## 5. Compare campaign results

Use the same tags across LinkedIn posts and change the content label for your personal or company page. For example:

```text
https://get-automated.ai/enquiry-follow-up-automation?utm_source=linkedin&utm_medium=organic_social&utm_campaign=ai_in_business&utm_content=part_1_personal
```

The site accepts the campaign names `ai_in_business` and `enquiry_follow_up`. Content labels include `personal`, `company`, and numbered `part`, `post` or `article` labels such as `part_1_company`. Add future public labels in `src/lib/browser-analytics.ts` before using them.

Start with **Reports → Acquisition → Traffic acquisition**, choose **Session source / medium**, and select `generate_lead` in the key-events column. In **Explore**, use **Session campaign** or **Session manual ad content** with event count filtered to `generate_lead` to compare posts. Add **Enquiry route** once the custom dimension has processed. Allow 24–48 hours for ordinary reporting and new dimensions. [Campaign dimensions](https://support.google.com/analytics/answer/11242870)
