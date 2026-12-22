import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage } from '@/components/legal/legal-page';
import { isAlertsFormLive } from '@/lib/alerts/live';
import { getCatalogueSource } from '@/lib/catalogue';

export const metadata: Metadata = {
  title: 'About GrabYourPerks',
  description:
    'What GrabYourPerks is, how we look at offers and how to get the most from the site.',
  robots: { index: false },
};

/**
 * Rendered per request: two server-only switches change what is true here (CATALOGUE_SOURCE decides whether the
 * listings are samples, ALERTS_FORM_LIVE whether the alerts form works), and both are read when the server
 * runs, not when it is built.
 */
export const dynamic = 'force-dynamic';

const STEPS = [
  {
    title: 'Find something you like',
    detail: 'Browse by category or search for a brand. Each listing says what the offer is.',
  },
  {
    title: 'Read the terms first',
    detail:
      'Check the listed eligibility, postage, card requirements and dates. If a detail is missing, check with the brand before you claim.',
  },
  {
    title: 'Claim it on the brand’s site',
    detail:
      'You finish the claim with the brand itself. GrabYourPerks does not collect your claim details.',
  },
];

export default async function AboutPage() {
  const sampleListings = (await getCatalogueSource()) === 'fixture';
  const alertsLive = isAlertsFormLive();

  return (
    <LegalPage
      title="About GrabYourPerks"
      summary="GrabYourPerks is a small UK guide to freebies, samples, trials and offers worth a look."
    >
      <h2>What GrabYourPerks is</h2>
      <p>
        Browse free samples, free trials, cashback, vouchers and competitions for UK shoppers. The
        brand runs the offer; GrabYourPerks helps you find it and understand the terms.
      </p>
      <h2>Not everything is free</h2>
      <p>
        Each listing says which kind of offer it is. A free sample may have postage to pay. A free
        trial may ask for a card and start charging when it ends. Cashback and vouchers are not
        free: you spend money first or get a discount. A competition is an entry, not a prize.
      </p>
      <h2>What to check before you claim</h2>
      <p>
        {sampleListings &&
          'This is a design preview with sample listings, not offers you can claim. '}
        Look for the offer type, eligibility and any stated costs. Availability can change without
        notice, so always read the brand&apos;s terms before you claim.
      </p>
      <h2 id="how-it-works">How it works</h2>
      <ol>
        {STEPS.map((step) => (
          <li key={step.title}>
            <strong>{step.title}.</strong> {step.detail}
          </li>
        ))}
      </ol>
      <h2>How GrabYourPerks is funded</h2>
      <p>
        Some links may earn GrabYourPerks a commission and are marked &ldquo;Ad&rdquo;. Sponsored
        listings are labelled separately. Read the{' '}
        <Link href="/affiliate-disclosure">affiliate disclosure</Link> for details.
      </p>
      <h2>Keeping in touch</h2>
      <p>
        {alertsLive ? (
          <>
            You can sign up for email alerts with the <Link href="/alerts">alerts form</Link>. We
            email a confirmation link first, and nothing starts until you open it.
          </>
        ) : (
          <>
            Email alerts are not open yet. The <Link href="/alerts">alerts page</Link> says so, and
            nothing can be entered or saved there until they launch.
          </>
        )}{' '}
        The <Link href="/contact">contact page</Link> shows the current support status.
      </p>
    </LegalPage>
  );
}
