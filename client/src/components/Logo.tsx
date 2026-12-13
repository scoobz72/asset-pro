import { useId } from "react";
import { cn } from "@/lib/utils";

/** Brand colours, shared with JHAPPHUB and PermitHub: navy with an orange accent. */
export const BRAND_NAVY = "#1E2B5F";
export const BRAND_ORANGE = "#F28C28";
/** @deprecated kept for existing charts; the accent is now orange. */
export const BRAND_AMBER = BRAND_ORANGE;

/** Cog teeth around the C, clockwise from the top; the gap on the right is the C's opening. */
const TEETH = [150, 180, 210, 240, 270, 300, 330, 0, 30];
/** The tick that sweeps out through the C's opening. */
const TICK = "M33 51 L46 64 L82 25";

/**
 * The CMMSHub mark: a C shaped like a cog with an orange tick sweeping through it.
 * The C uses `currentColor`, so it follows the text colour (navy on light, white in
 * dark mode) unless `cogColor` is given. The gap around the tick is cut out, so it
 * works on any background.
 */
export function LogoMark({
  className,
  cogColor = "currentColor",
  tickColor = BRAND_ORANGE,
  title,
}: {
  className?: string;
  cogColor?: string;
  tickColor?: string;
  title?: string;
}) {
  const mask = `cmmshub-cut-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <svg
      viewBox="0 0 100 100"
      className={className}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <defs>
        <mask id={mask} maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
          <rect width="100" height="100" fill="#fff" />
          <path d={TICK} fill="none" stroke="#000" strokeWidth="20" strokeLinecap="round" strokeLinejoin="round" />
        </mask>
      </defs>
      <g fill={cogColor} mask={`url(#${mask})`}>
        {TEETH.map((a) => (
          <rect key={a} x="45" y="6" width="10" height="12" rx="2" transform={`rotate(${a} 50 50)`} />
        ))}
        <path d="M72.94 33.94 A28 28 0 1 0 72.94 66.06" fill="none" stroke={cogColor} strokeWidth="14" />
      </g>
      <path d={TICK} fill="none" stroke={tickColor} strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The app icon: white cog-C with the orange tick on a navy rounded square. */
export function LogoIcon({ className }: { className?: string }) {
  return (
    <span
      className={cn("inline-flex items-center justify-center rounded-[22%] shrink-0", className)}
      style={{ backgroundColor: BRAND_NAVY }}
    >
      <LogoMark className="size-[76%]" cogColor="#FFFFFF" tickColor={BRAND_ORANGE} title="CMMSHub" />
    </span>
  );
}

/**
 * The full "CMMSHUB" lockup for the main screens (home page, sign-in, print headers):
 * CMMS in navy (white in dark mode) and HUB in orange, as in JHAPPHUB.
 * Sized by font size: set `className="text-3xl"` etc.
 */
export function LogoFull({ className, showDomain = false }: { className?: string; showDomain?: boolean }) {
  return (
    <span
      className={cn("inline-flex items-center gap-[0.35em] leading-none text-[#1E2B5F] dark:text-white select-none", className)}
      aria-label={showDomain ? "CMMSHub.co.uk" : "CMMSHub"}
      role="img"
    >
      <LogoMark className="h-[1.45em] w-[1.45em] shrink-0" />
      <span aria-hidden className="font-extrabold tracking-tight whitespace-nowrap">
        <span>CMMS</span>
        <span style={{ color: BRAND_ORANGE }}>HUB</span>
        {showDomain && <span className="text-[0.42em] font-medium text-slate-500 dark:text-slate-400">.co.uk</span>}
      </span>
    </span>
  );
}
