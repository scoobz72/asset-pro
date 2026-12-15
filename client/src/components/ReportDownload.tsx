/** "Download" menu for a report: HTML, PDF or JPG of what's on screen (laid out as it prints). */
import { useState } from "react";
import { Download, FileCode2, FileImage, FileText, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useToast } from "@/hooks/use-toast";
import { useCurrentUser } from "@/hooks/use-auth";
import { downloadReport, type ReportFormat } from "@/lib/exportReport";
import { useCompanyLogoUrl } from "@/components/CompanyLogo";

export function ReportDownload({ target, title, subtitle, size = "default", className, testId = "button-download-report" }: {
  /** The element holding the report (read when the download is chosen). */
  target: () => HTMLElement | null;
  title: string;
  subtitle?: string | null;
  size?: "default" | "sm";
  className?: string;
  testId?: string;
}) {
  const { toast } = useToast();
  const { data: me } = useCurrentUser();
  const [busy, setBusy] = useState<ReportFormat | null>(null);
  const logoUrl = useCompanyLogoUrl();

  const run = async (format: ReportFormat) => {
    const el = target();
    if (!el) return toast({ title: "Nothing to download yet", description: "Run the report first.", variant: "destructive" });
    setBusy(format);
    try {
      await downloadReport(el, format, { title, subtitle, companyName: (me as { companyName?: string } | undefined)?.companyName ?? null, logoUrl });
    } catch (err) {
      toast({ title: "Download failed", description: err instanceof Error ? err.message : String(err), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size={size} className={`print:hidden ${size === "sm" ? "h-9" : ""} ${className ?? ""}`} disabled={!!busy} data-testid={testId}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
          {busy ? `Making ${busy.toUpperCase()}…` : "Download"}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="text-xs text-muted-foreground font-normal">Download this report as</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => run("pdf")} data-testid={`${testId}-pdf`}>
          <FileText className="mr-2 h-4 w-4" /> PDF <span className="ml-auto text-xs text-muted-foreground">A4 pages</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => run("jpg")} data-testid={`${testId}-jpg`}>
          <FileImage className="mr-2 h-4 w-4" /> JPG <span className="ml-auto text-xs text-muted-foreground">image</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => run("html")} data-testid={`${testId}-html`}>
          <FileCode2 className="mr-2 h-4 w-4" /> HTML <span className="ml-auto text-xs text-muted-foreground">web page</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
