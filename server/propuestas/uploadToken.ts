// Enlaces de subida de un solo uso para agentes remotos: el agente no puede pasar archivos locales por el MCP,
// así que recibe una URL firmada y sube el archivo con curl. La firma usa el hash de la llave: rotar o
// revocar la llave invalida los enlaces pendientes.
import crypto from "crypto";

export interface UploadClaims { k: string; ref: string; filename: string; titulo: string; nota: string; pid: string; rep: boolean; nueva: boolean; exp: number; jti: string }

export const UPLOAD_TTL_MS = 10 * 60_000;
const mac = (payload: string, secretHash: string) => crypto.createHmac("sha256", secretHash).update(payload).digest("base64url");

export function signUpload(c: Omit<UploadClaims, "exp" | "jti">, secretHash: string, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ ...c, exp: now + UPLOAD_TTL_MS, jti: crypto.randomBytes(12).toString("base64url") })).toString("base64url");
  return `${payload}.${mac(payload, secretHash)}`;
}

/** Lee las claims sin validar (solo para saber qué llave firmó). Nunca confiar en ellas antes de verifyUpload. */
export function peekUpload(token: string): UploadClaims | null {
  try {
    const c = JSON.parse(Buffer.from(token.split(".")[0] ?? "", "base64url").toString("utf8"));
    return c && typeof c.k === "string" && typeof c.exp === "number" && typeof c.jti === "string" ? (c as UploadClaims) : null;
  } catch { return null; }
}

export function verifyUpload(token: string, secretHash: string, now = Date.now()): UploadClaims | null {
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const a = Buffer.from(sig), b = Buffer.from(mac(payload, secretHash));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const c = peekUpload(token);
  return c && c.exp > now ? c : null;
}

const usados = new Map<string, number>();
/** Un enlace sirve una vez (por instancia; la app corre con una). */
export function consumirUpload(jti: string, exp: number, now = Date.now()): boolean {
  for (const [id, e] of Array.from(usados)) if (e <= now) usados.delete(id);
  if (usados.has(jti)) return false;
  usados.set(jti, exp);
  return true;
}
