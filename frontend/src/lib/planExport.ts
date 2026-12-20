import type { Plan } from "@/lib/events";
import { API_BASE_URL } from "@/lib/eventStore";
import { layoutActiveTables, tableUsage } from "@/lib/roster";

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function pngFromSvg(svg: Blob): Promise<Blob> {
  const url = URL.createObjectURL(svg);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Could not render the seating image."));
      image.src = url;
    });
    const canvas = document.createElement("canvas");
    // Keep text sharp on small plans without exhausting mobile canvas memory
    // on a full hall. Use the same scale on both axes.
    const { naturalWidth: width, naturalHeight: height } = image;
    const scale = Math.min(2, 8192 / Math.max(width, height), Math.sqrt(16_000_000 / (width * height)));
    canvas.width = Math.max(1, Math.floor(width * scale));
    canvas.height = Math.max(1, Math.floor(height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image export is unavailable in this browser.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!png) throw new Error("Could not save the seating image.");
    return png;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function downloadPlanExport(
  plan: Plan,
  eventName: string,
  status: "approved" | "proposed",
  format: "png" | "csv",
): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/seating/export`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: format === "csv" ? "text/csv" : "image/svg+xml" },
    signal: AbortSignal.timeout(30000),
    body: JSON.stringify({
      event_name: eventName,
      version: plan.version,
      status,
      format: format === "png" ? "svg" : "csv",
      tables: layoutActiveTables(plan.tables, tableUsage(plan.tables, plan.guests).active),
      guests: plan.guests,
    }),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null) as { detail?: string } | null;
    throw new Error(error?.detail || (response.status === 404
      ? "Export is unavailable until the backend export route is deployed."
      : `Export failed (${response.status}).`));
  }
  const blob = await response.blob();
  const output = format === "png" ? await pngFromSvg(blob) : blob;
  const name = eventName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "seating-plan";
  download(output, `${name}-v${plan.version}-${status}.${format}`);
}
