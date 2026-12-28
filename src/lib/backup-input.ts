// Leave headroom for the multipart envelope under the 4 MiB action limit.
const maxImportBytes = 4_000_000;

export function backupInputError(text: string, fileSize = 0) {
  if (fileSize && text.trim()) return "Välj antingen en JSON-fil eller inklistrad text.";
  if (!fileSize && !text.trim()) return "Lägg till JSON-text eller välj en JSON-fil.";
  if (fileSize > maxImportBytes || text.length > maxImportBytes ||
    new TextEncoder().encode(text.replace(/\r?\n/g, "\r\n")).length > maxImportBytes) {
    return "Säkerhetskopian är för stor. Importen stöder högst 4 MB.";
  }
  return null;
}
