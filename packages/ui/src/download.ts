"use client";

/**
 * Triggers a browser download of generated text content (CSV export) via a
 * temporary anchor element.
 */
export function downloadTextFile(fileName: string, content: string, mimeType = "text/csv"): void {
  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
