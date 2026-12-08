import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { Copy, Download, ExternalLink, FileText, PenTool, Trash2, Upload } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useCurrentUser, PRIVILEGED_ROLES } from "@/hooks/use-auth";
import { DOCUMENT_KINDS, DOCUMENT_TYPES, MAX_DOCUMENT_BYTES } from "@shared/constants";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";

export type AssetDocumentRow = {
  linkId: number; documentId: number; assetId: string; title: string; kind: string;
  filename: string; mimeType: string; sizeBytes: number; uploadedByName: string | null;
  createdAt: string; linkedAssets: number;
};
type Similar = { category: string | null; subCategory: string | null; assets: { id: string; name: string; locationId: string | null; hasDocument: boolean }[] };

const ACCEPT = Object.keys(DOCUMENT_TYPES).map((e) => `.${e}`).join(",");
export const docsKey = (assetId: string) => [`/api/assets/${encodeURIComponent(assetId)}/documents`];
export const fileUrl = (d: { documentId: number }, download = false) => `/api/documents/${d.documentId}/file${download ? "?download" : ""}`;

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function messageOf(err: unknown, fallback: string) {
  const m = err instanceof Error ? err.message : "";
  const json = /^\d+:\s*(\{[\s\S]*\})$/.exec(m)?.[1];
  try { return (json && JSON.parse(json).message) || fallback; } catch { return fallback; }
}

/** Copy one document to other assets with the same category and sub-category. */
function CopyToSimilar({ doc, onClose }: { doc: AssetDocumentRow; onClose: () => void }) {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<Similar>({ queryKey: [`/api/asset-documents/${doc.linkId}/similar`] });
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (data) setChosen(new Set(data.assets.filter((a) => !a.hasDocument).map((a) => a.id)));
  }, [data]);

  const toggle = (id: string, on: boolean) => setChosen((cur) => {
    const next = new Set(cur);
    if (on) next.add(id); else next.delete(id);
    return next;
  });

  const copy = async () => {
    setBusy(true);
    try {
      const res = await apiRequest("POST", `/api/asset-documents/${doc.linkId}/copy`, { assetIds: Array.from(chosen) });
      const r = await res.json();
      toast({ title: `Copied to ${r.copied} asset${r.copied === 1 ? "" : "s"}`, description: r.skipped ? `${r.skipped} already had it.` : undefined });
      await queryClient.invalidateQueries({ queryKey: docsKey(doc.assetId) });
      onClose();
    } catch (err) {
      toast({ title: "Couldn't copy the document", description: messageOf(err, "Please try again."), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const label = data ? [data.category, data.subCategory].filter(Boolean).join(" › ") : "";
  const available = data?.assets.filter((a) => !a.hasDocument) ?? [];

  return (
    <div className="space-y-3">
      <p className="text-sm">
        Copy <strong>{doc.title}</strong> to other assets{label ? <> in <strong>{label}</strong></> : null}.
        The file is shared, not duplicated.
      </p>
      {isLoading ? <p className="text-sm text-muted-foreground">Finding matching assets…</p>
        : !data?.category ? <p className="text-sm text-muted-foreground">Give this asset a category (and sub-category) first, then other assets with the same ones will be listed here.</p>
        : data.assets.length === 0 ? <p className="text-sm text-muted-foreground">No other assets have the same category and sub-category.</p>
        : (
          <>
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>{data.assets.length} matching asset{data.assets.length === 1 ? "" : "s"}</span>
              {available.length > 0 && (
                <button type="button" className="text-primary hover:underline" onClick={() => setChosen(chosen.size === available.length ? new Set() : new Set(available.map((a) => a.id)))}>
                  {chosen.size === available.length ? "Clear all" : "Select all"}
                </button>
              )}
            </div>
            <div className="max-h-64 overflow-y-auto rounded-md border divide-y">
              {data.assets.map((a) => (
                <label key={a.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <Checkbox checked={a.hasDocument || chosen.has(a.id)} disabled={a.hasDocument} onCheckedChange={(v) => toggle(a.id, v === true)} />
                  <span className="flex-1 min-w-0 truncate">{a.name} <span className="text-muted-foreground font-mono text-xs">{a.id}</span></span>
                  {a.hasDocument && <span className="text-xs text-muted-foreground">Already has it</span>}
                </label>
              ))}
            </div>
          </>
        )}
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Back</Button>
        <Button onClick={copy} disabled={busy || chosen.size === 0} data-testid="button-copy-document">
          <Copy className="mr-2 size-4" /> {busy ? "Copying…" : `Copy to ${chosen.size} asset${chosen.size === 1 ? "" : "s"}`}
        </Button>
      </DialogFooter>
    </div>
  );
}

/** Documents and drawings for one asset: list, open, upload, copy to similar assets, remove. */
export function AssetDocumentsDialog({ asset, open, onOpenChange }: {
  asset: { id: string; name: string; category?: string | null; subCategory?: string | null } | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { toast } = useToast();
  const { data: me } = useCurrentUser();
  const canRemove = !!me && PRIVILEGED_ROLES.includes(me.role);
  const assetId = asset?.id ?? "";
  const { data: docs = [], isLoading } = useQuery<AssetDocumentRow[]>({ queryKey: docsKey(assetId), enabled: open && !!assetId });
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<string>("Drawing");
  const [uploading, setUploading] = useState(false);
  const [copying, setCopying] = useState<AssetDocumentRow | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) { setFile(null); setTitle(""); setKind("Drawing"); setCopying(null); }
  }, [open, assetId]);

  const upload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file || !asset) return;
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (!DOCUMENT_TYPES[ext]) {
      toast({ title: "That file type isn't allowed", description: `Use ${Object.keys(DOCUMENT_TYPES).join(", ")}.`, variant: "destructive" });
      return;
    }
    if (file.size > MAX_DOCUMENT_BYTES) {
      toast({ title: "File too large", description: `Up to ${MAX_DOCUMENT_BYTES / 1024 / 1024} MB.`, variant: "destructive" });
      return;
    }
    setUploading(true);
    try {
      const q = new URLSearchParams({ filename: file.name, title: title.trim(), kind });
      const res = await fetch(`/api/assets/${encodeURIComponent(asset.id)}/documents?${q}`, {
        method: "POST",
        headers: { "Content-Type": DOCUMENT_TYPES[ext].mime },
        body: file,
        credentials: "include",
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.message ?? (res.status === 413 ? "The file is too large." : "Upload failed."));
      }
      toast({ title: "Document added", description: file.name });
      setFile(null); setTitle("");
      if (fileInput.current) fileInput.current.value = "";
      await queryClient.invalidateQueries({ queryKey: docsKey(asset.id) });
    } catch (err) {
      toast({ title: "Upload failed", description: err instanceof Error ? err.message : "Please try again.", variant: "destructive" });
    } finally {
      setUploading(false);
    }
  };

  const remove = async (d: AssetDocumentRow) => {
    const others = d.linkedAssets - 1;
    if (!window.confirm(`Remove "${d.title}" from ${asset?.name}?${others > 0 ? ` It stays on ${others} other asset${others === 1 ? "" : "s"}.` : " The file will be deleted."}`)) return;
    try {
      await apiRequest("DELETE", `/api/asset-documents/${d.linkId}`);
      await queryClient.invalidateQueries({ queryKey: docsKey(d.assetId) });
      toast({ title: "Document removed" });
    } catch (err) {
      toast({ title: "Couldn't remove it", description: messageOf(err, "Please try again."), variant: "destructive" });
    }
  };

  const catLabel = [asset?.category, asset?.subCategory].filter(Boolean).join(" › ");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[640px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{copying ? "Copy to similar assets" : "Documents & drawings"}</DialogTitle>
          <DialogDescription>
            {asset?.name} <span className="font-mono">({asset?.id})</span>{catLabel ? ` · ${catLabel}` : ""}
          </DialogDescription>
        </DialogHeader>

        {copying ? <CopyToSimilar doc={copying} onClose={() => setCopying(null)} /> : (
          <>
            <div className="space-y-2">
              {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p>
                : docs.length === 0 ? <p className="text-sm text-muted-foreground">No documents or drawings on this asset yet.</p>
                : docs.map((d) => (
                  <div key={d.linkId} className="rounded-md border p-3 flex gap-3 items-start" data-testid={`asset-doc-${d.linkId}`}>
                    <div className="size-9 shrink-0 rounded-md bg-primary/10 text-primary flex items-center justify-center">
                      {d.kind === "Drawing" ? <PenTool className="size-4" /> : <FileText className="size-4" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <a href={fileUrl(d)} target="_blank" rel="noopener" className="font-medium hover:underline truncate">{d.title}</a>
                        <Badge variant="secondary">{d.kind}</Badge>
                      </div>
                      <p className="text-xs text-muted-foreground truncate">
                        {d.filename} · {formatBytes(d.sizeBytes)} · {format(new Date(d.createdAt), "d MMM yyyy")}
                        {d.uploadedByName ? ` · ${d.uploadedByName}` : ""}
                        {d.linkedAssets > 1 ? ` · on ${d.linkedAssets} assets` : ""}
                      </p>
                    </div>
                    <div className="flex gap-1 shrink-0">
                      <Button asChild size="icon" variant="ghost" className="h-8 w-8" title="Open">
                        <a href={fileUrl(d)} target="_blank" rel="noopener" aria-label={`Open ${d.title}`}><ExternalLink className="size-4" /></a>
                      </Button>
                      <Button asChild size="icon" variant="ghost" className="h-8 w-8" title="Download">
                        <a href={fileUrl(d, true)} aria-label={`Download ${d.title}`}><Download className="size-4" /></a>
                      </Button>
                      <Button size="icon" variant="ghost" className="h-8 w-8" title="Copy to similar assets" aria-label={`Copy ${d.title} to similar assets`} onClick={() => setCopying(d)}>
                        <Copy className="size-4" />
                      </Button>
                      {canRemove && (
                        <Button size="icon" variant="ghost" className="h-8 w-8 text-red-600" title="Remove" aria-label={`Remove ${d.title}`} onClick={() => remove(d)}>
                          <Trash2 className="size-4" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
            </div>

            <form onSubmit={upload} className="rounded-md border p-3 space-y-3 bg-muted/20">
              <p className="text-sm font-medium">Add a document or drawing</p>
              <Input ref={fileInput} type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} data-testid="input-document-file" />
              <div className="grid grid-cols-[1fr_160px] gap-2">
                <div className="space-y-1">
                  <Label htmlFor="doc-title" className="text-xs">Title (optional)</Label>
                  <Input id="doc-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder={file?.name.replace(/\.[^.]+$/, "") ?? "e.g. General arrangement"} />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Type</Label>
                  <Select value={kind} onValueChange={setKind}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{DOCUMENT_KINDS.map((k) => <SelectItem key={k} value={k}>{k}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">PDF, images, CAD (DWG/DXF), Word, Excel or text, up to {MAX_DOCUMENT_BYTES / 1024 / 1024} MB.</p>
              <div className="flex justify-end">
                <Button type="submit" disabled={!file || uploading} data-testid="button-upload-document">
                  <Upload className="mr-2 size-4" /> {uploading ? "Uploading…" : "Upload"}
                </Button>
              </div>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
