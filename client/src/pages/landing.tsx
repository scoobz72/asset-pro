import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { LogoFull } from "@/components/Logo";
import {
  CalendarClock, Wrench, QrCode, Boxes, ShoppingCart, Smartphone, BarChart3, FileSpreadsheet,
  CheckCircle2, ArrowRight, Send, ShieldCheck, Rocket,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Link } from "wouter";
import { apiRequest } from "@/lib/queryClient";
import { LOWEST_PRICE, planInterestMessage } from "@/lib/plans";

export const LAUNCH_YEAR = 2027;
const PAGE_TITLE = "CMMSHub – CMMS Software for Maintenance Teams | Join the 2027 Waiting List";

const features = [
  {
    icon: CalendarClock,
    title: "Planned preventive maintenance (PPM)",
    text: "Build PPM templates with steps and sign-offs, schedule them against assets, and see everything due on one calendar.",
  },
  {
    icon: Wrench,
    title: "Breakdowns and work orders",
    text: "Log breakdowns in seconds, assign engineers, record labour, notes and parts used, and close jobs with a full history.",
  },
  {
    icon: QrCode,
    title: "Asset register",
    text: "Sites, areas, lines and assets with make, model, serial number and criticality. Scan an asset's QR label to see its history.",
  },
  {
    icon: Boxes,
    title: "Stores and spare parts",
    text: "Store rooms and bin locations, minimum stock levels, FIFO stock valuation, stock takes and a full movement ledger.",
  },
  {
    icon: ShoppingCart,
    title: "Purchasing",
    text: "Purchase orders with approval limits, goods receipt against PO lines, reorder suggestions and multi-currency suppliers.",
  },
  {
    icon: Smartphone,
    title: "Mobile app for engineers",
    text: "Engineers see today's jobs, run job timers and scan assets from their phone, with notifications when work is assigned.",
  },
  {
    icon: BarChart3,
    title: "Reports and KPIs",
    text: "MTBF, MTTR, engineer utilisation, job completion and stock value, worked out from your real maintenance records.",
  },
  {
    icon: FileSpreadsheet,
    title: "Excel import",
    text: "Bring your existing assets, spares, suppliers and locations across from spreadsheets, checked row by row before import.",
  },
];

export const faqs = [
  {
    q: "What is a CMMS?",
    a: "A CMMS (computerised maintenance management system) is software that maintenance teams use to plan and record maintenance work, keep an asset register, manage spare parts and report on equipment performance.",
  },
  {
    q: "When will CMMSHub be available?",
    a: `The full release is planned for ${LAUNCH_YEAR}. Join the waiting list to hear first, and tick the early access box if you would like to try it before then.`,
  },
  {
    q: "Who is CMMSHub for?",
    a: "Maintenance and engineering teams in manufacturing, food production and other sites with equipment to look after, from a single site to multi-site operations.",
  },
  {
    q: "Can I import my existing data?",
    a: "Yes. Download the Excel template, fill in your sites, locations, assets, spares and suppliers, and upload it. Every row is checked before anything is saved.",
  },
  {
    q: "Is my company's data kept separate?",
    a: "Yes. Each company has its own workspace and can only ever see its own records. Your managers control who has access and what each person can do.",
  },
];

const COMPANY_SIZES = ["1-10", "11-50", "51-250", "251-1000", "1000+"];

function WaitlistForm() {
  const [form, setForm] = useState({
    name: "", jobTitle: "", company: "", companySize: "", email: "", phone: "", message: "", website: "",
  });
  // Arriving from a pricing button (/?plan=medium#waiting-list): start the message with that plan.
  useEffect(() => {
    const plan = new URLSearchParams(window.location.search).get("plan");
    const start = planInterestMessage(plan);
    if (start) setForm((f) => (f.message ? f : { ...f, message: start }));
  }, []);
  const [earlyAccess, setEarlyAccess] = useState(false);
  const [consent, setConsent] = useState(false);
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof form) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
      setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!consent) {
      setError("Please tick the box to agree to us contacting you about the release.");
      return;
    }
    setState("sending");
    setError(null);
    try {
      await apiRequest("POST", "/api/access-requests", { ...form, earlyAccess, updatesConsent: true });
      setState("sent");
    } catch (err) {
      const msg = err instanceof Error && err.message.startsWith("429")
        ? "Too many sign-ups from your connection. Please try again later."
        : "Something went wrong. Please check the form and try again.";
      setError(msg);
      setState("error");
    }
  };

  if (state === "sent") {
    return (
      <div className="text-center py-8" data-testid="text-request-sent">
        <CheckCircle2 className="size-10 text-green-500 mx-auto mb-3" />
        <h3 className="text-xl font-semibold mb-1">You're on the list</h3>
        <p className="text-muted-foreground">
          Thanks, {form.name.split(" ")[0] || "and welcome"}. We'll email you with news about CMMSHub
          {earlyAccess ? " and early access" : ""} ahead of the {LAUNCH_YEAR} release.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4" aria-label="Join the waiting list">
      <div className="grid sm:grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="wl-name">Your name</Label>
          <Input id="wl-name" required maxLength={200} autoComplete="name" value={form.name} onChange={set("name")} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="wl-title">Job title (optional)</Label>
          <Input id="wl-title" maxLength={200} autoComplete="organization-title" value={form.jobTitle} onChange={set("jobTitle")} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="wl-company">Company</Label>
          <Input id="wl-company" required maxLength={200} autoComplete="organization" value={form.company} onChange={set("company")} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="wl-size">Company size (optional)</Label>
          <select
            id="wl-size"
            value={form.companySize}
            onChange={set("companySize")}
            className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <option value="">Select…</option>
            {COMPANY_SIZES.map((s) => <option key={s} value={s}>{s} people</option>)}
          </select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="wl-email">Work email</Label>
          <Input id="wl-email" type="email" required maxLength={320} autoComplete="email" value={form.email} onChange={set("email")} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="wl-phone">Phone (optional)</Label>
          <Input id="wl-phone" type="tel" maxLength={50} autoComplete="tel" value={form.phone} onChange={set("phone")} />
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor="wl-message">Your requirements: number of sites, users, and what you most need a CMMS to do (optional)</Label>
        <Textarea id="wl-message" rows={3} maxLength={2000} value={form.message} onChange={set("message")} />
      </div>

      <div className="flex items-start gap-3">
        <Checkbox id="wl-early" checked={earlyAccess} onCheckedChange={(v) => setEarlyAccess(v === true)} />
        <Label htmlFor="wl-early" className="font-normal leading-snug">
          I'd like early access to try CMMSHub before the full release.
        </Label>
      </div>
      <div className="flex items-start gap-3">
        <Checkbox id="wl-consent" checked={consent} onCheckedChange={(v) => setConsent(v === true)} />
        <Label htmlFor="wl-consent" className="font-normal leading-snug">
          I agree to CMMSHub emailing me about the release. You can ask us to remove you at any time.
          See our <a href="https://jhapphub.com/privacy" className="text-primary hover:underline" target="_blank" rel="noopener">privacy policy</a>.
        </Label>
      </div>

      {/* Honeypot for bots: hidden from people and screen readers */}
      <div className="hidden" aria-hidden="true">
        <label htmlFor="wl-website">Website</label>
        <input id="wl-website" tabIndex={-1} autoComplete="off" value={form.website} onChange={set("website")} />
      </div>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      <Button type="submit" className="w-full gap-2" disabled={state === "sending"} data-testid="button-join-waitlist">
        <Send className="size-4" /> {state === "sending" ? "Joining..." : "Join the waiting list"}
      </Button>
    </form>
  );
}

/** Header shared by the public pages (home and pricing). */
export function PublicHeader() {
  return (
    <header className="px-6 lg:px-14 h-20 flex items-center justify-between border-b bg-background/80 backdrop-blur-md sticky top-0 z-50">
      <Link href="/" className="flex items-center" aria-label="CMMSHub home">
        <LogoFull className="text-2xl md:text-3xl" />
      </Link>
      <nav className="hidden md:flex gap-6 text-sm font-medium text-muted-foreground" aria-label="Main">
        <a href="/#features" className="hover:text-foreground transition-colors">Features</a>
        <Link href="/pricing" className="hover:text-foreground transition-colors" data-testid="link-nav-pricing">Pricing</Link>
        <a href="/#faq" className="hover:text-foreground transition-colors">FAQ</a>
        <a href="/#waiting-list" className="hover:text-foreground transition-colors">Waiting list</a>
      </nav>
      <div className="flex items-center gap-3">
        <Link href="/pricing" className="md:hidden text-sm font-medium text-muted-foreground hover:text-foreground">Pricing</Link>
        <Button asChild variant="outline" className="font-medium">
          <Link href="/login">Sign in</Link>
        </Button>
      </div>
    </header>
  );
}

/** Footer shared by the public pages (home and pricing). */
export function PublicFooter() {
  return (
    <footer className="py-10 px-6 lg:px-14 border-t text-center text-muted-foreground text-sm">
      <div className="flex flex-col items-center gap-3">
        <LogoFull className="text-xl" />
        <p className="tracking-[0.3em] text-xs font-semibold uppercase">Maintenance · Assets · PPM</p>
        <nav className="flex flex-wrap justify-center gap-4" aria-label="Footer">
          <Link href="/pricing" className="hover:text-foreground">Pricing</Link>
          <a href="/#waiting-list" className="hover:text-foreground">Join the waiting list</a>
          <a href="https://jhapphub.com/privacy" className="hover:text-foreground">Privacy</a>
          <Link href="/login" className="hover:text-foreground">Sign in</Link>
        </nav>
        <div className="mt-3 pt-5 border-t w-full max-w-xl flex flex-col items-center gap-2" data-testid="footer-company">
          <a href="https://jhapphub.com" target="_blank" rel="noopener" aria-label="JHAPPHUB LTD website">
            <img src="/jhapphub-logo.png" alt="JHAPPHUB" width={362} height={111} loading="lazy" decoding="async"
              className="h-10 w-auto rounded-lg" />
          </a>
          <p>CMMSHub is a product of JHAPPHUB LTD · Company number 17508587</p>
          <p>© {new Date().getFullYear()} JHAPPHUB LTD</p>
        </div>
      </div>
    </footer>
  );
}

export default function Landing() {
  useEffect(() => {
    document.title = PAGE_TITLE;
    // The page renders after load, so the browser can't jump to #waiting-list etc. by itself.
    const id = window.location.hash.slice(1);
    if (id) requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <PublicHeader />

      <main className="flex-1">
        <section className="py-20 lg:py-28 px-6 lg:px-14 flex flex-col items-center text-center bg-[#1E2B5F] text-white">
          <span className="inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold mb-6 bg-white/10 text-[#F28C28] border border-[#F28C28]/40">
            <Rocket className="size-3.5" /> Full release {LAUNCH_YEAR} · Join the waiting list
          </span>
          <h1 className="text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight max-w-4xl leading-tight mb-6">
            CMMS software for <span className="text-[#F28C28]">maintenance teams</span>
          </h1>
          <p className="text-lg sm:text-xl text-white/85 max-w-2xl mb-10 leading-relaxed">
            CMMSHub brings planned maintenance, breakdowns, your asset register, spare parts and
            purchasing into one system, with a mobile app for engineers. Built by a CMMS manager for
            the shop floor.
          </p>
          <div className="flex flex-col sm:flex-row gap-4 w-full justify-center max-w-md">
            <Button asChild size="lg" className="w-full h-14 text-base gap-2 bg-[#F28C28] text-[#1E2B5F] hover:bg-[#F28C28]/90 font-semibold">
              <a href="#waiting-list" data-testid="link-join-waitlist">
                Join the waiting list <ArrowRight className="size-4" />
              </a>
            </Button>
            <Button asChild size="lg" variant="outline" className="w-full h-14 text-base bg-transparent text-white border-white/60 hover:bg-white/10 hover:text-white">
              <a href="#features" data-testid="link-see-features">See the features</a>
            </Button>
          </div>
          <Link href="/pricing" className="mt-6 text-sm font-medium text-[#F28C28] hover:underline inline-flex items-center gap-1" data-testid="link-hero-pricing">
            Simple per-site pricing, from {LOWEST_PRICE} a year <ArrowRight className="size-3.5" />
          </Link>
        </section>

        <section id="features" className="py-16 px-6 lg:px-14 bg-muted/30 border-y scroll-mt-20">
          <div className="max-w-6xl mx-auto">
            <div className="text-center max-w-2xl mx-auto mb-12">
              <h2 className="text-3xl font-bold tracking-tight mb-3">Everything your maintenance department runs on</h2>
              <p className="text-muted-foreground text-lg">
                One place for the work, the assets, the stores and the numbers, instead of spreadsheets,
                whiteboards and paper job cards.
              </p>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {features.map(({ icon: Icon, title, text }) => (
                <Card key={title} className="bg-background">
                  <CardContent className="p-6">
                    <div className="size-10 rounded-lg bg-primary/10 text-primary flex items-center justify-center mb-4">
                      <Icon className="size-5" aria-hidden="true" />
                    </div>
                    <h3 className="font-semibold mb-2">{title}</h3>
                    <p className="text-sm text-muted-foreground leading-relaxed">{text}</p>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        </section>

        <section className="py-16 px-6 lg:px-14">
          <div className="max-w-4xl mx-auto grid md:grid-cols-[auto,1fr] gap-8 items-start">
            <div className="size-12 rounded-xl bg-blue-100 dark:bg-blue-900/30 text-blue-600 flex items-center justify-center">
              <ShieldCheck className="size-6" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-2xl font-bold tracking-tight mb-3">Your company's own secure workspace</h2>
              <p className="text-muted-foreground leading-relaxed">
                Each company's assets, jobs, stock and people are kept completely separate. Your team
                signs in at one address, and your managers decide who has access and what they can do,
                from technicians and leads to approvers with purchase order limits.
              </p>
            </div>
          </div>
        </section>

        <section id="waiting-list" className="py-16 px-6 lg:px-14 bg-muted/30 border-y scroll-mt-20">
          <div className="max-w-2xl mx-auto">
            <Card className="shadow-lg">
              <CardHeader>
                <CardTitle className="text-2xl">
                  <h2>Join the waiting list</h2>
                </CardTitle>
                <CardDescription>
                  CMMSHub launches in full in {LAUNCH_YEAR}. Sign up to hear first, and tick early access
                  if you'd like to try it sooner.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <WaitlistForm />
              </CardContent>
            </Card>
          </div>
        </section>

        <section id="faq" className="py-16 px-6 lg:px-14 scroll-mt-20">
          <div className="max-w-3xl mx-auto">
            <h2 className="text-3xl font-bold tracking-tight mb-8 text-center">Frequently asked questions</h2>
            <div className="space-y-3">
              {faqs.map(({ q, a }) => (
                <details key={q} className="group rounded-lg border bg-card p-4 open:shadow-sm">
                  <summary className="cursor-pointer list-none font-semibold flex justify-between items-center gap-4">
                    <h3 className="text-base">{q}</h3>
                    <span className="text-muted-foreground transition-transform group-open:rotate-45 text-xl leading-none" aria-hidden="true">+</span>
                  </summary>
                  <p className="mt-3 text-muted-foreground leading-relaxed">{a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
