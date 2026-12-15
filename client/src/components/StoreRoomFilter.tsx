/** "Store rooms" filter: a tick box per store room plus Select all. `null` means every store room. */
import { Warehouse } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useSites, useStoreRooms } from "@/hooks/use-data";
import type { Site, StoreRoom } from "@shared/schema";

export function StoreRoomFilter({ value, onChange, testId = "button-store-room-filter" }: {
  value: string[] | null; onChange: (ids: string[] | null) => void; testId?: string;
}) {
  const { data: roomsData = [] } = useStoreRooms();
  const { data: sitesData = [] } = useSites();
  const rooms = roomsData as StoreRoom[];
  const sites = sitesData as Site[];
  if (rooms.length === 0) return null;
  const chosen = value ?? rooms.map((r) => r.id);
  const all = chosen.length === rooms.length;
  const set = (ids: string[]) => onChange(ids.length === rooms.length ? null : ids);
  const toggle = (id: string, on: boolean) => set(on ? Array.from(new Set([...chosen, id])) : chosen.filter((x) => x !== id));
  const label = all ? "All store rooms" : chosen.length === 1 ? rooms.find((r) => r.id === chosen[0])?.name ?? "1 store room" : `${chosen.length} store rooms`;
  const bySite = sites.length > 1
    ? sites.map((s) => ({ site: s, rooms: rooms.filter((r) => r.siteId === s.id) })).filter((g) => g.rooms.length)
    : [{ site: null as Site | null, rooms }];

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" className={!all ? "border-primary/50" : undefined} data-testid={testId}>
          <Warehouse className="mr-2 size-4" />{label}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <label className="flex items-center gap-3 px-3 py-2.5 border-b font-semibold text-sm cursor-pointer">
          <Checkbox checked={all ? true : chosen.length ? "indeterminate" : false} onCheckedChange={(v) => set(v === true ? rooms.map((r) => r.id) : [])} data-testid="checkbox-all-store-rooms" />
          Select all
        </label>
        <div className="max-h-72 overflow-y-auto py-1">
          {bySite.map(({ site, rooms: list }) => (
            <div key={site?.id ?? "all"}>
              {site && <p className="px-3 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{site.name}</p>}
              {list.map((r) => (
                <label key={r.id} className="flex items-center gap-3 px-3 py-2 text-sm cursor-pointer hover:bg-accent">
                  <Checkbox checked={chosen.includes(r.id)} onCheckedChange={(v) => toggle(r.id, v === true)} data-testid={`checkbox-room-${r.id}`} />
                  <span className="min-w-0 truncate">{r.name}</span>
                  <span className="ml-auto font-mono text-[11px] text-muted-foreground">{r.id}</span>
                </label>
              ))}
            </div>
          ))}
        </div>
        {chosen.length === 0 && <p className="px-3 py-2 border-t text-xs text-destructive">Tick at least one store room.</p>}
      </PopoverContent>
    </Popover>
  );
}
