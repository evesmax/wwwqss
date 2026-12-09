import type { Express, Request, Response } from "express";
import { and, desc, eq } from "drizzle-orm";
import { db } from "../db";
import { propuestas, propuestaVersiones } from "@shared/schema";
import { htmlContentType, isToken } from "./rules";
import { entryContentType, indexZip, readEntry } from "./zip";

// Sin allow-same-origin: el HTML subido queda en un origen opaco, sin cookies ni
// acceso a la sesión del admin. Sin allow-forms: no puede enviar formularios.
const SANDBOX = "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads";

const NO_DISPONIBLE = `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Documento no disponible</title><body style="font-family:system-ui,sans-serif;text-align:center;padding:4rem 1rem;color:#374151">
<h1 style="font-size:1.25rem">Este documento no está disponible</h1><p>Pide un enlace actualizado a tu contacto en QSoftware Solutions.</p></body></html>`;

async function buscar(token: string) {
  const cols = { data: propuestaVersiones.data, mime: propuestaVersiones.mime, filename: propuestaVersiones.filename };
  const from = () => db.select(cols).from(propuestaVersiones).innerJoin(propuestas, eq(propuestas.id, propuestaVersiones.propuestaId));
  const visible = [eq(propuestas.activa, true), eq(propuestaVersiones.retirada, false)];
  // Link fijo: la versión vigente (mayor número no retirado).
  const [vigente] = await from().where(and(eq(propuestas.token, token), ...visible)).orderBy(desc(propuestaVersiones.numero)).limit(1);
  if (vigente) return vigente;
  const [version] = await from().where(and(eq(propuestaVersiones.token, token), ...visible)).limit(1);
  return version ?? null;
}

function disposition(filename: string): string {
  const name = Buffer.from(filename, "utf8").toString("utf8"); // un surrogate suelto haría fallar encodeURIComponent
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const utf8 = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `inline; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

function send(res: Response, status: number, type: string, body: Buffer | string) {
  res.statusCode = status;
  res.setHeader("Content-Type", type);
  res.setHeader("Content-Length", Buffer.byteLength(body));
  res.end(body);
}

export function sirveZip(req: Request, res: Response, token: string, resto: string[], data: Buffer) {
  // Con la barra final las rutas relativas del HTML (logo.png) caen dentro de /p/<código>/.
  if (!resto.length) return res.redirect(302, `${req.baseUrl}/${token}/${req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : ""}`);
  const z = indexZip(data);
  let path: string;
  try { path = decodeURIComponent(resto.join("/")); } catch { path = "\0"; }
  if (path === "") path = "index.html";
  const real = z.ok ? z.index.files.get(path) : undefined;
  const body = real ? readEntry(data, real) : null;
  if (!body) return send(res, 404, "text/html; charset=utf-8", NO_DISPONIBLE);
  const type = entryContentType(path);
  // HTML y SVG pueden traer scripts: mismo aislamiento que el documento principal.
  if (type === "text/html" || type === "image/svg+xml") res.setHeader("Content-Security-Policy", SANDBOX);
  res.setHeader("Access-Control-Allow-Origin", "*"); // el sandbox tiene origen opaco; sin esto fallan fuentes y fetch de recursos propios
  send(res, 200, type === "text/html" ? htmlContentType(body) : type, body);
}

export function registerPropuestaPublicRoutes(app: Express): void {
  // app.use y no app.get("/p/:token"): así un %XX mal formado no revienta al decodificar el parámetro.
  app.use("/p", async (req: Request, res: Response, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    try {
      const [, token = "", ...resto] = req.path.split("/");
      const doc = isToken(token) ? await buscar(token) : null;
      if (!doc) return send(res, 404, "text/html; charset=utf-8", NO_DISPONIBLE);
      const data = Buffer.from(doc.data);
      if (doc.mime === "application/zip") return sirveZip(req, res, token, resto, data);
      if (resto.length) return send(res, 404, "text/html; charset=utf-8", NO_DISPONIBLE);
      const html = doc.mime === "text/html";
      if (html) res.setHeader("Content-Security-Policy", SANDBOX);
      res.setHeader("Content-Disposition", disposition(doc.filename));
      send(res, 200, html ? htmlContentType(data) : "application/pdf", data);
    } catch (e: any) {
      console.error("Propuesta pública:", e?.message ?? e);
      send(res, 500, "text/html; charset=utf-8", NO_DISPONIBLE);
    }
  });
}
