import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { AlertTriangle, Info } from "lucide-react";
import { useAssets, useLocations, useSites } from "@/hooks/use-data";
import { useCurrentUser, PRIVILEGED_ROLES } from "@/hooks/use-auth";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ScheduleReportDialog } from "@/components/ScheduleReportDialog";

type AssetRow = {
  assetId: string; name: string; location: string | null; category: string | null; subCategory: string | null;
  status: string; criticality: string | null; breakdowns: number; breakdownsAllTime: number;
  mtbfDays: number | null; mttrHours: number | null; lastBreakdown: string | null;
  predictedNextBreakdown: string | null; predictedOverdue: boolean; confidence: string | null;
  openBreakdowns: number; partsReplaced: number; partsValue: number | null;
};
type PartRow = {
  assetId: string; assetName: string; partId: string; partName: string; unit: string;
  timesReplaced: number; quantity: number; value: number | null; timesReplacedAllTime: number;
  firstReplaced: string | null; lastReplaced: string | null; intervalDays: number | null;
  avgQuantity: number; nextDue: string | null; forecast30: number; forecast90: number; forecast365: number;
};
type UsageRow = {
  partId: string; partName: string; unit: string; assets: number; onHand: number; minStock: number;
  leadTimeDays: number; next30: number; next90: number; next365: number; nextDue: string | null;
  value365: number | null; orderNow: boolean;
};
type Report = {
  from: string; to: string; today: string; showCost: boolean;
  totals: { assets: number; breakdowns: number; partReplacements: number; partsQuantity: number; partsValue: number | null; predictedBreakdowns30: number; partsToOrder: number };
  assets: AssetRow[]; partsReplaced: PartRow[]; predictedUsage: UsageRow[];
  definitions: Record<string, string>;
};

const ALL = "__all";
const PERIODS = [3, 6, 12, 24, 36];
const gbp = (n: number | null | undefined) =>
  n === null || n === undefined ? "–" : new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
const day = (ymd: string | null | undefined) => (ymd ? format(new Date(`${ymd}T12:00:00`), "d MMM yyyy") : "–");
const uniq = (xs: (string | null | undefined)[]) =>
  Array.from(new Set(xs.filter((x): x is string => !!x && !!x.trim()).map((x) => x.trim()))).sort((a, b) => a.localeCompare(b));

function Tile({ label, value, warn }: { label: string; value: string | number; warn?: boolean }) {
  return (
    <div className={`rounded-lg border p-4 print-avoid-break ${warn ? "border-amber-400 bg-amber-50 dark:bg-amber-950/30" : ""}`}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-2xl font-semibold mt-1">{value}</div>
    </div>
  );
}

function Pick({ label, value, onChange, options, allLabel }: {
  label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; allLabel: string;
}) {
  return (
    <div className="grid gap-1.5 min-w-[160px] flex-1">
      <Label className="text-xs">{label}</Label>
      <Select value={value || ALL} onValueChange={(v) => onChange(v === ALL ? "" : v)}>
        <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{allLabel}</SelectItem>
          {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}

export function AssetReport() {
  const { data: sitesData } = useSites();
  const { data: locationsData } = useLocations();
  const { data: assetsData } = useAssets();
  const { data: me } = useCurrentUser();
  const sites = (sitesData as { id: string; name: string }[] | undefined) ?? [];
  const locations = (locationsData as { id: string; name: string; siteId: string; type: string }[] | undefined) ?? [];
  const assets = (assetsData as { id: string; name: string; locationId: string | null; category: string | null; subCategory: string | null }[] | undefined) ?? [];
  const canSchedule = !!me && PRIVILEGED_ROLES.includes(me.role);

  const [siteId, setSiteId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [category, setCategory] = useState("");
  const [subCategory, setSubCategory] = useState("");
  const [assetId, setAssetId] = useState("");
  const [months, setMonths] = useState(12);
  const [includeChildren, setIncludeChildren] = useState(true);

  const siteLocations = useMemo(() => locations.filter((l) => !siteId || l.siteId === siteId), [locations, siteId]);
  const locIds = useMemo(() => new Set(siteLocations.map((l) => l.id)), [siteLocations]);
  const scopedAssets = useMemo(() => assets.filter((a) =>
    (!siteId || (a.locationId && locIds.has(a.locationId)))
    && (!locationId || a.locationId === locationId)), [assets, siteId, locationId, locIds]);
  const categories = useMemo(() => uniq(scopedAssets.map((a) => a.category)), [scopedAssets]);
  const subCategories = useMemo(() => uniq(scopedAssets
    .filter((a) => !category || a.category?.trim().toLowerCase() === category.toLowerCase())
    .map((a) => a.subCategory)), [scopedAssets, category]);
  const assetOptions = useMemo(() => scopedAssets
    .filter((a) => (!category || a.category?.trim().toLowerCase() === category.toLowerCase())
      && (!subCategory || a.subCategory?.trim().toLowerCase() === subCategory.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((a) => ({ value: a.id, label: `${a.name} (${a.id})` })), [scopedAssets, category, subCategory]);

  const label = useMemo(() => {
    const parts: string[] = [];
    if (assetId) parts.push(assetOptions.find((o) => o.value === assetId)?.label ?? assetId);
    else {
      if (siteId) parts.push(sites.find((s) => s.id === siteId)?.name ?? siteId);
      if (locationId) parts.push(locations.find((l) => l.id === locationId)?.name ?? locationId);
      if (category) parts.push(category);
      if (subCategory) parts.push(subCategory);
    }
    return parts.join(" · ") || "All assets";
  }, [assetId, siteId, locationId, category, subCategory, sites, locations, assetOptions]);

  const qs = new URLSearchParams();
  if (siteId) qs.set("siteId", siteId);
  if (locationId) qs.set("locationId", locationId);
  if (category) qs.set("category", category);
  if (subCategory) qs.set("subCategory", subCategory);
  if (assetId) qs.set("assetId", assetId);
  if (!includeChildren) qs.set("children", "0");
  qs.set("months", String(months));
  const url = `/api/reports/assets?${qs.toString()}`;
  const { data: report, isLoading, isError } = useQuery<Report>({ queryKey: [url] });

  const scheduleParams = {
    siteId: siteId || null, locationId: locationId || null, category: category || null,
    subCategory: subCategory || null, assetId: assetId || null, includeChildren, months, label,
  };

  const resetBelowSite = () => { setLocationId(""); setCategory(""); setSubCategory(""); setAssetId(""); };
  const breakdownAssets = (report?.assets ?? []).filter((a) => a.breakdownsAllTime > 0);
  const parts = (report?.partsReplaced ?? []).filter((p) => p.timesReplaced > 0);
  const usage = report?.predictedUsage ?? [];
  const showCost = report?.showCost ?? false;

  return (
    <div className="space-y-6">
      <Card className="print:hidden">
        <CardContent className="pt-6 space-y-4">
          <div className="flex flex-wrap gap-3">
            <Pick label="Site" value={siteId} allLabel="All sites"
              onChange={(v) => { setSiteId(v); resetBelowSite(); }}
              options={sites.map((s) => ({ value: s.id, label: s.name }))} />
            <Pick label="Line / area" value={locationId} allLabel="All lines and areas"
              onChange={(v) => { setLocationId(v); setCategory(""); setSubCategory(""); setAssetId(""); }}
              options={siteLocations.map((l) => ({ value: l.id, label: `${l.name}${l.type && l.type !== "Other" ? ` (${l.type})` : ""}` }))} />
            <Pick label="Category" value={category} allLabel="All categories"
              onChange={(v) => { setCategory(v); setSubCategory(""); setAssetId(""); }}
              options={categories.map((c) => ({ value: c, label: c }))} />
            <Pick label="Sub-category" value={subCategory} allLabel="All sub-categories"
              onChange={(v) => { setSubCategory(v); setAssetId(""); }}
              options={subCategories.map((c) => ({ value: c, label: c }))} />
            <Pick label="Asset" value={assetId} allLabel="All matching assets" onChange={setAssetId} options={assetOptions} />
            <div className="grid gap-1.5 min-w-[120px]">
              <Label className="text-xs">Period</Label>
              <Select value={String(months)} onValueChange={(v) => setMonths(Number(v))}>
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PERIODS.map((m) => <SelectItem key={m} value={String(m)}>Last {m} months</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Checkbox id="asset-report-children" checked={includeChildren} onCheckedChange={(v) => setIncludeChildren(v === true)} />
              <label htmlFor="asset-report-children" className="text-sm">Include child assets (components under the chosen asset)</label>
            </div>
            {canSchedule && (
              <ScheduleReportDialog
                reportType="asset"
                params={scheduleParams}
                title="Schedule asset report"
                description={`Email this asset report (${label}, last ${months} months) automatically at 8:00 AM (UK time).`}
                buttonLabel="Schedule asset report"
              />
            )}
          </div>
        </CardContent>
      </Card>

      <div className="hidden print:block text-sm">
        <strong>Asset report:</strong> {label} · last {months} months
        {report && <> ({day(report.from)} to {day(report.to)})</>}
      </div>

      {isLoading && <p className="text-muted-foreground">Loading asset report…</p>}
      {isError && <p className="text-destructive">Could not load the asset report. Please try again.</p>}

      {report && (
        <>
          <div className="grid gap-3 grid-cols-2 md:grid-cols-3 lg:grid-cols-6">
            <Tile label="Assets covered" value={report.totals.assets} />
            <Tile label="Breakdowns" value={report.totals.breakdowns} />
            <Tile label="Part replacements" value={report.totals.partReplacements} />
            <Tile label="Value of parts replaced" value={showCost ? gbp(report.totals.partsValue) : "–"} />
            <Tile label="Breakdowns predicted, next 30 days" value={report.totals.predictedBreakdowns30} warn={report.totals.predictedBreakdowns30 > 0} />
            <Tile label="Parts to order now" value={report.totals.partsToOrder} warn={report.totals.partsToOrder > 0} />
          </div>

          <Card className="print:shadow-none">
            <CardHeader>
              <CardTitle>Breakdowns and predicted next breakdown</CardTitle>
              <CardDescription>Assets with breakdown history, most at risk first. {report.definitions.predictedBreakdown}</CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {breakdownAssets.length === 0 ? <p className="text-sm text-muted-foreground">No breakdowns recorded on these assets.</p> : (
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>Asset</TableHead><TableHead className="text-right">Breakdowns</TableHead>
                    <TableHead className="text-right">MTBF</TableHead><TableHead className="text-right">MTTR</TableHead>
                    <TableHead>Last</TableHead><TableHead>Predicted next</TableHead><TableHead>Confidence</TableHead>
                    <TableHead className="text-right">Parts</TableHead>{showCost && <TableHead className="text-right">Parts value</TableHead>}
                  </TableRow></TableHeader>
                  <TableBody>
                    {breakdownAssets.map((a) => (
                      <TableRow key={a.assetId} className={a.predictedOverdue ? "bg-amber-50 dark:bg-amber-950/30" : ""}>
                        <TableCell><div className="font-medium">{a.name}</div><div className="text-xs text-muted-foreground">{[a.assetId, a.location].filter(Boolean).join(" · ")}</div></TableCell>
                        <TableCell className="text-right">{a.breakdowns}<span className="text-xs text-muted-foreground"> / {a.breakdownsAllTime}</span></TableCell>
                        <TableCell className="text-right">{a.mtbfDays === null ? "–" : `${a.mtbfDays} d`}</TableCell>
                        <TableCell className="text-right">{a.mttrHours === null ? "–" : `${a.mttrHours} h`}</TableCell>
                        <TableCell>{day(a.lastBreakdown)}</TableCell>
                        <TableCell>
                          {a.predictedNextBreakdown ? (
                            <span className="inline-flex items-center gap-1">
                              {a.predictedOverdue && <AlertTriangle className="size-3.5 text-amber-600" />}
                              {day(a.predictedNextBreakdown)}{a.predictedOverdue && <span className="text-xs text-amber-700"> overdue</span>}
                            </span>
                          ) : <span className="text-xs text-muted-foreground">Not enough history</span>}
                        </TableCell>
                        <TableCell>{a.confidence ? <Badge variant="outline">{a.confidence}</Badge> : "–"}</TableCell>
                        <TableCell className="text-right">{a.partsReplaced}</TableCell>
                        {showCost && <TableCell className="text-right">{gbp(a.partsValue)}</TableCell>}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
              <p className="text-xs text-muted-foreground mt-2">Breakdowns column: in the period / all time.</p>
            </CardContent>
          </Card>

          <Card className="print:shadow-none">
            <CardHeader>
              <CardTitle>Parts replaced</CardTitle>
              <CardDescription>{report.definitions.replacement} Sorted by value.</CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {parts.length === 0 ? <p className="text-sm text-muted-foreground">No parts were issued to jobs on these assets in the period.</p> : (
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>Asset</TableHead><TableHead>Part</TableHead>
                    <TableHead className="text-right">Times</TableHead><TableHead className="text-right">Qty</TableHead>
                    {showCost && <TableHead className="text-right">Value</TableHead>}
                    <TableHead>First</TableHead><TableHead>Last</TableHead><TableHead className="text-right">Every</TableHead>
                    <TableHead>Next due</TableHead><TableHead className="text-right">Next 90 days</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {parts.map((p) => (
                      <TableRow key={`${p.assetId}-${p.partId}`}>
                        <TableCell><div className="font-medium">{p.assetName}</div><div className="text-xs text-muted-foreground">{p.assetId}</div></TableCell>
                        <TableCell><div>{p.partName}</div><div className="text-xs text-muted-foreground">{p.partId}</div></TableCell>
                        <TableCell className="text-right">{p.timesReplaced}<span className="text-xs text-muted-foreground"> / {p.timesReplacedAllTime}</span></TableCell>
                        <TableCell className="text-right">{p.quantity} {p.unit}</TableCell>
                        {showCost && <TableCell className="text-right">{gbp(p.value)}</TableCell>}
                        <TableCell>{day(p.firstReplaced)}</TableCell>
                        <TableCell>{day(p.lastReplaced)}</TableCell>
                        <TableCell className="text-right">{p.intervalDays === null ? "–" : `~${p.intervalDays} d`}</TableCell>
                        <TableCell>{day(p.nextDue)}</TableCell>
                        <TableCell className="text-right">{p.intervalDays === null ? "–" : p.forecast90}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
              <p className="text-xs text-muted-foreground mt-2">Times column: in the period / all time. {report.definitions.interval}</p>
            </CardContent>
          </Card>

          <Card className="print:shadow-none">
            <CardHeader>
              <CardTitle>Predicted part usage</CardTitle>
              <CardDescription>{report.definitions.forecast} {report.definitions.orderNow}</CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {usage.length === 0 ? <p className="text-sm text-muted-foreground">Not enough replacement history yet. Each part needs at least 2 replacements on an asset before usage can be predicted.</p> : (
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>Part</TableHead><TableHead className="text-right">Assets</TableHead>
                    <TableHead className="text-right">On hand</TableHead><TableHead className="text-right">Min</TableHead>
                    <TableHead className="text-right">Next 30 d</TableHead><TableHead className="text-right">Next 90 d</TableHead>
                    <TableHead className="text-right">Next 12 m</TableHead>{showCost && <TableHead className="text-right">12 m value</TableHead>}
                    <TableHead>Next needed</TableHead><TableHead className="text-right">Lead time</TableHead><TableHead>Status</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {usage.map((u) => (
                      <TableRow key={u.partId} className={u.orderNow ? "bg-amber-50 dark:bg-amber-950/30" : ""}>
                        <TableCell><div className="font-medium">{u.partName}</div><div className="text-xs text-muted-foreground">{u.partId}</div></TableCell>
                        <TableCell className="text-right">{u.assets}</TableCell>
                        <TableCell className="text-right">{u.onHand}</TableCell>
                        <TableCell className="text-right">{u.minStock}</TableCell>
                        <TableCell className="text-right">{u.next30}</TableCell>
                        <TableCell className="text-right">{u.next90}</TableCell>
                        <TableCell className="text-right">{u.next365}</TableCell>
                        {showCost && <TableCell className="text-right">{gbp(u.value365)}</TableCell>}
                        <TableCell>{day(u.nextDue)}</TableCell>
                        <TableCell className="text-right">{u.leadTimeDays} d</TableCell>
                        <TableCell>{u.orderNow ? <Badge className="bg-amber-500 hover:bg-amber-500">Order now</Badge> : <Badge variant="outline">OK</Badge>}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          <Card className="print:shadow-none">
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2"><Info className="size-4" /> How these figures are worked out</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-2 text-sm md:grid-cols-2">
                {[
                  ["MTBF (mean time between failures)", report.definitions.mtbf],
                  ["MTTR (mean time to repair)", report.definitions.mttr],
                  ["Predicted next breakdown", report.definitions.predictedBreakdown],
                  ["Part replacement", report.definitions.replacement],
                  ["Replacement interval", report.definitions.interval],
                  ["Predicted usage", report.definitions.forecast],
                  ["Order now", report.definitions.orderNow],
                ].map(([k, v]) => (
                  <div key={k}><dt className="font-medium">{k}</dt><dd className="text-muted-foreground">{v}</dd></div>
                ))}
              </dl>
              <p className="text-xs text-muted-foreground mt-3">Predictions are estimates from recorded breakdown jobs and parts issued to jobs. The more history you record, the better they get.</p>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
