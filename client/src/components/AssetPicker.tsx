import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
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
 * Choose an asset by narrowing down: site → line (or other area) → asset, or by typing to
 * search (name, ID, category, line). The assets show as a scrolling list, not a dropdown,
 * so long lists fit on any screen.
 * An asset counts as on a line if its own location is that line, or its parent asset's is
 * (so components of a machine on the line show up too).
 */
export function AssetPicker({
  value, onChange, allowNone = true, noneLabel = "No asset", testId = "select-asset", invalid = false,
}: {
  value: string | null;
  onChange: (assetId: string | null) => void;
  allowNone?: boolean;
  noneLabel?: string;
  testId?: string;
  /** Show the field in its error state (e.g. a required field left empty). */
  invalid?: boolean;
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

  const q = query.trim().toLowerCase();
  const shown = useMemo(() => assets.filter((a) => {
    if (q) {
      const loc = placeOf(a);
      const text = [a.name, a.id, a.category, a.subCategory, loc?.name, a.parentAssetId ? byId.get(a.parentAssetId)?.name : null]
        .filter(Boolean).join(" ").toLowerCase();
      if (!q.split(/\s+/).every((w) => text.includes(w))) return false;
    } else if (a.id === value) return true;
    if (locationId === ALL && siteId === ALL) return true;
    const loc = placeOf(a);
    if (!loc) return false;
    if (locationId !== ALL) {
      return loc.id === locationId || a.locationId === locationId;
    }
    return loc.siteId === siteId;
  }).sort((a, b) => a.name.localeCompare(b.name)), [assets, siteId, locationId, value, q]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the chosen asset in view when the list opens or the filters change.
  useEffect(() => {
    if (!value || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(`[data-asset-id="${CSS.escape(value)}"]`);
    if (el) el.scrollIntoView({ block: "nearest" });
  }, [value, siteId, locationId]);
  const selected = value ? byId.get(value) : undefined;

  const pickSite = (v: string) => {
    setSiteId(v);
    setLocationId(ALL);
  };

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        {sites.length > 1 && (
          <Select value={siteId} onValueChange={pickSite}>
            <SelectTrigger data-testid={`${testId}-site`} aria-label="Site"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All sites</SelectItem>
              {sites.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        <Select value={locationId} onValueChange={setLocationId}>
          <SelectTrigger data-testid={`${testId}-line`} aria-label="Line or area" className={sites.length > 1 ? "" : "col-span-2"}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All lines and areas</SelectItem>
            {siteLocations.map((l) => (
              <SelectItem key={l.id} value={l.id}>
                {l.name}{l.type && l.type !== "Line" ? ` (${l.type})` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="relative">
        <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
        <Input className="pl-8 pr-8" placeholder="Search assets by name, ID, category or line" value={query}
          onChange={(e) => setQuery(e.target.value)} aria-label="Search assets" data-testid={`${testId}-search`} />
        {query && (
          <button type="button" className="absolute right-2 top-2.5 text-muted-foreground hover:text-foreground" aria-label="Clear search" onClick={() => setQuery("")}>
            <X className="size-4" />
          </button>
        )}
      </div>
      <div ref={listRef} role="listbox" aria-label="Asset" data-testid={testId}
        className={cn("max-h-60 overflow-y-auto overscroll-contain rounded-md border bg-background", invalid && "border-destructive")}>
        {allowNone && !q && (
          <AssetOption id={NONE} selected={!value} onPick={() => onChange(null)} title={noneLabel} />
        )}
        {shown.map((a) => {
          const loc = placeOf(a);
          return (
            <AssetOption key={a.id} id={a.id} selected={a.id === value} onPick={() => onChange(a.id)} title={a.name}
              sub={[a.id, [a.category, a.subCategory].filter(Boolean).join(" › "), locationId === ALL ? loc?.name : null].filter(Boolean).join(" · ")} />
          );
        })}
        {shown.length === 0 && (
          <p className="p-3 text-sm text-muted-foreground">{q ? `No assets match "${query.trim()}"${locationId !== ALL || siteId !== ALL ? " here. Try All lines and areas." : "."}` : "No assets here."}</p>
        )}
      </div>
      {selected && (
        <p className="text-xs"><span className="text-muted-foreground">Selected:</span> <strong>{selected.name}</strong> <span className="font-mono text-muted-foreground">({selected.id})</span></p>
      )}
      {locationId !== ALL && (
        <p className="text-xs text-muted-foreground">
          {shown.length} asset{shown.length === 1 ? "" : "s"} {q ? "matching" : "on"} {locById.get(locationId)?.name ?? "this line"}
        </p>
      )}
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
