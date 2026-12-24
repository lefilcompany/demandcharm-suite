export const CLIENT_IMPORT_ACCEPT = ".pdf,.csv,.xlsx,.docx";
export const CLIENT_IMPORT_MAX_BYTES = 10 * 1024 * 1024;
const EXT = /\.(pdf|csv|xlsx|docx)$/i;

/** Mensagem para o usuário quando o arquivo não pode ser lido; null quando está tudo certo. */
export function fileProblem(file: { name: string; size: number }): string | null {
  if (!EXT.test(file.name)) return "Envie um arquivo PDF, CSV, XLSX ou DOCX.";
  if (file.size === 0) return "O arquivo está vazio.";
  if (file.size > CLIENT_IMPORT_MAX_BYTES) return "O arquivo tem mais de 10 MB.";
  return null;
}

/** Lê o arquivo no navegador: PDF vai inteiro; planilha e Word viram texto. */
export async function readClientFile(file: File): Promise<{ text?: string; pdf_base64?: string }> {
  const n = file.name.toLowerCase();
  if (n.endsWith(".pdf")) {
    const buf = new Uint8Array(await file.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { pdf_base64: btoa(bin) };
  }
  if (n.endsWith(".xlsx")) {
    const XLSX = await import("xlsx");
    const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
    return { text: wb.SheetNames.map((sh) => `# Aba ${sh}\n${XLSX.utils.sheet_to_csv(wb.Sheets[sh], { FS: ";" })}`).join("\n\n").slice(0, 400_000) };
  }
  if (n.endsWith(".docx")) {
    const mammoth = await import("mammoth");
    const { value } = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    return { text: value.slice(0, 400_000) };
  }
  return { text: (await file.text()).slice(0, 400_000) };
}
