import { useEffect, useMemo, useState } from "react";
import { useAssets, useLocations, useSites } from "@/hooks/use-data";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const ALL = "__all__";
const NONE = "__none__";

type Site = { id: string; name: string };
type Loc = { id: string; name: string; siteId: string; type: string | null };
type AssetRow = { id: string; name: string; locationId: string | null; parentAssetId: string | null };

/** Lines first, then other areas, each alphabetically. */
function sortLocations(a: Loc, b: Loc) {
  const rank = (l: Loc) => (l.type === "Line" ? 0 : 1);
  return rank(a) - rank(b) || a.name.localeCompare(b.name);
}

/**
 * Choose an asset by narrowing down: site → line (or other area) → asset.
 * An asset counts as on a line if its own location is that line, or its parent asset's is
 * (so components of a machine on the line show up too).
 */
export function AssetPicker({
  value, onChange, allowNone = true, noneLabel = "No asset", testId = "select-asset",
}: {
  value: string | null;
  onChange: (assetId: string | null) => void;
  allowNone?: boolean;
  noneLabel?: string;
  testId?: string;
}) {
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

  const shown = useMemo(() => assets.filter((a) => {
    if (a.id === value) return true;
    if (locationId === ALL && siteId === ALL) return true;
    const loc = placeOf(a);
    if (!loc) return false;
    if (locationId !== ALL) {
      return loc.id === locationId || a.locationId === locationId;
    }
    return loc.siteId === siteId;
  }).sort((a, b) => a.name.localeCompare(b.name)), [assets, siteId, locationId, value]); // eslint-disable-line react-hooks/exhaustive-deps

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
      <Select value={value ?? NONE} onValueChange={(v) => onChange(v === NONE ? null : v)}>
        <SelectTrigger data-testid={testId} aria-label="Asset">
          <SelectValue placeholder="Select asset" />
        </SelectTrigger>
        <SelectContent>
          {allowNone && <SelectItem value={NONE}>{noneLabel}</SelectItem>}
          {shown.map((a) => <SelectItem key={a.id} value={a.id}>{a.name} ({a.id})</SelectItem>)}
        </SelectContent>
      </Select>
      {locationId !== ALL && (
        <p className="text-xs text-muted-foreground">
          {shown.length} asset{shown.length === 1 ? "" : "s"} on {locById.get(locationId)?.name ?? "this line"}
        </p>
      )}
    </div>
  );
}
