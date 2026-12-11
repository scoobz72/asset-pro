import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { useAssets, useLocations, useSites } from "@/hooks/use-data";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const ALL = "__all__";
const NONE = "__none__";

type Site = { id: string; name: string };
type Loc = { id: string; name: string; siteId: string; type: string | null };
type AssetRow = {
  id: string; name: string; locationId: string | null; parentAssetId: string | null;
  category?: string | null; subCategory?: string | null; status?: string | null;
};

/** Lines first, then other areas, each alphabetically. */
function sortLocations(a: Loc, b: Loc) {
  const rank = (l: Loc) => (l.type === "Line" ? 0 : 1);
  return rank(a) - rank(b) || a.name.localeCompare(b.name);
}

/**
 * Choose an asset. The filters (Site, Line / Location, Category, Sub-category) sit in their
 * own labelled box above the Asset field, so it's clear the line is where the asset is and
 * not the asset itself. Typing in the Asset search matches name, ID, category or line.
 * The assets show as a scrolling list, not a dropdown, so long lists fit on any screen.
 * An asset counts as on a line if its own location is that line, or its parent asset's is
 * (so components of a machine on the line show up too).
 */
export function AssetPicker({
  value, onChange, allowNone = true, noneLabel = "No asset", testId = "select-asset", invalid = false,
  label = "Asset", required = false, onPlaceChange,
}: {
  value: string | null;
  onChange: (assetId: string | null) => void;
  allowNone?: boolean;
  noneLabel?: string;
  testId?: string;
  /** Show the field in its error state (e.g. a required field left empty). */
  invalid?: boolean;
  /** Label over the asset list. */
  label?: string;
  required?: boolean;
  /** Called with the line / location name of the asset picked (for forms that record the area). */
  onPlaceChange?: (place: string | null) => void;
}) {
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const { data: sitesData = [] } = useSites();
  const { data: locationsData = [] } = useLocations();
  const { data: assetsData = [] } = useAssets();
  const sites = sitesData as Site[];
  const locations = locationsData as Loc[];
  const assets = assetsData as AssetRow[];

  const [siteId, setSiteId] = useState<string>(ALL);
  const [locationId, setLocationId] = useState<string>(ALL);
  const [category, setCategory] = useState<string>(ALL);
  const [subCategory, setSubCategory] = useState<string>(ALL);

  const byId = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets]);
  const locById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);
  /** The location that places an asset: its own, or its parent's. */
  const placeOf = (a: AssetRow): Loc | undefined =>
    (a.locationId ? locById.get(a.locationId) : undefined)
    ?? (a.parentAssetId && byId.get(a.parentAssetId)?.locationId ? locById.get(byId.get(a.parentAssetId)!.locationId!) : undefined);

  // When an existing asset is shown (e.g. editing a job), start the filters on its line.
  useEffect(() => {
    if (!value) return;
    const a = byId.get(value);
    if (!a) return;
    const loc = placeOf(a);
    if (!loc) return;
    setSiteId((cur) => (cur === ALL || cur === loc.siteId ? loc.siteId : cur));
    setLocationId((cur) => (cur === ALL ? loc.id : cur));
  }, [value, byId, locById]); // eslint-disable-line react-hooks/exhaustive-deps

  const siteLocations = useMemo(
    () => locations.filter((l) => siteId === ALL || l.siteId === siteId).sort(sortLocations),
    [locations, siteId],
  );

  /** Assets in the chosen site / line (before category and search). */
  const placed = useMemo(() => assets.filter((a) => {
    if (locationId === ALL && siteId === ALL) return true;
    const loc = placeOf(a);
    if (!loc) return false;
    if (locationId !== ALL) return loc.id === locationId || a.locationId === locationId;
    return loc.siteId === siteId;
  }), [assets, siteId, locationId]); // eslint-disable-line react-hooks/exhaustive-deps

  const categories = useMemo(() => uniq(placed.map((a) => a.category)), [placed]);
  const subCategories = useMemo(
    () => uniq(placed.filter((a) => category === ALL || a.category === category).map((a) => a.subCategory)),
    [placed, category],
  );

  const q = query.trim().toLowerCase();
  const shown = useMemo(() => placed.filter((a) => {
    if (category !== ALL && a.category !== category) return false;
    if (subCategory !== ALL && a.subCategory !== subCategory) return false;
    if (!q) return true;
    const loc = placeOf(a);
    const text = [a.name, a.id, a.category, a.subCategory, loc?.name, a.parentAssetId ? byId.get(a.parentAssetId)?.name : null]
      .filter(Boolean).join(" ").toLowerCase();
    return q.split(/\s+/).every((w) => text.includes(w));
  }).sort((a, b) => a.name.localeCompare(b.name)), [placed, category, subCategory, q]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the chosen asset in view when the list opens or the filters change.
  useEffect(() => {
    if (!value || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(`[data-asset-id="${CSS.escape(value)}"]`);
    if (el) el.scrollIntoView({ block: "nearest" });
  }, [value, siteId, locationId, category, subCategory]);
  const selected = value ? byId.get(value) : undefined;
  const selectedPlace = selected ? placeOf(selected) : undefined;

  const pick = (id: string | null) => {
    onChange(id);
    if (onPlaceChange) {
      const a = id ? byId.get(id) : undefined;
      onPlaceChange(a ? placeOf(a)?.name ?? null : null);
    }
  };
  const pickSite = (v: string) => {
    setSiteId(v);
    setLocationId(ALL);
  };
  const pickCategory = (v: string) => {
    setCategory(v);
    setSubCategory(ALL);
  };
  const filtered = siteId !== ALL || locationId !== ALL || category !== ALL || subCategory !== ALL;
  const clearFilters = () => {
    setSiteId(ALL); setLocationId(ALL); setCategory(ALL); setSubCategory(ALL);
  };

  return (
    <div className="space-y-3">
      <fieldset className="rounded-md border bg-muted/30 p-3 space-y-2">
        <div className="flex items-center justify-between">
          <legend className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Find the asset</legend>
          {filtered && (
            <button type="button" className="text-xs text-primary hover:underline" onClick={clearFilters} data-testid={`${testId}-clear-filters`}>
              Clear filters
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {sites.length > 1 && (
            <FilterField label="Site">
              <Select value={siteId} onValueChange={pickSite}>
                <SelectTrigger data-testid={`${testId}-site`} aria-label="Site"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All sites</SelectItem>
                  {sites.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </FilterField>
          )}
          <FilterField label="Line / Location" className={sites.length > 1 ? "" : "sm:col-span-2"}>
            <Select value={locationId} onValueChange={setLocationId}>
              <SelectTrigger data-testid={`${testId}-line`} aria-label="Line or location"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All lines and locations</SelectItem>
                {siteLocations.map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.name}{l.type && l.type !== "Line" ? ` (${l.type})` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FilterField>
          <FilterField label="Category">
            <Select value={category} onValueChange={pickCategory}>
              <SelectTrigger data-testid={`${testId}-category`} aria-label="Asset category"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All categories</SelectItem>
                {categories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          </FilterField>
          <FilterField label="Sub-category">
            <Select value={subCategory} onValueChange={setSubCategory} disabled={subCategories.length === 0}>
              <SelectTrigger data-testid={`${testId}-subcategory`} aria-label="Asset sub-category"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All sub-categories</SelectItem>
                {subCategories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          </FilterField>
        </div>
      </fieldset>

      <div className="space-y-2">
        <Label className={cn(invalid && "text-destructive")}>{label}{required ? " *" : ""}</Label>
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input className="pl-8 pr-8" placeholder="Search by asset name or ID" value={query}
            onChange={(e) => setQuery(e.target.value)} aria-label="Search assets" data-testid={`${testId}-search`} />
          {query && (
            <button type="button" className="absolute right-2 top-2.5 text-muted-foreground hover:text-foreground" aria-label="Clear search" onClick={() => setQuery("")}>
              <X className="size-4" />
            </button>
          )}
        </div>
        <div ref={listRef} role="listbox" aria-label={label} data-testid={testId}
          className={cn("max-h-60 overflow-y-auto overscroll-contain rounded-md border bg-background", invalid && "border-destructive")}>
          {allowNone && !q && (
            <AssetOption id={NONE} selected={!value} onPick={() => pick(null)} title={noneLabel} />
          )}
          {shown.map((a) => (
            <AssetOption key={a.id} id={a.id} selected={a.id === value} onPick={() => pick(a.id)} title={a.name} sub={a.id} />
          ))}
          {shown.length === 0 && (
            <p className="p-3 text-sm text-muted-foreground">
              {q ? `No assets match "${query.trim()}"` : "No assets match these filters"}{filtered ? ". Try clearing the filters." : "."}
            </p>
          )}
        </div>
        <p className="text-xs text-muted-foreground">{shown.length} asset{shown.length === 1 ? "" : "s"}{filtered || q ? " match" : ""}</p>
      </div>

      {selected && (
        <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-0.5 rounded-md border px-3 py-2 text-xs" data-testid={`${testId}-selected`}>
          <dt className="text-muted-foreground">Asset</dt>
          <dd><strong>{selected.name}</strong> <span className="font-mono text-muted-foreground">({selected.id})</span></dd>
          <dt className="text-muted-foreground">Category</dt>
          <dd>{selected.category || "—"}</dd>
          <dt className="text-muted-foreground">Sub-category</dt>
          <dd>{selected.subCategory || "—"}</dd>
          <dt className="text-muted-foreground">Line / Location</dt>
          <dd>{selectedPlace?.name ?? "—"}</dd>
        </dl>
      )}
    </div>
  );
}

function uniq(values: (string | null | undefined)[]) {
  return Array.from(new Set(values.filter((v): v is string => !!v && v.trim() !== ""))).sort((a, b) => a.localeCompare(b));
}

function FilterField({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("space-y-1", className)}>
      <span className="block text-xs font-medium">{label}</span>
      {children}
    </div>
  );
}

function AssetOption({ id, title, sub, selected, onPick }: { id: string; title: string; sub?: string; selected: boolean; onPick: () => void }) {
  return (
    <button type="button" role="option" aria-selected={selected} data-asset-id={id} onClick={onPick}
      className={cn("w-full text-left flex items-start gap-2 px-3 py-2 border-b last:border-b-0 hover:bg-muted/60 focus:bg-muted/60 focus:outline-none",
        selected && "bg-primary/10 hover:bg-primary/15")}>
      <Check className={cn("size-4 mt-0.5 shrink-0", selected ? "text-primary" : "invisible")} />
      <span className="min-w-0">
        <span className="block text-sm font-medium leading-snug break-words">{title}</span>
        {sub && <span className="block text-xs text-muted-foreground break-words">{sub}</span>}
      </span>
    </button>
  );
}
