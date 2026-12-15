import { Switch, Route, useLocation } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { lazy, Suspense, useState } from "react";
import { useCurrentUser } from "@/hooks/use-auth";
import { useLiveNotifications } from "@/lib/liveNotifications";
import NotFound from "@/pages/not-found";
import Auth from "@/pages/auth";
import Landing from "@/pages/landing";
const Pricing = lazy(() => import("@/pages/pricing"));
import { PLATFORM_ADMIN_ROLE } from "@/hooks/use-auth";
import { MobileBanner } from "@/components/MobileBanner";
// Signed-in pages load on demand, so the public home page stays small and fast.
const Dashboard = lazy(() => import("@/pages/dashboard"));
const Jobs = lazy(() => import("@/pages/jobs"));
const JobPage = lazy(() => import("@/pages/job"));
const Templates = lazy(() => import("@/pages/templates"));
const Assets = lazy(() => import("@/pages/assets"));
const Audits = lazy(() => import("@/pages/audits"));
const Inventory = lazy(() => import("@/pages/inventory"));
const Suppliers = lazy(() => import("@/pages/suppliers"));
const Transactions = lazy(() => import("@/pages/transactions"));
const PurchaseOrders = lazy(() => import("@/pages/purchase-orders"));
const PurchaseOrderPage = lazy(() => import("@/pages/purchase-order"));
const PurchaseOrderPrint = lazy(() => import("@/pages/purchase-order-print"));
const Invoices = lazy(() => import("@/pages/invoices"));
const Ppm = lazy(() => import("@/pages/ppm"));
const StoreRooms = lazy(() => import("@/pages/store-rooms"));
const Calendar = lazy(() => import("@/pages/calendar"));
const Team = lazy(() => import("@/pages/team"));
const Reports = lazy(() => import("@/pages/reports"));
const Locations = lazy(() => import("@/pages/locations"));
const RequestPortal = lazy(() => import("@/pages/request-portal"));
const Settings = lazy(() => import("@/pages/settings"));
const StockTake = lazy(() => import("@/pages/stock-take"));
const Companies = lazy(() => import("@/pages/companies"));
const MobileApp = lazy(() => import("@/mobile/MobileApp"));

function Router({ defaultLandingPage, setDefaultLandingPage, isPlatformAdmin }: any) {
  return (
    <Switch>
      <Route path="/" component={Dashboard} />
      <Route path="/jobs/:id" component={JobPage} />
      <Route path="/jobs" component={Jobs} />
      <Route path="/templates" component={Templates} />
      <Route path="/assets" component={Assets} />
      <Route path="/audits" component={Audits} />
      <Route path="/inventory" component={Inventory} />
      <Route path="/stock-take" component={StockTake} />
      <Route path="/suppliers" component={Suppliers} />
      <Route path="/purchase-orders/:id/print" component={PurchaseOrderPrint} />
      <Route path="/purchase-orders/:id" component={PurchaseOrderPage} />
      <Route path="/purchase-orders" component={PurchaseOrders} />
      <Route path="/invoices" component={Invoices} />
      <Route path="/ppm" component={Ppm} />
      <Route path="/store-rooms" component={StoreRooms} />
      <Route path="/transactions" component={Transactions} />
      <Route path="/calendar" component={Calendar} />
      <Route path="/team" component={Team} />
      <Route path="/reports" component={Reports} />
      <Route path="/locations" component={Locations} />
      <Route path="/request-portal" component={RequestPortal} />
      <Route path="/companies">{isPlatformAdmin ? <Companies /> : <NotFound />}</Route>
      <Route path="/settings">
        <Settings 
          defaultLandingPage={defaultLandingPage} 
          setDefaultLandingPage={setDefaultLandingPage} 
        />
      </Route>
      <Route component={NotFound} />
    </Switch>
  );
}

function AppContent() {
  const { data: currentUser, isLoading: authLoading } = useCurrentUser();
  const isAuthenticated = !!currentUser;
  useLiveNotifications(isAuthenticated);
  const [defaultLandingPage, setDefaultLandingPage] = useState("/");
  const [location, setLocation] = useLocation();
  const isMobileApp = location === "/m" || location.startsWith("/m/");

  const handleLogin = () => {
    // Signing in from the phone app (or a QR label link) returns to where you were.
    setLocation(isMobileApp ? location : defaultLandingPage);
  };

  const loading = (
    <div className="min-h-screen flex items-center justify-center text-muted-foreground">
      Loading...
    </div>
  );

  return (
    <TooltipProvider>
        <Toaster />
        <Suspense fallback={loading}>
        {authLoading ? (
          <div className="min-h-screen flex items-center justify-center text-muted-foreground">
            Loading...
          </div>
        ) : !isAuthenticated && isMobileApp ? (
          <Auth onLogin={handleLogin} />
        ) : !isAuthenticated ? (
          <Switch>
            <Route path="/login">
              <Auth onLogin={handleLogin} />
            </Route>
            <Route path="/pricing">
              <Pricing />
            </Route>
            <Route path="/">
              <Landing />
            </Route>
            <Route>
              <Landing />
            </Route>
          </Switch>
        ) : isMobileApp ? (
          <MobileApp />
        ) : (
          <>
            <MobileBanner />
            <div className="bg-primary text-primary-foreground text-xs py-1.5 px-4 flex justify-between items-center z-50 relative">
              <span className="font-semibold" data-testid="text-company-name">{currentUser?.companyName}</span>
              {currentUser?.role === PLATFORM_ADMIN_ROLE && (
                <span className="opacity-80">Platform admin</span>
              )}
            </div>
            <Router 
              defaultLandingPage={defaultLandingPage}
              setDefaultLandingPage={setDefaultLandingPage}
              isPlatformAdmin={currentUser?.role === PLATFORM_ADMIN_ROLE}
            />
          </>
        )}
        </Suspense>
    </TooltipProvider>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AppContent />
    </QueryClientProvider>
  );
}

export default App;
