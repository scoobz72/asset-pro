import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ArrowRight, Check, FileBarChart, GraduationCap, Sparkles } from "lucide-react";
import { PublicFooter, PublicHeader, LAUNCH_YEAR } from "@/pages/landing";
import {
  PLANS, SETUP_FEE, REPORT_DESIGNER_PRICE, TRAINING_DAY_PRICE, LOWEST_PRICE,
} from "@/lib/plans";

const PAGE_TITLE = "Pricing | CMMSHub – CMMS Software for Maintenance Teams";
const PAGE_DESCRIPTION =
  `CMMSHub pricing: one plan with every feature, priced per site from ${LOWEST_PRICE} a year. ` +
  "Free requester users, AI credits included, optional AI report designer and on-site training.";

const included = [
  { title: "Planned maintenance", text: "PPM schedules, routines and compliance tracking." },
  { title: "Breakdowns", text: "Reactive jobs with engineer hours, parts, notes and follow-ups." },
  { title: "Asset register", text: "Full asset history, documents and depreciation." },
  { title: "Spares and purchasing", text: "Stock control, purchase orders and stock reports." },
  { title: "Engineer mobile app", text: "Engineers pick up and close jobs on the shop floor." },
  { title: "Standard reports", text: "PPM compliance, open jobs, downtime and asset lists." },
];

/** Sends the visitor to the waiting-list form on the home page, with the plan noted. */
function interestHref(plan: string) {
  return `/?plan=${plan}#waiting-list`;
}

function setMetaDescription(text: string) {
  let tag = document.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (!tag) {
    tag = document.createElement("meta");
    tag.name = "description";
    document.head.appendChild(tag);
  }
  const previous = tag.content;
  tag.content = text;
  return () => { tag!.content = previous; };
}

export default function Pricing() {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = PAGE_TITLE;
    const restoreDescription = setMetaDescription(PAGE_DESCRIPTION);
    window.scrollTo(0, 0);
    return () => { document.title = previousTitle; restoreDescription(); };
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <PublicHeader />

      <main className="flex-1">
        <section className="pt-16 pb-28 px-6 lg:px-14 bg-[#1E2B5F] text-white text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.15em] opacity-80 mb-3">Pricing</p>
          <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight max-w-3xl mx-auto leading-tight mb-4">
            One plan. Every feature. Priced per site.
          </h1>
          <p className="text-lg max-w-2xl mx-auto opacity-90 leading-relaxed">
            Every site gets the full CMMSHub system. You pay for the size of your maintenance team,
            not for features, and staff who only report breakdowns are always free.
          </p>
        </section>

        <section className="px-6 lg:px-14 -mt-20">
          <div className="max-w-6xl mx-auto grid md:grid-cols-3 gap-6">
            {PLANS.map((plan) => (
              <Card
                key={plan.id}
                className={`flex flex-col shadow-lg ${plan.popular ? "border-2 border-[#F28C28]" : ""}`}
                data-testid={`card-plan-${plan.id}`}
              >
                <CardContent className="p-8 flex flex-col gap-5 flex-1">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="text-2xl font-bold">{plan.name}</h2>
                      <p className="text-muted-foreground">{plan.users}</p>
                    </div>
                    {plan.popular && <Badge className="bg-[#F28C28] hover:bg-[#F28C28] text-[#1E2B5F]">Most popular</Badge>}
                  </div>
                  <p>
                    <span className="text-4xl font-extrabold">{plan.price}</span>
                    <span className="text-muted-foreground"> per site / year</span>
                  </p>
                  <ul className="space-y-2 text-sm">
                    {["Every CMMSHub feature", "Free requester users", plan.ai, "Engineer mobile app"].map((item) => (
                      <li key={item} className="flex gap-2">
                        <Check className="size-4 text-green-600 shrink-0 mt-0.5" aria-hidden="true" /> {item}
                      </li>
                    ))}
                  </ul>
                  <Button asChild size="lg" variant={plan.popular ? "default" : "outline"} className={`mt-auto gap-2 ${plan.popular ? "bg-[#F28C28] text-[#1E2B5F] hover:bg-[#F28C28]/90 font-semibold" : ""}`}>
                    <a href={interestHref(plan.id)} data-testid={`link-register-${plan.id}`}>
                      Register interest <ArrowRight className="size-4" />
                    </a>
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
          <p className="max-w-6xl mx-auto mt-6 text-center text-sm text-muted-foreground">
            One-off setup fee of {SETUP_FEE} per site, including import of your asset register and PPM
            schedules. Billed annually. Prices exclude VAT. More than 50 users?{" "}
            <a href={interestHref("enterprise")} className="text-primary hover:underline font-medium">Ask us for a quote</a>.
          </p>
        </section>

        <section className="py-16 px-6 lg:px-14">
          <div className="max-w-6xl mx-auto">
            <h2 className="text-3xl font-bold tracking-tight text-center mb-2">Included on every site</h2>
            <p className="text-muted-foreground text-center mb-8">
              No feature tiers. Small, medium and large sites all get the same system.
            </p>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {included.map(({ title, text }) => (
                <Card key={title}>
                  <CardContent className="p-5">
                    <h3 className="font-semibold mb-1">{title}</h3>
                    <p className="text-sm text-muted-foreground">{text}</p>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        </section>

        <section className="pb-16 px-6 lg:px-14">
          <div className="max-w-6xl mx-auto grid md:grid-cols-3 gap-6">
            <Card className="bg-[#1E2B5F] text-white border-[#1E2B5F]">
              <CardContent className="p-8 space-y-3">
                <FileBarChart className="size-6 text-[#F28C28]" aria-hidden="true" />
                <p className="text-xs font-semibold uppercase tracking-wider text-[#F28C28]">Optional add-on</p>
                <h2 className="text-2xl font-bold">AI report designer</h2>
                <p><span className="text-3xl font-extrabold">{REPORT_DESIGNER_PRICE}</span><span className="opacity-80"> per site / year</span></p>
                <p className="opacity-90 text-sm leading-relaxed">
                  Build your own reports, let AI write the commentary, and have them scheduled and emailed to your team automatically.
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-8 space-y-3">
                <GraduationCap className="size-6 text-primary" aria-hidden="true" />
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Optional</p>
                <h2 className="text-2xl font-bold">On-site training</h2>
                <p><span className="text-3xl font-extrabold">{TRAINING_DAY_PRICE}</span><span className="text-muted-foreground"> per day</span></p>
                <p className="text-muted-foreground text-sm leading-relaxed">
                  Hands-on training at your site for engineers, planners and lead users, so your team gets the most from CMMSHub from day one.
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-8 space-y-3">
                <Sparkles className="size-6 text-primary" aria-hidden="true" />
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Included</p>
                <h2 className="text-2xl font-bold">AI credits</h2>
                <p className="text-muted-foreground text-sm leading-relaxed">
                  Every site gets a monthly AI credit allowance for job summaries, fault-finding suggestions and PPM drafting.
                  Need more? Buy a top-up pack, shared across all your sites.
                </p>
                <p className="text-muted-foreground text-sm leading-relaxed">
                  No surprise bills: AI features pause when credits run out, and your lead user is warned at 80%.
                </p>
              </CardContent>
            </Card>
          </div>
        </section>

        <section className="pb-20 px-6 lg:px-14">
          <Card className="max-w-6xl mx-auto text-center">
            <CardContent className="p-10">
              <h2 className="text-3xl font-bold mb-2">Full release in {LAUNCH_YEAR}</h2>
              <p className="text-muted-foreground mb-6">
                Join the waiting list to be first in line. Tell us about your sites and what you need, and we'll be in touch.
              </p>
              <Button asChild size="lg" className="gap-2">
                <a href="/#waiting-list" data-testid="link-pricing-waitlist">Join the waiting list <ArrowRight className="size-4" /></a>
              </Button>
            </CardContent>
          </Card>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
