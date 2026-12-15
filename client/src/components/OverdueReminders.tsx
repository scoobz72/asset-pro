/**
 * Overdue asset audits and cycle counts: a banner on every page until the person acknowledges
 * it (server/reminders.ts). A newly overdue item brings it back.
 */
import { useQuery, useMutation } from "@tanstack/react-query";
import { Link } from "wouter";
import { AlertTriangle, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiRequest, queryClient } from "@/lib/queryClient";

export type Reminder = {
  kind: "audits" | "cycle";
  total: number;
  unacknowledged: number;
  never: number;
  oldest: string | null;
  items: { id: string; label: string; date: string | null }[];
  link: string;
};

const fmt = (ymd: string) => new Date(`${ymd}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function reminderText(r: Reminder) {
  const what = r.kind === "audits"
    ? `${r.total} asset audit${r.total === 1 ? " is" : "s are"} overdue`
    : `${r.total} bin${r.total === 1 ? " is" : "s are"} overdue a cycle count`;
  const extra = [
    r.kind === "cycle" && r.never ? `${r.never} never counted` : null,
    r.oldest ? `oldest due ${fmt(r.oldest)}` : null,
  ].filter(Boolean).join(", ");
  return extra ? `${what} (${extra})` : what;
}

export function useReminders(enabled = true) {
  const { data = [] } = useQuery<Reminder[]>({ queryKey: ["/api/reminders"], enabled, refetchInterval: 5 * 60_000, refetchOnWindowFocus: true });
  const ack = useMutation({
    mutationFn: async (kind: Reminder["kind"]) => { await apiRequest("POST", `/api/reminders/${kind}/ack`, {}); },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["/api/reminders"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/menu-counts"] });
    },
  });
  return { active: data.filter((r) => r.unacknowledged > 0), acknowledge: (kind: Reminder["kind"]) => ack.mutate(kind), busy: ack.isPending };
}

export function OverdueReminders({ enabled }: { enabled: boolean }) {
  const { active, acknowledge, busy } = useReminders(enabled);
  if (!active.length) return null;
  return (
    <div className="print:hidden border-b border-amber-200 bg-amber-50" role="status" aria-live="polite" data-testid="overdue-reminders">
      {active.map((r) => (
        <div key={r.kind} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 md:px-6 py-2.5 text-sm text-amber-900">
          <span className="flex items-center gap-2 font-medium flex-1 min-w-[240px]">
            <AlertTriangle className="size-4 shrink-0 text-[#F28C28]" />
            {reminderText(r)}
          </span>
          <span className="flex gap-2">
            <Link href={r.link}>
              <Button size="sm" variant="outline" className="h-8 bg-white" data-testid={`button-reminder-view-${r.kind}`}>View</Button>
            </Link>
            <Button size="sm" variant="brand" className="h-8" disabled={busy} onClick={() => acknowledge(r.kind)} data-testid={`button-reminder-ack-${r.kind}`}>
              <Check className="mr-1.5 size-4" />Acknowledge
            </Button>
          </span>
        </div>
      ))}
    </div>
  );
}
