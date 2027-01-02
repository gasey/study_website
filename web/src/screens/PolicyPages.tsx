import { Link, useParams } from 'react-router-dom'

const support = 'hruaitluangasailo20@gmail.com'
const contactAddress = 'A/77, Chanmari, Aizawl, Mizoram, India'
const effectiveDate = '14 December 2026'

const copy: Record<string, { title: string; sections: { heading: string; text: string }[] }> = {
  about: {
    title: 'About Finna',
    sections: [
      {
        heading: 'Independent exam preparation platform',
        text: 'Finna (web at study.hawayu.in and Android apps in.hawayu.finna.app / in.hawayu.finna) provides MPSC Mizoram, SSC, and competitive exam past papers, practice questions, FSRS spaced revision, study guides, and mock tests. Answer labels clearly distinguish official keys, verified answers, and worked solutions. Study progress does not guarantee an examination result.',
      },
      {
        heading: 'Non-government disclaimer',
        text: 'Finna is an independent educational platform operated by Hruaitluanga, trading as Finna. Finna is not affiliated with, endorsed by, or representing the Mizoram Public Service Commission (MPSC) or any government entity. Past question papers and official syllabi are compiled from publicly available releases on mpsc.mizoram.gov.in.',
      },
      {
        heading: 'Operator',
        text: 'Finna is operated by Hruaitluanga, an individual trading as Finna. Contact address: ' + contactAddress + '.',
      },
    ],
  },
  contact: {
    title: 'Contact Finna',
    sections: [
      {
        heading: 'Operator and address',
        text: 'Hruaitluanga, trading as Finna. ' + contactAddress + '.',
      },
      {
        heading: 'Account, privacy, and support questions',
        text: 'Email ' + support + '. For account or subscription queries, include your account email and relevant reference. Never send passwords, one-time codes, or full payment card details.',
      },
      {
        heading: 'Privacy & data deletion requests',
        text: 'Signed-in users can manage sessions, export data, or request account closure directly at study.hawayu.in/account/privacy, or by emailing ' + support + '.',
      },
    ],
  },
  terms: {
    title: 'Terms of Use',
    sections: [
      {
        heading: 'Using the service',
        text: 'Finna is operated by Hruaitluanga, an individual trading as Finna. Keep account credentials private and use an email address you can access. Use study material with its displayed source and answer limitations. Share only material you have permission to share, and follow community guidelines.',
      },
      {
        heading: 'Accounts and age eligibility',
        text: 'Finna is intended for adults aged 18 or over preparing for competitive examinations. Do not register or use account features if you are under 18.',
      },
      {
        heading: 'Free and Pro access',
        text: 'Core study features are free. Any future paid Pro plans will clearly display pricing, billing terms, and applicable taxes before purchase.',
      },
      {
        heading: 'Questions and changes',
        text: 'Contact ' + support + ' about service or account issues. Material updates to these terms will display an updated effective date.',
      },
    ],
  },
  privacy: {
    title: 'Privacy Policy',
    sections: [
      {
        heading: '1. Who we are',
        text: 'This Privacy Policy applies to Finna — MPSC & Competitive Exam Prep (Android packages: in.hawayu.finna.app and in.hawayu.finna) and the Finna web platform (https://study.hawayu.in), operated by Hruaitluanga, trading as Finna.\n\nContact email: ' + support + '\nAddress: ' + contactAddress + '\nEffective Date: ' + effectiveDate,
      },
      {
        heading: '2. Information we collect',
        text: 'You can browse and practise many features on Finna without creating an account. If you create an account or use synced features, we collect only the information needed to provide the service:\n• Account information: email address, display handle, optional profile details, and securely hashed password (or Google Sign-In identifier).\n• Study & revision data: answered questions, mock test scores, FSRS spaced-repetition schedules, saved exams, focus subjects, Personal Vault saved/crafted questions, and study notes/calendar entries.\n• Device & app data: session cookies or secure auth tokens, local app preferences (theme, target exam, reading bookmarks), and optional local study reminder settings.\n• First-party product analytics: page views, study session timing, core web performance metrics, and an anonymous browser/device identifier to measure performance and reliability — with zero third-party ad tracking.\n• Community content: posts, comments, or shared test packs that you explicitly choose to publish.',
      },
      {
        heading: '3. How we use your information',
        text: 'We use your data strictly to:\n• Authenticate your account and sync your study progress across web and Android.\n• Schedule adaptive FSRS spaced-repetition reviews and track exam readiness.\n• Send essential account verification, security alerts, or optional review reminders that you opt into.\n• Maintain platform reliability, prevent abuse, and improve question accuracy.\n\nWe do NOT sell your personal data, and we do NOT serve third-party advertising or cross-app ad tracking.',
      },
      {
        heading: '4. Third-party services',
        text: 'Finna relies on a small set of trusted infrastructure providers to operate:\n• Oracle Cloud Infrastructure (API and PostgreSQL database hosting).\n• Google Sign-In (optional authentication) and Google Fonts.\n• Resend (transactional account verification, password recovery, and opted-in review emails).\n• OpenStreetMap tiles (loaded only when viewing interactive Atlas maps).\n\nEach provider receives only the minimum technical data required to fulfill its specific function.',
      },
      {
        heading: '5. Data security',
        text: 'All data transmitted between the Finna app/website and our servers is encrypted in transit using HTTPS/TLS. Passwords are stored using strong cryptographic hashing, and session tokens are stored securely on-device.',
      },
      {
        heading: '6. Data retention and account deletion',
        text: 'We retain your study data for as long as your account remains active so your revision history and progress stay intact.\n\nYou may export your data or delete your account at any time:\n• In-app / Web: Sign in and open Account → Privacy & Security (https://study.hawayu.in/account/privacy) to revoke sessions, export data, or close your account.\n• By email: Send a deletion request from your registered email address to ' + support + ' with the subject "Account Deletion Request".\n\nUpon account closure, your credentials, email, profile identifiers, and private study records are removed or anonymized, and active sessions are immediately revoked. Automated infrastructure backups age out on their normal retention cycle.',
      },
      {
        heading: '7. Children’s privacy (18+)',
        text: 'Finna is designed for adults aged 18 and over preparing for competitive government examinations. We do not knowingly collect personal information from children under 18. If you believe a minor has provided personal data, please email ' + support + ' so we can promptly delete it.',
      },
      {
        heading: '8. Independent educational disclaimer',
        text: 'Finna is an independent study application and is not affiliated with, endorsed by, or representing the Mizoram Public Service Commission (MPSC) or any government agency. Publicly available past question papers and syllabi are sourced from mpsc.mizoram.gov.in for educational practice.',
      },
      {
        heading: '9. Changes to this policy',
        text: 'We may update this Privacy Policy as Finna evolves. Any material changes will be reflected on this page with an updated effective date. For any privacy questions, contact ' + support + '.',
      },
    ],
  },
  'delete-data': {
    title: 'Finna – Delete your account or data',
    sections: [
      {
        heading: 'How to request deletion (Finna app and study.hawayu.in)',
        text: 'Option 1 (in the app or website): Sign in to Finna → Account → Privacy & Security (study.hawayu.in/account/privacy). Choose "Review data erasure" to delete some of your data, or choose account closure to delete your account and its data.\n\nOption 2 (email, no sign-in needed): Send an email from your registered address to ' + support + ' with the subject "Finna Data Deletion Request". Say whether you want your whole account deleted or only specific data (for example community posts or study history).',
      },
      {
        heading: 'Data that is deleted',
        text: '• Account credentials, email address and profile details (name, avatar).\n• Study progress, revision history, bookmarks, notes and practice activity.\n• Community posts and comments, which are removed or anonymised.\n• Active sessions, which are revoked immediately.',
      },
      {
        heading: 'Data that may be kept, and for how long',
        text: '• Payment and tax records, if you ever buy a paid plan: kept as required by Indian law (generally up to 8 years).\n• Security, abuse-prevention and moderation records needed to protect other users: kept for a limited period.\n• Encrypted backups: your data ages out of backups on their normal cycle, within 90 days of deletion.',
      },
      {
        heading: 'How long it takes',
        text: 'We aim to complete verified deletion requests within 30 days. We may ask you to confirm your identity from your registered email address.',
      },
    ],
  },
  refunds: {
    title: 'Cancellation and Refunds',
    sections: [
      {
        heading: 'Current availability',
        text: 'Paid plans are not currently sold through Finna. Core study features are free to use.',
      },
      {
        heading: 'Seven-day refund window',
        text: 'When paid subscriptions are offered, you may request a refund within seven days of a charge by emailing ' + support + ' with your account email and payment reference.',
      },
    ],
  },
}

export default function PolicyPages() {
  const { page = 'about' } = useParams()
  const data = copy[page]
  return (
    <main className="mx-auto max-w-[760px] px-4 pb-24 pt-10">
      <div className="font-mono text-xs uppercase tracking-wide text-muted">
        Finna · Effective {effectiveDate}
      </div>
      <h1 className="mt-2 font-display text-3xl">{data?.title || 'Policy not found'}</h1>
      <nav aria-label="Policy pages" className="mt-4 flex flex-wrap gap-x-4 text-sm">
        {Object.entries(copy).map(([key, item]) => (
          <Link
            key={key}
            to={'/policies/' + key}
            className="inline-flex min-h-11 items-center text-link underline"
          >
            {item.title}
          </Link>
        ))}
      </nav>
      {data?.sections.map((section) => (
        <section key={section.heading} className="mt-6">
          <h2 className="font-display text-xl">{section.heading}</h2>
          <p className="mt-2 whitespace-pre-line text-base leading-relaxed text-secondary">
            {section.text}
          </p>
        </section>
      ))}
      <Link
        to="/account/privacy"
        className="mt-8 inline-flex min-h-11 items-center text-sm font-semibold text-link underline"
      >
        Manage account privacy &amp; deletion →
      </Link>
    </main>
  )
}
