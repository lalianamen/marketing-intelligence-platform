import { LegalPage, supportEmail } from "@/components/LegalPage";

export const metadata = { title: "Terms of service | Marketing Intelligence", description: "Terms for using the Marketing Intelligence platform.", robots: { index: true, follow: true } };

export default function TermsPage() {
  const email = supportEmail();
  return (
    <LegalPage title="Terms of service" updated="December 6, 2026">
      <p>By creating an account or using Marketing Intelligence (“the service”) you agree to these terms.</p>

      <h2>The service</h2>
      <p>
        The service collects marketing and business data from sources you connect or files you upload, and shows it as reports. It is provided in early
        access: features may change, and numbers depend on what each source provides.
      </p>

      <h2>Your account and data</h2>
      <ul>
        <li>Keep your sign-in safe; you are responsible for activity in your account.</li>
        <li>Connect only accounts and upload only data you are allowed to use.</li>
        <li>Your data stays yours. You give us permission to process it only to provide the service to you, as described in the{" "}
          <a className="underline" href="/privacy">privacy policy</a>.</li>
        <li>People you invite see only the companies you choose and act under these terms.</li>
      </ul>

      <h2>Acceptable use</h2>
      <p>Do not misuse the service: no attempts to access other customers’ data, to break security, or to overload the service.</p>

      <h2>Third-party services</h2>
      <p>Connected sources (Google, Microsoft, Stripe, Meta and others) are governed by their own terms. You can disconnect them at any time.</p>

      <h2>No warranty and liability</h2>
      <p>
        The service is provided “as is”. We work to keep numbers correct and the service available, but we do not guarantee it, and we are not liable for
        business decisions made from the reports, to the extent the law allows.
      </p>

      <h2>Ending</h2>
      <p>You can stop using the service and delete your companies at any time. We may suspend accounts that break these terms.</p>

      <h2>Contact</h2>
      <p>{email ? <a className="underline" href={`mailto:${email}`}>{email}</a> : <>See the contact on the <a className="underline" href="/privacy">privacy policy</a> page.</>}</p>
    </LegalPage>
  );
}
