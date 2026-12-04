import { randomBytes } from "crypto";
import { MAX_PROPUESTA_BYTES } from "@shared/propuestas";
import { cleanFilename } from "../serviceDesk/attachments";

export const MSG_TOO_BIG = "El archivo excede 10 MB";

export function newToken(): string {
  return randomBytes(24).toString("base64url");
}

export function isToken(s: string): boolean {
  return /^[A-Za-z0-9_-]{32}$/.test(s);
}

// El tipo con el que se sirve lo decide la extensión, nunca el Content-Type del cliente.
export function validatePropuestaFile(filename: string, data: Buffer):
  { ok: true; filename: string; mime: "text/html" | "application/pdf" } | { ok: false; status: 400 | 413; error: string } {
  const name = cleanFilename(filename);
  const ext = filename.toLowerCase().match(/\.(html?|pdf)$/)?.[1];
  if (!ext) return { ok: false, status: 400, error: "Solo se permiten archivos HTML o PDF" };
  if (data.length < 1) return { ok: false, status: 400, error: "Archivo vacío" };
  if (data.length > MAX_PROPUESTA_BYTES) return { ok: false, status: 413, error: MSG_TOO_BIG };
  if (ext === "pdf" && data.subarray(0, 5).toString("latin1") !== "%PDF-") return { ok: false, status: 400, error: "El archivo no es un PDF válido" };
  // cleanFilename recorta a 120 caracteres: conservar la extensión.
  const safe = name.toLowerCase().endsWith(`.${ext}`) ? name : `${name.slice(0, 115)}.${ext}`;
  return { ok: true, filename: safe, mime: ext === "pdf" ? "application/pdf" : "text/html" };
}

export function versionVigente<T extends { numero: number; retirada: boolean }>(versiones: T[]): T | null {
  return versiones.filter((v) => !v.retirada).sort((a, b) => b.numero - a.numero)[0] ?? null;
}

export function htmlContentType(data: Buffer): string {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(data);
    return "text/html; charset=utf-8";
  } catch {
    return "text/html"; // se respeta el <meta charset> del documento
  }
}

export function publicUrl(token: string): string {
  return `${(process.env.PUBLIC_BASE_URL ?? "").replace(/\/+$/, "")}/p/${token}`;
}
