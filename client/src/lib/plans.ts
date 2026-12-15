/** CMMSHub prices, shown on /pricing and used to prefill the waiting-list form. */
export type PlanId = "small" | "medium" | "large";

export const PLANS: { id: PlanId; name: string; users: string; price: string; ai: string; popular?: boolean }[] = [
  { id: "small", name: "Small site", users: "Up to 10 full users", price: "£2,500", ai: "Monthly AI credit allowance" },
  { id: "medium", name: "Medium site", users: "Up to 20 full users", price: "£4,000", ai: "Larger monthly AI credit allowance", popular: true },
  { id: "large", name: "Large site", users: "Up to 50 full users", price: "£6,500", ai: "Largest monthly AI credit allowance" },
];

export const SETUP_FEE = "£750";
export const REPORT_DESIGNER_PRICE = "£500";
export const TRAINING_DAY_PRICE = "£850";
export const LOWEST_PRICE = PLANS[0].price;

/** The waiting-list message to start with when a visitor arrives from a pricing button. */
export function planInterestMessage(plan: string | null): string {
  if (plan === "enterprise") return "Interested in: more than 50 users. ";
  const p = PLANS.find((x) => x.id === plan);
  return p ? `Interested in: ${p.name} (${p.users.toLowerCase()}, ${p.price} per site per year). ` : "";
}
