import { LegalPage, supportEmail } from "@/components/LegalPage";

export const metadata = { title: "Privacy policy | Marketing Intelligence", description: "What data Marketing Intelligence collects, how it is used and stored, and how to delete it.", robots: { index: true, follow: true } };

export default function PrivacyPage() {
  const email = supportEmail();
  return (
    <LegalPage title="Privacy policy" updated="January 1, 2027">
      <p>
        Marketing Intelligence (“we”, “the platform”) helps businesses see their marketing numbers in one place. This policy explains what data we
        collect, how we use it and the choices you have.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li><strong>Your account:</strong> your email address and a password (stored by our authentication provider, never in plain text).</li>
        <li><strong>Your companies:</strong> the names, websites, time zones and settings you enter.</li>
        <li><strong>Data from sources you connect:</strong> reporting data you choose to load, for example daily sessions and events from Google Analytics,
          clicks and impressions from Google Search Console and Bing Webmaster Tools, behaviour statistics from Microsoft Clarity, payments from Stripe,
          and campaign statistics from advertising platforms. Reports only read this data. The platform publishes a post or creates an ad in your account only when
          you ask it to.</li>
        <li><strong>Requests from your customers:</strong> if you use the “Requests and calls” section, the name, phone number, email and message of people who
          send your request form, fill in a form in your Facebook or Instagram ad, or contact you through the call service or Google Local Services ads you
          connected. We keep them for you, only to show them to you and the people you invite and to notify you; you can erase any of them at any time.</li>
        <li><strong>Sign-in authorizations:</strong> when you connect a source, we store the authorization it gives us (for example a Google refresh token
          or an API key), encrypted, only to load your data on schedule.</li>
        <li><strong>Files you upload</strong> (CSV) and basic technical logs needed to run and secure the service.</li>
      </ul>

      <h2>How we use it</h2>
      <ul>
        <li>To load, store and show your reports and dashboards, and to update them automatically every day.</li>
        <li>To keep the service secure, fix errors and prevent abuse.</li>
        <li>We do <strong>not</strong> sell your data, use it for advertising, or share it with other customers.</li>
      </ul>

      <h2>Google user data</h2>
      <p>
        To load your reports the platform asks Google for read-only access (Google Analytics: <code>analytics.readonly</code>; Search Console:{" "}
        <code>webmasters.readonly</code>). Only if you turn on “Full data” for a Google Analytics property does it ask for additional permission to link that
        property to a BigQuery export and to grant the platform’s service account access to it; it uses that permission only for this link.
        Marketing Intelligence’s use and transfer of information received from Google APIs adheres to the{" "}
        <a className="underline" href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">
          Google API Services User Data Policy
        </a>
        , including the Limited Use requirements. Google data is used only to show your own reports to you and the people you invite; it is not used to
        train AI models, not transferred to others except as needed to provide the service, and not read by people except with your permission, for
        security, or as required by law.
      </p>

      <h2>Who can see your data</h2>
      <ul>
        <li>You, and the people you invite to a company (as Viewer or Editor) — only the companies you choose.</li>
        <li>Service providers that host and run the platform for us (hosting, database and analytics storage), under their own security commitments.</li>
      </ul>

      <h2>Storage and security</h2>
      <p>
        Data is stored with our hosting and database providers. Authorizations and keys are encrypted. Each company’s analytics data is kept in its own
        separate data space.
      </p>

      <h2>Your choices</h2>
      <ul>
        <li><strong>Disconnect a source</strong> at any time on its connector page; the stored authorization is deleted. You can also revoke access in the
          source itself (for Google: myaccount.google.com → Security → Third-party connections).</li>
        <li><strong>Delete a connector or a company</strong> to delete its imported data.</li>
        <li>Ask us to delete your account and all its data using the contact below.</li>
      </ul>

      <h2>Contact</h2>
      <p>{email ? <>Questions or requests: <a className="underline" href={`mailto:${email}`}>{email}</a>.</> : <>Questions or requests: use the contact address shown on the sign-in screen of the platform.</>}</p>

      <h2>Changes</h2>
      <p>We will update this page when the policy changes and change the date above.</p>
    </LegalPage>
  );
}
