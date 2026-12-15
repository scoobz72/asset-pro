/** Settings card: upload, replace or remove the company's own logo (Admins). */
import { useRef, useState } from "react";
import { ImagePlus, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CompanyLogo, useCompanyLogoUrl } from "@/components/CompanyLogo";
import { AUTH_QUERY_KEY, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { queryClient } from "@/lib/queryClient";

const MAX_BYTES = 512 * 1024;
const TYPES = ["image/png", "image/jpeg", "image/webp"];

async function message(res: Response) {
  try { return (await res.json()).message as string; } catch { return `${res.status} ${res.statusText}`; }
}

export function CompanyBranding() {
  const { toast } = useToast();
  const { data: me } = useCurrentUser();
  const url = useCompanyLogoUrl();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"upload" | "remove" | null>(null);

  const upload = async (file: File) => {
    if (!TYPES.includes(file.type)) return toast({ title: "Use a PNG, JPG or WebP picture", variant: "destructive" });
    if (file.size > MAX_BYTES) return toast({ title: "That picture is too big", description: "Logos can be up to 512 KB. Try saving it smaller.", variant: "destructive" });
    setBusy("upload");
    try {
      const res = await fetch("/api/company/logo", { method: "PUT", body: file, credentials: "include", headers: { "Content-Type": file.type } });
      if (!res.ok) throw new Error(await message(res));
      await queryClient.invalidateQueries({ queryKey: AUTH_QUERY_KEY });
      toast({ title: "Logo updated", description: "Everyone in your company will see it in CMMSHub, report downloads and purchase orders." });
    } catch (err) {
      toast({ title: "Couldn't upload the logo", description: err instanceof Error ? err.message : String(err), variant: "destructive" });
    } finally {
      setBusy(null);
      if (input.current) input.current.value = "";
    }
  };

  const remove = async () => {
    if (!window.confirm("Remove your company logo? Your initials will show instead.")) return;
    setBusy("remove");
    try {
      const res = await fetch("/api/company/logo", { method: "DELETE", credentials: "include" });
      if (!res.ok) throw new Error(await message(res));
      await queryClient.invalidateQueries({ queryKey: AUTH_QUERY_KEY });
      toast({ title: "Logo removed" });
    } catch (err) {
      toast({ title: "Couldn't remove the logo", description: err instanceof Error ? err.message : String(err), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-5">
      <div className="flex items-center gap-4 rounded-2xl bg-muted p-3 pr-5">
        <CompanyLogo className="size-14 shadow-sm" />
        <div>
          <p className="text-sm font-semibold text-foreground">{me?.companyName}</p>
          <p className="text-xs text-muted-foreground">How it looks in the menu</p>
        </div>
      </div>
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">
          PNG, JPG or WebP, up to 512 KB. A square logo, or one on a white or transparent background, looks best.
          It appears in the menu, the mobile app, report downloads, purchase orders and the request portal.
        </p>
        <div className="flex flex-wrap gap-2">
          <input ref={input} type="file" accept={TYPES.join(",")} className="sr-only" id="company-logo-file"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); }} data-testid="input-company-logo" />
          <Button onClick={() => input.current?.click()} disabled={!!busy} data-testid="button-upload-logo">
            {busy === "upload" ? <Loader2 className="animate-spin" /> : <ImagePlus />}
            {url ? "Replace logo" : "Upload logo"}
          </Button>
          {url && (
            <Button variant="outline" onClick={remove} disabled={!!busy} data-testid="button-remove-logo">
              {busy === "remove" ? <Loader2 className="animate-spin" /> : <Trash2 />} Remove
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
