import { Wordmark } from '@/components/brand/Wordmark';

const UPDATED = '16 December 2026';

const sections: { title: string; body: string[] }[] = [
  {
    title: 'Who we are',
    body: [
      'Learniverse is a learning and placement-preparation platform for students of Hyderabad Institute of Technology and Management (HITAM). It is run for the college\'s placement cell.',
    ],
  },
  {
    title: 'What we collect',
    body: [
      'When you sign in with Google we receive your name, your @hitam.org email address and your profile picture. We do not receive your Google password or any other Google data.',
      'From your college email or roll number we work out your roll number, branch and year of study.',
      'While you use Learniverse we store your progress: lessons opened, practice answers, code you run, test and interview results, and your study plan.',
      'During a proctored placement test we record events such as tab switches and whether a camera is available, so the test stays fair.',
    ],
  },
  {
    title: 'Why we use it',
    body: [
      'To sign you in and keep your session secure.',
      'To show your progress, plans and results back to you.',
      'To let placement-cell administrators run tests, review results and support students.',
    ],
  },
  {
    title: 'Who can see it',
    body: [
      'You can see your own data. Authorized HITAM placement-cell administrators can see student results and progress.',
      'We do not sell your data and we do not share it with advertisers.',
    ],
  },
  {
    title: 'How long we keep it',
    body: [
      'We keep your data while you are a HITAM student using Learniverse. You can ask the placement cell to correct or delete it.',
    ],
  },
  {
    title: 'Cookies',
    body: [
      'We use only the cookies needed to keep you signed in securely. We do not use advertising or tracking cookies.',
    ],
  },
  {
    title: 'Contact',
    body: [
      'For questions about your data, or to ask for it to be corrected or deleted, contact the HITAM placement cell (CDC).',
    ],
  },
];

/** Public privacy policy. It is reachable without signing in, as Google sign-in requires. */
const PrivacyPage = () => (
  <main className="min-h-screen bg-white px-5 py-12 sm:py-16">
    <article className="mx-auto max-w-2xl">
      <a href="/" aria-label="Learniverse home"><Wordmark /></a>
      <h1 className="mt-10 font-display text-4xl font-semibold tracking-[-0.02em] text-ink-950">Privacy policy</h1>
      <p className="mt-2 text-sm text-ink-600">Last updated {UPDATED}</p>
      {sections.map(section => (
        <section key={section.title} className="mt-8">
          <h2 className="font-heading text-xl font-semibold text-ink-950">{section.title}</h2>
          {section.body.map(text => (
            <p key={text} className="mt-2 leading-relaxed text-ink-700">{text}</p>
          ))}
        </section>
      ))}
    </article>
  </main>
);

export default PrivacyPage;
