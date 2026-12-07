import { useEffect } from "react";
import { Link } from "wouter";
import { LogoFull } from "@/components/Logo";

const UPDATED = "7 December 2026";

export default function Privacy() {
  useEffect(() => {
    document.title = "Privacy notice | myCMMS";
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <header className="px-6 lg:px-14 h-20 flex items-center border-b">
        <a href="/" className="flex items-center" aria-label="myCMMS home">
          <LogoFull className="text-2xl" />
        </a>
      </header>

      <main className="flex-1 px-6 lg:px-14 py-12">
        <article className="max-w-3xl mx-auto space-y-6 text-[15px] leading-relaxed">
          <h1 className="text-3xl font-bold tracking-tight">Privacy notice</h1>
          <p className="text-muted-foreground">Last updated {UPDATED}</p>

          <section className="space-y-2">
            <h2 className="text-xl font-semibold">Who we are</h2>
            <p>
              This notice covers the myCMMS website at mycmms.co.uk. myCMMS is responsible for the
              personal information described here. You can contact us at{" "}
              <a className="text-primary hover:underline" href="mailto:info@mycmms.co.uk">info@mycmms.co.uk</a>.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-xl font-semibold">Waiting list</h2>
            <p>
              When you join the waiting list we collect your name, work email and company, and any
              job title, company size, phone number and message you choose to give us, plus whether
              you asked for early access.
            </p>
            <p>
              We use this only to tell you about the myCMMS release, to offer early access if you
              asked for it, and to understand what maintenance teams need. We rely on your consent,
              which you give by ticking the box on the form. We do not sell your details or share
              them for anyone else's marketing.
            </p>
            <p>
              We keep waiting list details until 12 months after the full release, or until you ask
              us to remove them, whichever is sooner. To be removed, email{" "}
              <a className="text-primary hover:underline" href="mailto:info@mycmms.co.uk">info@mycmms.co.uk</a>{" "}
              or reply to any email we send you.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-xl font-semibold">Who helps us run the service</h2>
            <ul className="list-disc pl-6 space-y-1">
              <li><strong>IONOS</strong> hosts the website and its database on a server we run.</li>
              <li>
                <strong>Resend</strong> delivers our emails, including the notification we receive
                when you join the waiting list. Resend may process data in the United States under
                appropriate safeguards.
              </li>
              <li><strong>Google Fonts</strong> supplies the website's fonts, so your browser connects to Google when the page loads.</li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-xl font-semibold">Cookies</h2>
            <p>
              The public pages set no tracking or advertising cookies. If you sign in to myCMMS, we set
              one strictly necessary cookie to keep you signed in.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-xl font-semibold">Your rights</h2>
            <p>
              You can ask to see, correct or delete the information we hold about you, withdraw your
              consent at any time, or object to how we use it. Email{" "}
              <a className="text-primary hover:underline" href="mailto:info@mycmms.co.uk">info@mycmms.co.uk</a>.
              If you are unhappy with how we handle your information, you can complain to the
              Information Commissioner's Office at{" "}
              <a className="text-primary hover:underline" href="https://ico.org.uk/make-a-complaint/" rel="noopener noreferrer" target="_blank">ico.org.uk</a>.
            </p>
          </section>

          <p className="pt-4">
            <Link href="/" className="text-primary hover:underline">← Back to myCMMS</Link>
          </p>
        </article>
      </main>
    </div>
  );
}
