export const MAX_DOC_BYTES = 5 * 1024 * 1024;
export const DOC_TYPES: Record<string, string> = {
  "application/pdf": "PDF",
  "image/png": "PNG",
  "image/jpeg": "JPG",
  "text/csv": "CSV",
  "text/plain": "TXT",
};
const EXT_OK = /\.(pdf|png|jpe?g|csv|txt)$/i;

/** Returns an error message, or null if the file may be stored. Type is checked by MIME and by extension. */
export function validateDocument(f: { name: string; size: number; type: string }): string | null {
  if (!f.name.trim()) return "The file has no name.";
  if (f.size <= 0) return "The file is empty.";
  if (f.size > MAX_DOC_BYTES) return `The file is larger than ${MAX_DOC_BYTES / 1024 / 1024} MB.`;
  if (!(f.type in DOC_TYPES) || !EXT_OK.test(f.name)) return "Only PDF, PNG, JPG, CSV and TXT files are accepted.";
  return null;
}

/** Strip path parts and control characters, keep the name readable. */
export const safeFileName = (n: string) => n.replace(/^.*[\\/]/, "").replace(/[\u0000-\u001f<>:"|?*]/g, "").trim().slice(0, 120) || "document";

export const formatBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
