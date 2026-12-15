import { Link, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { 
  LayoutDashboard, 
  ClipboardList, 
  Users, 
  Box, 
  Wrench, 
  Calendar as CalendarIcon, 
  BarChart3, 
  Settings,
  Smartphone,
  Menu,
  Bell,
  Search,
  ChevronDown,
  FileSignature,
  ArrowRightLeft,
  ShoppingCart,
  Truck,
  ScanLine,
  MapPin,
  ClipboardEdit,
  Building2, Receipt,
  CalendarClock,
  Warehouse,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { CompanyLogo } from "@/components/CompanyLogo";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { useEffect, useRef, useState, type ComponentType } from "react";
import { LogoMark } from "@/components/Logo";
import { GlobalSearch } from "@/components/GlobalSearch";
import { NotificationBell } from "@/components/NotificationBell";
import { OverdueReminders } from "@/components/OverdueReminders";
import { useCurrentUser, useLogout, PLATFORM_ADMIN_ROLE } from "@/hooks/use-auth";

const baseNavigation = [
  { name: 'Dashboard', href: '/', icon: LayoutDashboard },
  { name: 'Request Portal', href: '/request-portal', icon: ClipboardEdit },
  { name: 'Jobs', href: '/jobs', icon: ClipboardList },
  { name: 'PPM', href: '/ppm', icon: CalendarClock },
  { name: 'Templates', href: '/templates', icon: FileSignature },
  { name: 'Assets', href: '/assets', icon: Box },
  { name: 'Asset Audits', href: '/audits', icon: ScanLine },
  { name: 'Locations', href: '/locations', icon: MapPin },
  { name: 'Inventory', href: '/inventory', icon: Wrench },
  { name: 'Store rooms', href: '/store-rooms', icon: Warehouse },
  { name: 'Suppliers', href: '/suppliers', icon: Truck },
  { name: 'Purchase Orders', href: '/purchase-orders', icon: ShoppingCart },
  { name: 'Invoices', href: '/invoices', icon: Receipt },
  { name: 'Transactions', href: '/transactions', icon: ArrowRightLeft },
  { name: 'Calendar', href: '/calendar', icon: CalendarIcon },
  { name: 'Team', href: '/team', icon: Users },
  { name: 'Reports', href: '/reports', icon: BarChart3 },
];

export default function Layout({ children }: { children: React.ReactNode }) {
  const [location, setLocation] = useLocation();
  const { data: currentUser } = useCurrentUser();
  const logout = useLogout();
  const navigation = currentUser?.role === PLATFORM_ADMIN_ROLE
    ? [{ name: 'Companies', href: '/companies', icon: Building2 }, ...baseNavigation]
    : baseNavigation;
  const initials = (currentUser?.name || "").split(" ").map((n) => n[0]).join("").slice(0, 2);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const { contentRef, bandHeight } = usePageBand(location);
  const menuCounts = useMenuCounts(location, !!currentUser);

  return (
    <div className="min-h-screen bg-background flex">
      {/* Sidebar Desktop */}
      <aside className="hidden md:flex print:hidden w-64 shrink-0 flex-col bg-sidebar text-sidebar-foreground border-r border-sidebar-border sticky top-0 h-screen">
        <SidebarContent navigation={navigation} location={location} companyName={currentUser?.companyName ?? ""} counts={menuCounts} />
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="app-topbar h-16 border-b flex items-center justify-between px-4 md:px-6 sticky top-0 z-10 print:hidden">
          <div className="flex items-center gap-4">
            <Sheet open={isMobileMenuOpen} onOpenChange={setIsMobileMenuOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="md:hidden -ml-2">
                  <Menu className="size-5" />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="w-64 p-0 bg-sidebar text-sidebar-foreground border-sidebar-border flex flex-col">
                <SidebarContent navigation={navigation} location={location} companyName={currentUser?.companyName ?? ""} counts={menuCounts} onNavigate={() => setIsMobileMenuOpen(false)} />
              </SheetContent>
            </Sheet>
            
            <GlobalSearch className="hidden md:block w-64" />
          </div>

          <div className="flex items-center gap-2 md:gap-4">
            <NotificationBell />
            
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="pl-0 gap-2 hover:bg-transparent">
                  <Avatar className="size-8 border">
                    <AvatarImage src={currentUser?.avatar ?? undefined} />
                    <AvatarFallback>{initials}</AvatarFallback>
                  </Avatar>
                  <div className="hidden md:flex flex-col items-start text-xs">
                    <span className="font-semibold">{currentUser?.name}</span>
                    <span className="text-muted-foreground">{currentUser?.role}</span>
                  </div>
                  <ChevronDown className="size-3 text-muted-foreground opacity-50" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>My Account</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setLocation("/settings")}>Profile</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setLocation("/settings")}>Settings</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-destructive" onClick={() => logout.mutate(undefined, { onSettled: () => setLocation("/") })}>Logout</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        <OverdueReminders enabled={!!currentUser} />

        <main className="relative flex-1 overflow-auto p-4 md:p-6 lg:p-8 bg-background print:overflow-visible print:p-0 print:bg-white">
          {bandHeight > 0 && <div aria-hidden className="page-band absolute inset-x-0 top-0 print:hidden" style={{ height: bandHeight }} />}
          <div ref={contentRef} className="relative max-w-7xl mx-auto space-y-8 animate-in fade-in duration-500">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}

type NavItem = { name: string; href: string; icon: ComponentType<{ className?: string }> };

/** Menu items with a "new since you last looked" counter, by page → section. */
const MENU_SECTION_OF: Record<string, string> = {
  "/request-portal": "requests", "/jobs": "jobs", "/ppm": "ppm", "/purchase-orders": "purchase-orders",
  "/invoices": "invoices", "/transactions": "transactions",
};

/** Menu items with a "waiting for you" counter that stays until the items are dealt with. */
const MENU_TODO_OF: Record<string, string> = { "/suppliers": "suppliers-pending", "/audits": "audits-overdue", "/store-rooms": "cycle-overdue" };

/**
 * Counts per section, refreshed every minute (and straight away when a notification arrives).
 * Opening a section marks it as seen, which clears its counter.
 */
function useMenuCounts(location: string, enabled: boolean) {
  const { data } = useQuery<Record<string, number>>({ queryKey: ["/api/menu-counts"], enabled, refetchInterval: 60_000, refetchOnWindowFocus: true });
  const section = Object.entries(MENU_SECTION_OF).find(([href]) => location === href || location.startsWith(href + "/"))?.[1];
  useEffect(() => {
    if (!enabled || !section) return;
    // Mark as seen on arrival, and again on leaving so items that arrived while here don't count.
    const mark = () => apiRequest("POST", "/api/menu-counts/seen", { section })
      .then(() => queryClient.invalidateQueries({ queryKey: ["/api/menu-counts"] })).catch(() => {});
    void mark();
    return () => { void mark(); };
  }, [section, enabled]);
  return data ?? {};
}

/**
 * Style C's navy band behind the top of each page: it covers the page's first visible block
 * (title, description, page buttons), which is marked `data-band-head` so its text turns white.
 * No band when that first block is a card or panel (it has its own background), or is too tall
 * to be a title area, so content never ends up dark-on-navy.
 */
function usePageBand(location: string) {
  const contentRef = useRef<HTMLDivElement>(null);
  const [bandHeight, setBandHeight] = useState(0);
  useEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    let head: HTMLElement | null = null;
    const measure = () => {
      const first = Array.from(content.children).find((c) => (c as HTMLElement).offsetParent !== null) as HTMLElement | undefined;
      if (head && head !== first) head.removeAttribute("data-band-head");
      head = first ?? null;
      if (!first) return setBandHeight(0);
      const bg = getComputedStyle(first).backgroundColor;
      const transparent = bg === "transparent" || bg === "rgba(0, 0, 0, 0)";
      if (!transparent || first.offsetHeight > 220) {
        first.removeAttribute("data-band-head");
        return setBandHeight(0);
      }
      first.setAttribute("data-band-head", "");
      const main = content.parentElement!;
      const top = first.getBoundingClientRect().bottom - main.getBoundingClientRect().top + main.scrollTop;
      setBandHeight(Math.round(top + 24));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(content);
    const mo = new MutationObserver(measure);
    mo.observe(content, { childList: true });
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect(); mo.disconnect(); window.removeEventListener("resize", measure);
      head?.removeAttribute("data-band-head");
    };
  }, [location]);
  return { contentRef, bandHeight };
}

/** White sidebar (style C): CMMSHub brand, the customer's logo and name, then the menu (orange-tinted current page with an orange marker). */
function SidebarContent({ navigation, location, companyName, onNavigate, counts = {} }: {
  navigation: NavItem[]; location: string; companyName: string; onNavigate?: () => void; counts?: Record<string, number>;
}) {
  const isActive = (href: string) => (href === "/" ? location === "/" : location === href || location.startsWith(href + "/"));
  const itemCls = (active: boolean) => cn(
    "group flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors",
    "focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40",
    active
      ? "bg-[#FFF3E6] text-[#1E2B5F] font-semibold shadow-[inset_3px_0_0_#F28C28] dark:bg-brand/15 dark:text-white"
      : "text-sidebar-foreground font-medium hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
  );
  const iconCls = (active: boolean) => cn("size-[18px] shrink-0", active ? "text-brand" : "text-muted-foreground group-hover:text-sidebar-accent-foreground");
  return (
    <>
      <div className="px-5 pt-5 pb-4 flex items-center gap-2.5">
        <LogoMark className="size-8 text-[#1E2B5F] dark:text-white" />
        <span className="text-lg font-extrabold tracking-tight text-[#1E2B5F] dark:text-white" aria-label="CMMSHub">CMMS<span className="text-brand">HUB</span></span>
      </div>
      <div className="mx-3 mb-2 flex items-center gap-3 rounded-xl bg-muted p-2.5" data-testid="sidebar-company">
        <CompanyLogo className="size-10 shadow-sm" />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-foreground">{companyName}</p>
          <p className="text-[11px] text-muted-foreground">Maintenance</p>
        </div>
      </div>
      <nav aria-label="Main" className="flex-1 overflow-y-auto px-3 py-2 space-y-0.5">
        {navigation.map((item) => {
          const active = isActive(item.href);
          return (
            <Link key={item.name} href={item.href}>
              <a className={itemCls(active)} aria-current={active ? "page" : undefined} onClick={onNavigate}>
                <item.icon className={iconCls(active)} />
                <span className="flex-1 truncate">{item.name}</span>
                {(() => {
                  const key = MENU_SECTION_OF[item.href] ?? MENU_TODO_OF[item.href];
                  const todo = !MENU_SECTION_OF[item.href];
                  const n = key ? counts[key] ?? 0 : 0;
                  return n > 0 && (todo || !active) ? (
                    <span className="ml-auto min-w-[22px] h-[22px] px-1.5 rounded-full bg-[#F28C28] text-[#1E2B5F] text-[11px] font-bold leading-[22px] text-center"
                      aria-label={todo ? `${n} ${key === "suppliers-pending" ? "awaiting approval" : "overdue"}` : `${n} new`} data-testid={`badge-menu-${key}`}>{n > 99 ? "99+" : n}</span>
                  ) : null;
                })()}
              </a>
            </Link>
          );
        })}
      </nav>
      <div className="p-3 border-t border-sidebar-border space-y-0.5">
        <Link href="/m">
          <a className={itemCls(false)} onClick={onNavigate}><Smartphone className={iconCls(false)} />Mobile app</a>
        </Link>
        <Link href="/settings">
          <a className={itemCls(isActive("/settings"))} onClick={onNavigate}><Settings className={iconCls(isActive("/settings"))} />Settings</a>
        </Link>
      </div>
    </>
  );
}
