import Layout from "@/components/Layout";
import { matchesSearch, useSearchParam, useUrlFilter } from "@/lib/search";
import { Link } from "wouter";
import { useState } from "react";
import { useJobs, useUsers, useTemplates, useAssets, useLocations, useCreateMutation, useUpdateMutation, useDeleteMutation } from "@/hooks/use-data";
import { AssetPicker } from "@/components/AssetPicker";
import { TemplatePicker, typeShort } from "@/components/JobTemplates";
import { JOB_TYPES, JOB_TYPE_LABELS } from "@shared/constants";
import { 
  Table, 
  TableBody, 
  TableCell, 
  TableHead, 
  TableHeader, 
  TableRow 
} from "@/components/ui/table";
import { 
  DropdownMenu, 
  DropdownMenuCheckboxItem, 
  DropdownMenuContent, 
  DropdownMenuItem, 
  DropdownMenuLabel, 
  DropdownMenuSeparator, 
  DropdownMenuTrigger 
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { 
  Dialog, 
  DialogContent, 
  DialogDescription, 
  DialogFooter, 
  DialogHeader, 
  DialogTitle, 
  DialogTrigger 
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { 
  Select, 
  SelectContent, 
  SelectItem, 
  SelectTrigger, 
  SelectValue 
} from "@/components/ui/select";
import { format } from "date-fns";
import { 
  Filter, 
  MoreHorizontal, 
  Plus, 
  Search, 
  ArrowUpDown,
  Loader2
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";

const FIELD_LABELS: Record<string, string> = {
  title: "Title", asset: "Asset", type: "Type", template: "Template", priority: "Priority", assignee: "Assignee",
};

export default function Jobs() {
  const [searchTerm, setSearchTerm] = useSearchParam();
  const STATUSES = ["Not completed", "Overdue", "Open", "Scheduled", "In Progress", "Completed"];
  const [statusFilter, setStatusFilter] = useUrlFilter<string | null>("status", (raw) => (raw && STATUSES.includes(raw) ? raw : null));
  // "Hide completed" is remembered on this device. Choosing the Completed status shows them regardless.
  const [hideCompleted, setHideCompletedState] = useState<boolean>(() => {
    try { return localStorage.getItem("jobs.hideCompleted") === "1"; } catch { return false; }
  });
  const setHideCompleted = (v: boolean) => {
    setHideCompletedState(v);
    try { localStorage.setItem("jobs.hideCompleted", v ? "1" : "0"); } catch { /* private mode */ }
  };
  // ?within=7 (days): jobs completed — or, for other statuses, raised — in the last N days.
  const [withinDays, setWithinDays] = useUrlFilter<string | null>("within", (raw) => (raw && /^\d{1,3}$/.test(raw) ? raw : null));
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editingJob, setEditingJob] = useState<any>(null);

  const [newTitle, setNewTitle] = useState("");
  const [newAssetId, setNewAssetId] = useState("");
  const [newType, setNewType] = useState("");
  const [newTemplateId, setNewTemplateId] = useState("");
  const [newPriority, setNewPriority] = useState("");
  const [newAssigneeId, setNewAssigneeId] = useState("");

  const [editTitle, setEditTitle] = useState("");
  const [editAssetId, setEditAssetId] = useState("");
  const [editType, setEditType] = useState("");
  const [editPriority, setEditPriority] = useState("");
  const [editAssigneeId, setEditAssigneeId] = useState("");
  const [editStatus, setEditStatus] = useState("");

  const { toast } = useToast();

  const { data: jobsData, isLoading: jobsLoading } = useJobs();
  const { data: usersData } = useUsers();
  const { data: assetsData } = useAssets();

  const jobsList: any[] = (jobsData as any[]) || [];
  const usersList: any[] = (usersData as any[]) || [];
  const assetsList: any[] = (assetsData as any[]) || [];
  const { data: locationsData } = useLocations();
  const locationsList: any[] = (locationsData as any[]) || [];
  /** Where an asset is: its own line / location, or its parent asset's. */
  const placeName = (assetId: string | null): string | null => {
    const a = assetId ? assetsList.find((x) => x.id === assetId) : null;
    if (!a) return null;
    const locId = a.locationId ?? (a.parentAssetId ? assetsList.find((x) => x.id === a.parentAssetId)?.locationId : null);
    return locId ? locationsList.find((l) => l.id === locId)?.name ?? null : null;
  };

  const createJob = useCreateMutation("/api/jobs", ["/api/jobs"]);
  const updateJob = useUpdateMutation("/api/jobs", ["/api/jobs"]);
  const deleteJob = useDeleteMutation("/api/jobs", ["/api/jobs"]);

  const filteredJobs = jobsList.filter(job => {
    const asset = assetsList.find((a) => a.id === job.assetId);
    const assignee = usersList.find((u) => u.id === job.assigneeId);
    const todayUk = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
    if (hideCompleted && job.status === "Completed" && statusFilter !== "Completed") return false;
    const matchesStatus = !statusFilter ? true
      : statusFilter === "Not completed" ? job.status !== "Completed"
      : statusFilter === "Overdue" ? job.status !== "Completed" && !!job.dueDate && String(job.dueDate).slice(0, 10) < todayUk
      : job.status === statusFilter;
    let matchesWithin = true;
    if (withinDays) {
      const since = Date.now() - Number(withinDays) * 86_400_000;
      const when = statusFilter === "Completed" ? job.completedAt : job.createdAt;
      matchesWithin = !!when && new Date(when).getTime() >= since;
    }
    return matchesStatus && matchesWithin && matchesSearch(searchTerm, job.id, job.title, job.assetId, asset?.name, placeName(job.assetId), asset?.category, assignee?.name,
      job.type, job.priority, job.status, job.description);
  });

  const [missing, setMissing] = useState<string[]>([]);
  const { data: templatesData } = useTemplates();
  const isPm = newType === "Planned";
  // PM jobs are named after their template.
  const pmTitle = isPm ? ((templatesData as any[]) ?? []).find((t) => t.id === newTemplateId)?.name ?? "" : "";
  const jobTitle = isPm ? pmTitle : newTitle.trim();
  const handleCreate = () => {
    const gaps = [
      !isPm && !newTitle.trim() && "title", !newAssetId && "asset", !newType && "type",
      !newTemplateId && "template", !newPriority && "priority", !newAssigneeId && "assignee",
    ].filter(Boolean) as string[];
    setMissing(gaps);
    if (gaps.length) return;
    createJob.mutate({
      title: jobTitle,
      assetId: newAssetId,
      type: newType,
      templateId: newTemplateId,
      priority: newPriority,
      status: "Open",
      // "open" = deliberately left for any engineer to take from the mobile app.
      assigneeId: newAssigneeId && newAssigneeId !== "open" ? parseInt(newAssigneeId) : null,
      dueDate: new Date().toISOString(),
    }, {
      onSuccess: (job: any) => {
        toast({ title: "Job created", description: `${job?.id ?? "Job"} created successfully` });
        setCreateOpen(false);
        setNewTitle("");
        setNewAssetId("");
        setNewType("");
        setNewTemplateId("");
        setNewPriority("");
        setNewAssigneeId("");
        setMissing([]);
      },
      onError: (err: any) => {
        toast({ title: "Error", description: err.message, variant: "destructive" });
      }
    });
  };

  const handleEdit = () => {
    if (!editingJob) return;
    updateJob.mutate({
      id: editingJob.id,
      data: {
        title: editTitle,
        assetId: editAssetId || null,
        type: editType || "Breakdown",
        priority: editPriority || "Medium",
        status: editStatus || "Open",
        assigneeId: editAssigneeId ? parseInt(editAssigneeId) : null,
      }
    }, {
      onSuccess: () => {
        toast({ title: "Job updated", description: `${editingJob.id} updated successfully` });
        setEditOpen(false);
        setEditingJob(null);
      },
      onError: (err: any) => {
        toast({ title: "Error", description: err.message, variant: "destructive" });
      }
    });
  };

  const openEditDialog = (job: any) => {
    setEditingJob(job);
    setEditTitle(job.title);
    setEditAssetId(job.assetId || "");
    setEditType(job.type || "Breakdown");
    setEditPriority(job.priority || "Medium");
    setEditAssigneeId(job.assigneeId ? String(job.assigneeId) : "");
    setEditStatus(job.status);
    setEditOpen(true);
  };

  const handleMarkComplete = (job: any) => {
    updateJob.mutate({
      id: job.id,
      data: { status: "Completed" }
    }, {
      onSuccess: () => {
        toast({ title: "Job completed", description: `${job.id} marked as completed` });
      }
    });
  };

  const handleDelete = (job: any) => {
    deleteJob.mutate(job.id, {
      onSuccess: () => {
        toast({ title: "Job deleted", description: `${job.id} deleted` });
      },
      onError: (err: any) => {
        toast({ title: "Error", description: err.message, variant: "destructive" });
      }
    });
  };

  const getAssetName = (assetId: string | null) => {
    if (!assetId) return <span className="text-muted-foreground italic">None</span>;
    const asset = assetsList.find(a => a.id === assetId);
    return asset?.name || assetId;
  };

  const getAssigneeName = (assigneeId: number | null) => {
    if (!assigneeId) return <span className="text-muted-foreground italic">Unassigned</span>;
    const user = usersList.find(u => u.id === assigneeId);
    return user?.name || `User #${assigneeId}`;
  };

  if (jobsLoading) {
    return (
      <Layout>
        <div className="flex items-center justify-center h-64">
          <Loader2 className="size-8 animate-spin text-muted-foreground" />
        </div>
      </Layout>
    );
  }

  return (
    <Layout>
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight" data-testid="text-page-title">Jobs</h1>
          <p className="text-muted-foreground mt-1">Manage maintenance tasks and work orders.</p>
        </div>
        <div className="flex gap-2">
          <Dialog open={createOpen} onOpenChange={(o) => { setCreateOpen(o); if (o) setMissing([]); }}>
            <DialogTrigger asChild>
              <Button data-testid="button-create-job">
                <Plus className="mr-2 size-4" />
                Create Job
              </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-[640px] max-h-[92vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Create New Job</DialogTitle>
                <DialogDescription>
                  Every field is required.
                </DialogDescription>
              </DialogHeader>
              <div className="grid gap-4 py-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="title">Title *</Label>
                  <Input
                    id="title"
                    placeholder={isPm ? "Taken from the PM template" : "e.g. Fix hydraulic leak"}
                    className={cn(missing.includes("title") && "border-destructive", isPm && "bg-muted")}
                    value={isPm ? pmTitle : newTitle}
                    readOnly={isPm}
                    maxLength={200}
                    onChange={(e) => setNewTitle(e.target.value)}
                    data-testid="input-job-title"
                  />
                  {isPm && <p className="text-xs text-muted-foreground">PM jobs use the template name as the title.</p>}
                </div>
                <AssetPicker value={newAssetId || null} onChange={(v) => setNewAssetId(v ?? "")} allowNone={false}
                  invalid={missing.includes("asset")} testId="select-job-asset" required />
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="grid gap-1.5">
                    <Label>Type *</Label>
                    <Select value={newType} onValueChange={(v) => { setNewType(v); setNewTemplateId(""); }}>
                      <SelectTrigger className={cn(missing.includes("type") && "border-destructive")} data-testid="select-job-type">
                        <SelectValue placeholder="Select job type" />
                      </SelectTrigger>
                      <SelectContent>
                        {JOB_TYPES.map((t) => <SelectItem key={t} value={t}>{JOB_TYPE_LABELS[t]}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-1.5">
                    <Label>{newType ? `${typeShort(newType)} template *` : "Template *"}</Label>
                    {newType ? (
                      <TemplatePicker className={cn(missing.includes("template") && "[&_button]:border-destructive")} jobType={newType}
                        assetId={newAssetId || null} value={newTemplateId} onChange={setNewTemplateId} testId="select-job-template" />
                    ) : (
                      <p className="text-sm text-muted-foreground h-9 flex items-center">Choose the type first</p>
                    )}
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Priority *</Label>
                    <Select value={newPriority} onValueChange={setNewPriority}>
                      <SelectTrigger className={cn(missing.includes("priority") && "border-destructive")} data-testid="select-job-priority">
                        <SelectValue placeholder="Select priority" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Low">Low</SelectItem>
                        <SelectItem value="Medium">Medium</SelectItem>
                        <SelectItem value="High">High</SelectItem>
                        <SelectItem value="Critical">Critical</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Assignee *</Label>
                    <Select value={newAssigneeId} onValueChange={setNewAssigneeId}>
                      <SelectTrigger className={cn(missing.includes("assignee") && "border-destructive")} data-testid="select-job-assignee">
                        <SelectValue placeholder="Assign technician" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="open">Unassigned – any engineer can take it</SelectItem>
                        {usersList.filter(u => u.role === "Technician").map(user => (
                          <SelectItem key={user.id} value={String(user.id)}>{user.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {newAssigneeId === "open" && <p className="text-xs text-muted-foreground">Engineers see it under Open jobs in the mobile app and can take it.</p>}
                  </div>
                </div>
                {missing.length > 0 && (
                  <p className="text-sm text-destructive" role="alert">
                    Please fill in: {missing.map((m) => FIELD_LABELS[m]).join(", ")}.
                  </p>
                )}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
                <Button onClick={handleCreate} disabled={createJob.isPending} data-testid="button-save-job">
                  {createJob.isPending && <Loader2 className="mr-2 size-4 animate-spin" />}
                  Create job
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {(statusFilter || withinDays) && (
        <div className="flex items-center gap-2 pt-4 text-sm" data-testid="active-job-filter">
          <span className="text-muted-foreground">Showing</span>
          <Badge variant="secondary">
            {statusFilter === "Not completed" ? "Open jobs (not completed)" : statusFilter === "Overdue" ? "Overdue jobs (past their due date)" : statusFilter ?? "All jobs"}
            {withinDays ? ` · ${statusFilter === "Completed" ? "completed" : "raised"} in the last ${withinDays} days` : ""}
          </Badge>
          <Button variant="ghost" size="sm" className="h-7" onClick={() => { setStatusFilter(null); setWithinDays(null); }}>Clear filter</Button>
        </div>
      )}
      <div className="flex items-center py-4 gap-2">
        <div className="relative max-w-sm flex-1">
          <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input 
            placeholder="Filter jobs..." 
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-9"
            data-testid="input-search-jobs"
          />
        </div>
        <label className="ml-auto flex items-center gap-2 text-sm font-medium whitespace-nowrap cursor-pointer select-none">
          <Switch checked={hideCompleted} onCheckedChange={setHideCompleted} data-testid="switch-hide-completed" />
          Hide completed
        </label>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" data-testid="button-filter-status">
              <Filter className="mr-2 size-4" />
              {statusFilter ? `Status: ${statusFilter}` : "Status"}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>Filter by Status</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem checked={statusFilter === null} onCheckedChange={() => { setStatusFilter(null); setWithinDays(null); }}>
              All
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={statusFilter === "Overdue"} onCheckedChange={() => setStatusFilter("Overdue")}>
              Overdue
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={statusFilter === "Not completed"} onCheckedChange={() => setStatusFilter("Not completed")}>
              Not completed
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={statusFilter === "Open"} onCheckedChange={() => setStatusFilter("Open")}>
              Open
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={statusFilter === "Scheduled"} onCheckedChange={() => setStatusFilter("Scheduled")}>
              Scheduled
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={statusFilter === "In Progress"} onCheckedChange={() => setStatusFilter("In Progress")}>
              In Progress
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={statusFilter === "Completed"} onCheckedChange={() => setStatusFilter("Completed")}>
              Completed
            </DropdownMenuCheckboxItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="rounded-md border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-[100px]">ID</TableHead>
              <TableHead>Title</TableHead>
              <TableHead>Asset</TableHead>
              <TableHead className="hidden lg:table-cell">Line / Location</TableHead>
              <TableHead>Assignee</TableHead>
              <TableHead>Priority</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Due Date</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredJobs.length === 0 ? (
              <TableRow>
                <TableCell colSpan={9} className="h-24 text-center" data-testid="text-no-jobs">
                  No jobs found.
                </TableCell>
              </TableRow>
            ) : (
              filteredJobs.map((job) => (
                <TableRow key={job.id} data-testid={`row-job-${job.id}`}>
                  <TableCell className="font-medium font-mono text-xs">
                    <Link href={`/jobs/${encodeURIComponent(job.id)}`} className="text-primary hover:underline">{job.id}</Link>
                  </TableCell>
                  <TableCell className="font-medium" data-testid={`text-job-title-${job.id}`}>
                    <Link href={`/jobs/${encodeURIComponent(job.id)}`} className="hover:underline">{job.title}</Link>
                  </TableCell>
                  <TableCell data-testid={`text-job-asset-${job.id}`}>{getAssetName(job.assetId)}</TableCell>
                  <TableCell className="hidden lg:table-cell text-muted-foreground" data-testid={`text-job-line-${job.id}`}>{placeName(job.assetId) ?? "—"}</TableCell>
                  <TableCell data-testid={`text-job-assignee-${job.id}`}>
                    {getAssigneeName(job.assigneeId)}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className={cn(
                      job.priority === "Critical" ? "border-red-500 text-red-500 bg-red-500/10" :
                      job.priority === "High" ? "border-orange-500 text-orange-500 bg-orange-500/10" :
                      job.priority === "Medium" ? "border-blue-500 text-blue-500 bg-blue-500/10" :
                      "border-slate-500 text-slate-500"
                    )} data-testid={`badge-priority-${job.id}`}>
                      {job.priority}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2" data-testid={`status-job-${job.id}`}>
                      <div className={cn(
                        "size-2 rounded-full",
                        job.status === "Open" ? "bg-slate-400" :
                        job.status === "In Progress" ? "bg-blue-500 animate-pulse" :
                        job.status === "Completed" ? "bg-green-500" :
                        "bg-yellow-500"
                      )} />
                      {job.status}
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground text-sm">
                    {job.dueDate ? format(new Date(job.dueDate), "MMM d, yyyy") : "—"}
                  </TableCell>
                  <TableCell className="text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" className="h-8 w-8 p-0" data-testid={`button-actions-${job.id}`}>
                          <span className="sr-only">Open menu</span>
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuLabel>Actions</DropdownMenuLabel>
                        <DropdownMenuItem onClick={() => openEditDialog(job)} data-testid={`action-edit-${job.id}`}>
                          Edit job
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => handleMarkComplete(job)} data-testid={`action-complete-${job.id}`}>
                          Mark as Complete
                        </DropdownMenuItem>
                        <DropdownMenuItem className="text-destructive" onClick={() => handleDelete(job)} data-testid={`action-delete-${job.id}`}>
                          Delete job
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="sm:max-w-[600px] max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit Job {editingJob?.id}</DialogTitle>
            <DialogDescription>
              Update job details. Click save when you're done.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="edit-title" className="text-right">Title</Label>
              <Input 
                id="edit-title" 
                className="col-span-3"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                data-testid="input-edit-job-title"
              />
            </div>
            <AssetPicker value={editAssetId || null} onChange={(v) => setEditAssetId(v ?? "")} testId="select-edit-job-asset" />
            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="edit-type" className="text-right">Type</Label>
              <Select value={editType} onValueChange={setEditType}>
                <SelectTrigger className="col-span-3" data-testid="select-edit-job-type">
                  <SelectValue placeholder="Select job type" />
                </SelectTrigger>
                <SelectContent>
                  {JOB_TYPES.map((t) => <SelectItem key={t} value={t}>{JOB_TYPE_LABELS[t]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="edit-priority" className="text-right">Priority</Label>
              <Select value={editPriority} onValueChange={setEditPriority}>
                <SelectTrigger className="col-span-3" data-testid="select-edit-job-priority">
                  <SelectValue placeholder="Select priority" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Low">Low</SelectItem>
                  <SelectItem value="Medium">Medium</SelectItem>
                  <SelectItem value="High">High</SelectItem>
                  <SelectItem value="Critical">Critical</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="edit-status" className="text-right">Status</Label>
              <Select value={editStatus} onValueChange={setEditStatus}>
                <SelectTrigger className="col-span-3" data-testid="select-edit-job-status">
                  <SelectValue placeholder="Select status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Open">Open</SelectItem>
                  <SelectItem value="In Progress">In Progress</SelectItem>
                  <SelectItem value="Scheduled">Scheduled</SelectItem>
                  <SelectItem value="Completed">Completed</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="edit-assignee" className="text-right">Assignee</Label>
              <Select value={editAssigneeId} onValueChange={setEditAssigneeId}>
                <SelectTrigger className="col-span-3" data-testid="select-edit-job-assignee">
                  <SelectValue placeholder="Assign technician" />
                </SelectTrigger>
                <SelectContent>
                  {usersList.filter(u => u.role === "Technician").map(user => (
                    <SelectItem key={user.id} value={String(user.id)}>{user.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button onClick={handleEdit} disabled={updateJob.isPending} data-testid="button-save-edit-job">
              {updateJob.isPending && <Loader2 className="mr-2 size-4 animate-spin" />}
              Save changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Layout>
  );
}
