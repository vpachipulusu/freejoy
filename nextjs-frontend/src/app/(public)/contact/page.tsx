import Link from 'next/link';
import { LegalPage } from '@/components/legal/legal-page';

export const metadata = {
  title: 'Contact Us',
  description: 'GrabYourPerks contact and support availability.',
  robots: { index: false },
};

export default async function ContactPage({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string }>;
}) {
  const { plan } = await searchParams;
  const selectedPlan = typeof plan === 'string' ? plan : '';

  return (
    <LegalPage
      title="Contact Us"
      summary="Support is not open yet. This page does not collect or send messages."
    >
      {selectedPlan && (
        <p>Interested in the {selectedPlan.charAt(0).toUpperCase() + selectedPlan.slice(1)} plan</p>
      )}
      <h2>Questions about an offer</h2>
      <p>
        For claims, codes, delivery or cancellations, use the support details on the brand&apos;s
        website.
      </p>
      <h2>Who runs GrabYourPerks</h2>
      <p>Verified operator details and a support email are not published here yet.</p>
      <h2>Retailers and brands</h2>
      <p>
        See <Link href="/partners">how brand listings work</Link>.
      </p>
      <p>
        <Link href="/freebies">Back to offers</Link>
      </p>
    </LegalPage>
  );
}
