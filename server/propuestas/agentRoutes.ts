// API de propuestas para agentes (MCP). Auth: llave de agente con el permiso "propuestas".
// El agente solo puede subir: crear una propuesta o agregar una versión. Nunca borra, retira ni desactiva.
import type { Express, Request, RequestHandler, Response } from "express";
import { desc, eq, ilike, or, sql } from "drizzle-orm";
import { db } from "../db";
import { clientes, oportunidades, sdAgentKeys } from "@shared/schema";
import type { PropuestaDto } from "@shared/propuestas";
import { agentAuth, auditAgentRequest, setAuditReason, type AgentReq } from "../serviceDesk/agentAuth";
import { normalizePermissions } from "../serviceDesk/agentPermissions";
import { agregarVersion, crearPropuesta, fileBody, HttpError, listar, nota as notaSchema, parse, readFile, titulo as tituloSchema, una } from "./adminRoutes";
import { validatePropuestaFile } from "./rules";
import { consumirUpload, peekUpload, verifyUpload } from "./uploadToken";

type Archivo = ReturnType<typeof readFile>;

export const resumen = (p: PropuestaDto) => {
  const v = p.versiones.find((x) => x.vigente) ?? null;
  return { id: p.id, titulo: p.titulo, activa: p.activa, url: p.url, versiones: p.versiones.length, vigente: v && { numero: v.numero, filename: v.filename, url: v.url, createdAt: v.createdAt } };
};

/** Un agente sin el permiso recibe 403; la razón queda en la auditoría de la llave. */
export const requirePropuestas: RequestHandler = (req, res, next) => {
  if ((req as AgentReq).agent.permissions.includes("propuestas")) return next();
  setAuditReason(res, "sin permiso propuestas");
  res.status(403).json({ message: "Esta llave no puede subir propuestas." });
};

function wrapAgent(fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler {
  return (req, res) => {
    fn(req, res).catch((e) => {
      if (e instanceof HttpError) { setAuditReason(res, e.message); return res.status(e.status).json({ message: e.message }); }
      if (e?.name === "ZodError") return res.status(400).json({ message: e.issues?.[0]?.message ?? "Datos inválidos" });
      console.error("Propuestas agente:", e?.message ?? e);
      res.status(500).json({ message: "Error del servidor" });
    });
  };
}

async function oportunidadPor(ref: string) {
  let r = ref.trim();
  try { r = decodeURIComponent(r); } catch { /* se usa tal cual */ }
  const [op] = await db.select({ id: oportunidades.id, codigo: oportunidades.codigo, nombre: oportunidades.nombre })
    .from(oportunidades).where(/^\d+$/.test(r) && Number(r) <= 2147483647 ? eq(oportunidades.id, Number(r)) : eq(sql`upper(${oportunidades.codigo})`, r.toUpperCase()));
  if (!op) throw new HttpError(404, "Oportunidad no encontrada");
  return op;
}

const sinExtension = (f: string) => f.replace(/\.(html?|pdf|zip)$/i, "").trim().slice(0, 150) || "Propuesta";

export async function buscarOportunidades(texto: string) {
  const q = texto.trim().slice(0, 100);
  if (q.length < 2) throw new HttpError(400, "Escribe al menos 2 caracteres para buscar");
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const ops = await db.select({ id: oportunidades.id, codigo: oportunidades.codigo, nombre: oportunidades.nombre, estado: oportunidades.estado, cliente: clientes.nombreNegocio })
    .from(oportunidades).leftJoin(clientes, eq(clientes.id, oportunidades.clienteId))
    .where(or(ilike(oportunidades.codigo, like), ilike(oportunidades.nombre, like), ilike(clientes.nombreNegocio, like)))
    .orderBy(desc(oportunidades.id)).limit(10);
  const props = await listar(ops.map((o) => o.id));
  return ops.map((o) => ({ ...o, propuestas: props.filter((p) => p.oportunidadId === o.id).map(resumen) }));
}

export interface Destino { ref: string; titulo: string; nueva: boolean; reemplazar: boolean; propuestaId: string }

/** Decide qué pasaría con una subida, sin escribir nada. Sustituir una propuesta existente exige confirmación y decir cuál. */
export async function decidirSubida(d: Destino) {
  const op = await oportunidadPor(d.ref);
  const existentes = (await listar([op.id])).filter((p) => p.activa);
  if (existentes.length && !d.nueva) {
    const objetivo = existentes.find((p) => String(p.id) === d.propuestaId);
    if (!d.reemplazar || !objetivo) {
      return { tipo: "conflicto" as const, op, body: { code: "exists", message: "La oportunidad ya tiene propuestas. Confirma con el usuario si se agrega una versión nueva a una de ellas (reemplazar=1 y propuesta_id) o si se crea otra opción (nueva=1).", oportunidad: op, propuestas: existentes.map(resumen) } };
    }
    return { tipo: "version" as const, op, objetivo };
  }
  return { tipo: "crear" as const, op };
}

export async function subirPropuesta(d: Destino & { file: Archivo; agent: string }): Promise<{ status: 201 | 409; body: any }> {
  const autor = { userId: null, agent: d.agent };
  const r = await decidirSubida(d);
  if (r.tipo === "conflicto") return { status: 409, body: r.body };
  if (r.tipo === "version") {
    const numero = await agregarVersion(r.objetivo.id, d.file, autor);
    const dto = await una(r.objetivo.id);
    return { status: 201, body: { accion: "version", oportunidad: r.op, numero, propuesta: resumen(dto), version: dto.versiones.find((v) => v.numero === numero) } };
  }
  const id = await crearPropuesta(r.op.id, d.titulo || sinExtension(d.file.filename), d.file, autor);
  const dto = await una(id);
  return { status: 201, body: { accion: "creada", oportunidad: r.op, numero: 1, propuesta: resumen(dto), version: dto.versiones[0] } };
}

export function registerPropuestaAgentRoutes(app: Express): void {
  const A = "/api/v1/agent";

  app.get(`${A}/oportunidades`, agentAuth, requirePropuestas, wrapAgent(async (req, res) => {
    res.json(await buscarOportunidades(String(req.query.q ?? "")));
  }));

  // Sube un archivo (cuerpo binario). Query: filename, titulo?, nota?, propuesta_id? + reemplazar=1, nueva=1.
  app.post(`${A}/oportunidades/:ref/propuestas`, agentAuth, requirePropuestas, fileBody, wrapAgent(async (req, res) => {
    const r = await subirPropuesta({
      ref: req.params.ref, file: readFile(req), agent: (req as AgentReq).agent.key.name,
      titulo: req.query.titulo ? parse(tituloSchema, String(req.query.titulo)) : "", nueva: req.query.nueva === "1",
      reemplazar: req.query.reemplazar === "1", propuestaId: String(req.query.propuesta_id ?? ""),
    });
    if (r.status === 409) setAuditReason(res, "ya existen propuestas: falta confirmar");
    res.status(r.status).json(r.body);
  }));

  // Subida con enlace firmado (MCP remoto): sin Bearer; la firma identifica a la llave y limita qué se puede subir.
  app.post(`${A}-upload/:token`, fileBody, wrapAgent(async (req, res) => {
    const token = String(req.params.token);
    const claims = peekUpload(token);
    const [k] = claims ? await db.select().from(sdAgentKeys).where(eq(sdAgentKeys.keyId, claims.k)) : [];
    const ok = claims && k && k.active && verifyUpload(token, k.secretHash);
    if (!ok || !normalizePermissions(k.permissions).includes("propuestas")) return void res.status(401).json({ message: "Enlace de subida inválido o vencido" });
    const route = `${A}-upload/:token`;
    if (!consumirUpload(claims.jti, claims.exp)) { auditAgentRequest({ keyId: k.id, method: "POST", route, action: "subir_propuesta", status: 401, reason: "enlace ya usado" }); return void res.status(401).json({ message: "Este enlace ya se usó. Pide uno nuevo." }); }
    let status = 500; let reason: string | null = null;
    try {
      const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const v = validatePropuestaFile(claims.filename, data);
      if (!v.ok) throw new HttpError(v.status, v.error);
      const file: Archivo = { filename: v.filename, mime: v.mime, size: data.length, data, nota: parse(notaSchema, claims.nota) };
      const r = await subirPropuesta({ ref: claims.ref, file, agent: k.name, titulo: claims.titulo, nueva: claims.nueva, reemplazar: claims.rep, propuestaId: claims.pid });
      status = r.status; if (status === 409) reason = "ya existen propuestas: falta confirmar";
      res.status(r.status).json(r.body);
    } catch (e: any) {
      if (e instanceof HttpError) { status = e.status; reason = e.message; return void res.status(e.status).json({ message: e.message }); }
      console.error("Propuestas subida firmada:", e?.message ?? e);
      res.status(500).json({ message: "Error del servidor" });
    } finally {
      auditAgentRequest({ keyId: k.id, method: "POST", route, action: "subir_propuesta", status, reason });
    }
  }));
}
