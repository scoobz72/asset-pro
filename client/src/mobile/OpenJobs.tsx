import { useMemo, useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useCurrentUser } from "@/hooks/use-auth";
import { matchesSearch } from "@/lib/search";
import { cn } from "@/lib/utils";
import { JOB_TYPE_SHORT } from "@shared/constants";
import { Chip, Empty, Icon, Screen, Segments, Spinner, TopBar, enc, inputCls, patch, priorityTone, refreshMobile, useRun } from "./ui";

type OpenJob = {
  id: string; title: string; status: string; priority: string; type: string | null; dueDate: string | null;
  assetId: string | null; assetName: string | null; locationName: string | null;
  assigneeId: number | null; assigneeName: string | null; overdue: boolean;
};

const fmtDate = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "");

/** Team board: every unfinished job, so an engineer can pick up work and take it. */
export default function OpenJobs() {
  const { data: me } = useCurrentUser();
  const { data: list = [], isLoading, refetch } = useQuery<OpenJob[]>({ queryKey: ["/api/me/open-jobs"], refetchOnWindowFocus: true, staleTime: 15_000 });
  const [view, setView] = useState<"unassigned" | "all">("unassigned");
  const [q, setQ] = useState("");
  const { busy, run } = useRun();
  const [taking, setTaking] = useState<string | null>(null);

  const unassigned = list.filter((j) => !j.assigneeId);
  const shown = useMemo(() => (view === "unassigned" ? unassigned : list)
    .filter((j) => matchesSearch(q, j.id, j.title, j.assetName, j.assetId, j.locationName, j.assigneeName, j.priority, j.type, j.status)),
  [view, list, unassigned, q]);

  const take = async (j: OpenJob) => {
    if (!me) return;
    setTaking(j.id);
    await run(() => patch(`/api/jobs/${enc(j.id)}`, { assigneeId: me.id }), `${j.id} is yours`);
    setTaking(null);
    refreshMobile("/api/me/open-jobs");
    refetch();
  };

  return (
    <Screen header={<TopBar title="Open jobs" sub={`${unassigned.length} unassigned · ${list.length} open`} back="/m" />}>
      <div className="p-4 flex flex-col gap-3">
        <Segments value={view} onChange={setView} options={[
          { value: "unassigned", label: `Unassigned ${unassigned.length}` },
          { value: "all", label: `All open ${list.length}` },
        ]} />
        <label className="relative">
          <span className="sr-only">Search open jobs</span>
          <Icon name="search" className="absolute left-3 top-3.5 text-[#4B5E73]" />
          <input className={cn(inputCls, "pl-10")} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search job, asset, line, engineer" />
        </label>

        {isLoading && <div className="py-10 flex justify-center"><Spinner /></div>}
        {!isLoading && shown.length === 0 && (
          <Empty icon="check" title={view === "unassigned" ? "No unassigned jobs" : "No open jobs"}>
            {q ? "Nothing matches your search." : view === "unassigned" ? "Every open job has an engineer. Check All open to see who has what." : "Nothing to do right now."}
          </Empty>
        )}

        {shown.map((j) => {
          const mine = !!me && j.assigneeId === me.id;
          return (
            <div key={j.id} className="bg-white rounded-2xl shadow-[0_1px_3px_rgba(16,42,69,0.08)] flex items-stretch">
              <Link href={`/m/job/${enc(j.id)}`} className="min-w-0 flex-1 px-4 py-3 flex flex-col gap-1 active:bg-[#F9FAFB] rounded-l-2xl">
                <span className="flex items-center gap-2 text-xs">
                  <span className="font-mono text-[#4B5E73]">{j.id}</span>
                  <Chip tone={j.type === "Planned" ? "blue" : priorityTone(j.priority)}>
                    {(j.type && JOB_TYPE_SHORT[j.type as keyof typeof JOB_TYPE_SHORT]) ?? j.type ?? "Job"} · {j.priority}
                  </Chip>
                  {j.overdue && <span className="ml-auto font-semibold text-red-700">Overdue {fmtDate(j.dueDate)}</span>}
                  {!j.overdue && j.dueDate && <span className="ml-auto text-[#4B5E73]">Due {fmtDate(j.dueDate)}</span>}
                </span>
                <span className="font-semibold leading-snug">{j.title}</span>
                {(j.assetName || j.assetId) && <span className="text-xs text-[#4B5E73] truncate">{[j.assetName, j.assetId, j.locationName].filter(Boolean).join(" · ")}</span>}
                <span className={cn("text-xs", j.assigneeId ? "text-[#4B5E73]" : "text-[#B45309] font-semibold")}>
                  {mine ? "Assigned to you" : j.assigneeName ? `Assigned to ${j.assigneeName}` : "Unassigned"} · {j.status}
                </span>
              </Link>
              {!j.assigneeId && me && (
                <button type="button" disabled={busy} onClick={() => take(j)}
                  className="shrink-0 w-20 rounded-r-2xl border-l border-[#E5EAF0] text-sm font-bold text-[#1D4ED8] active:bg-[#EFF6FF] disabled:opacity-50"
                  aria-label={`Take ${j.id}`} data-testid={`button-take-${j.id}`}>
                  {taking === j.id ? "…" : "Take"}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </Screen>
  );
}
