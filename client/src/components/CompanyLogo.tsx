/** The customer's own logo (uploaded in Settings), or their initials when there isn't one. */
import { useState } from "react";
import { useCurrentUser } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";

/** URL of the signed-in company's logo, or null. Changes whenever the logo is replaced. */
export function useCompanyLogoUrl(): string | null {
  const { data: me } = useCurrentUser();
  const v = (me as { companyLogoVersion?: string | null } | null | undefined)?.companyLogoVersion;
  return v ? `/api/company/logo?v=${encodeURIComponent(v)}` : null;
}

export function CompanyLogo({ className, fallback = true }: { className?: string; fallback?: boolean }) {
  const { data: me } = useCurrentUser();
  const url = useCompanyLogoUrl();
  const [broken, setBroken] = useState<string | null>(null);
  const name = me?.companyName ?? "";
  if (url && broken !== url) {
    return (
      <span className={cn("inline-flex items-center justify-center overflow-hidden rounded-lg bg-white p-1 shrink-0", className)}>
        <img src={url} alt={`${name} logo`} className="max-h-full max-w-full object-contain" onError={() => setBroken(url)} />
      </span>
    );
  }
  if (!fallback) return null;
  const initials = name.split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";
  return (
    <span aria-hidden className={cn("inline-flex items-center justify-center rounded-lg bg-white text-[#1E2B5F] font-extrabold text-sm shrink-0", className)}>
      {initials}
    </span>
  );
}
