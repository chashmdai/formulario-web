export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const enMegas = bytes >= 1048576;
  return `${new Intl.NumberFormat('es-CL', { maximumFractionDigits: 1 }).format(bytes / (enMegas ? 1048576 : 1024))} ${enMegas ? 'MB' : 'KB'}`;
}
