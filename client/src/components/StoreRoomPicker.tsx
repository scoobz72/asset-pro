/**
 * Choose the store room a stock movement or order line is for. Lists the part's store rooms with
 * their stock; with `allowNew`, other store rooms can be picked too (stock coming in to a room
 * the part isn't kept in yet). Shows nothing for a part in one store room or none, unless `always`.
 */
import { useStoreRooms, type PartStockRow } from "@/hooks/use-data";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { StoreRoom } from "@shared/schema";

export function StoreRoomPicker({
  rooms, value, onChange, allowNew = false, always = false, label = "Store room", invalid = false, testId = "select-store-room", unit = "",
  compact = false,
}: {
  /** The part's store-room rows. */
  rooms: PartStockRow[];
  value: string | null;
  onChange: (storeRoomId: string | null) => void;
  allowNew?: boolean;
  always?: boolean;
  label?: string | null;
  invalid?: boolean;
  testId?: string;
  unit?: string;
  compact?: boolean;
}) {
  const { data: all = [] } = useStoreRooms();
  const others = (all as StoreRoom[]).filter((r) => !rooms.some((x) => x.storeRoomId === r.id));
  if (!always && rooms.length <= 1 && !(allowNew && rooms.length === 0 && others.length > 1)) return null;
  const needed = rooms.length > 1 && !value;
  return (
    <div className={cn("grid gap-1.5", compact && "gap-1")}>
      {label && <Label className={cn((invalid || needed) && "text-destructive")}>{label}{rooms.length > 1 ? " *" : ""}</Label>}
      <Select value={value ?? ""} onValueChange={(v) => onChange(v || null)}>
        <SelectTrigger className={cn((invalid || needed) && "border-destructive", compact && "h-8")} data-testid={testId}>
          <SelectValue placeholder={rooms.length > 1 ? `Kept in ${rooms.length} store rooms – choose one` : "Choose a store room"} />
        </SelectTrigger>
        <SelectContent>
          {rooms.length > 0 && (
            <SelectGroup>
              {allowNew && <SelectLabel>Kept in</SelectLabel>}
              {rooms.map((r) => (
                <SelectItem key={r.storeRoomId} value={r.storeRoomId}>
                  {r.storeRoomName} · {r.stock}{unit ? ` ${unit}` : ""} in stock{r.minStock ? ` (min ${r.minStock})` : ""}{r.binId ? ` · ${r.binId}` : ""}
                </SelectItem>
              ))}
            </SelectGroup>
          )}
          {allowNew && others.length > 0 && (
            <SelectGroup>
              <SelectLabel>Other store rooms</SelectLabel>
              {others.map((r) => <SelectItem key={r.id} value={r.id}>{r.name} · not kept here yet</SelectItem>)}
            </SelectGroup>
          )}
        </SelectContent>
      </Select>
    </div>
  );
}
