// API de propuestas para agentes (MCP). Auth: llave de agente con el permiso "propuestas".
// El agente solo puede subir: crear una propuesta o agregar una versión. Nunca borra, retira ni desactiva.
import type { Express, Request, RequestHandler, Response } from "express";
import { desc, eq, ilike, or, sql } from "drizzle-orm";
import { db } from "../db";
import { clientes, oportunidades } from "@shared/schema";
import type { PropuestaDto } from "@shared/propuestas";
import { agentAuth, setAuditReason, type AgentReq } from "../serviceDesk/agentAuth";
import { agregarVersion, crearPropuesta, fileBody, HttpError, listar, parse, readFile, titulo as tituloSchema, una } from "./adminRoutes";

const resumen = (p: PropuestaDto) => {
  const v = p.versiones.find((x) => x.vigente) ?? null;
  return { id: p.id, titulo: p.titulo, activa: p.activa, url: p.url, versiones: p.versiones.length, vigente: v && { numero: v.numero, filename: v.filename, url: v.url, createdAt: v.createdAt } };
};

/** Un agente sin el permiso recibe 403; la razón queda en la auditoría de la llave. */
const requirePropuestas: RequestHandler = (req, res, next) => {
  if ((req as AgentReq).agent.permissions.includes("propuestas")) return next();
  setAuditReason(res, "sin permiso propuestas");
  res.status(403).json({ message: "Esta llave no puede subir propuestas." });
};

function wrapAgent(fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler {
  return (req, res) => {
    fn(req, res).catch((e) => {
      if (e instanceof HttpError) { setAuditReason(res, e.message); return res.status(e.status).json({ message: e.message }); }
      console.error("Propuestas agente:", e?.message ?? e);
      res.status(500).json({ message: "Error del servidor" });
    });
  };
}

async function oportunidadPor(ref: string) {
  const r = decodeURIComponent(ref).trim();
  const [op] = await db.select({ id: oportunidades.id, codigo: oportunidades.codigo, nombre: oportunidades.nombre })
    .from(oportunidades).where(/^\d+$/.test(r) && Number(r) <= 2147483647 ? eq(oportunidades.id, Number(r)) : eq(sql`upper(${oportunidades.codigo})`, r.toUpperCase()));
  if (!op) throw new HttpError(404, "Oportunidad no encontrada");
  return op;
}

const sinExtension = (f: string) => f.replace(/\.(html?|pdf|zip)$/i, "").trim().slice(0, 150) || "Propuesta";

export function registerPropuestaAgentRoutes(app: Express): void {
  const A = "/api/v1/agent";

  app.get(`${A}/oportunidades`, agentAuth, requirePropuestas, wrapAgent(async (req, res) => {
    const q = String(req.query.q ?? "").trim().slice(0, 100);
    if (q.length < 2) throw new HttpError(400, "Escribe al menos 2 caracteres para buscar");
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const ops = await db.select({ id: oportunidades.id, codigo: oportunidades.codigo, nombre: oportunidades.nombre, estado: oportunidades.estado, cliente: clientes.nombreNegocio })
      .from(oportunidades).leftJoin(clientes, eq(clientes.id, oportunidades.clienteId))
      .where(or(ilike(oportunidades.codigo, like), ilike(oportunidades.nombre, like), ilike(clientes.nombreNegocio, like)))
      .orderBy(desc(oportunidades.id)).limit(10);
    const props = await listar(ops.map((o) => o.id));
    res.json(ops.map((o) => ({ ...o, propuestas: props.filter((p) => p.oportunidadId === o.id).map(resumen) })));
  }));

  // Sube un archivo (cuerpo binario). Query: filename, titulo?, nota?, propuesta_id? + reemplazar=1, nueva=1.
  app.post(`${A}/oportunidades/:ref/propuestas`, agentAuth, requirePropuestas, fileBody, wrapAgent(async (req, res) => {
    const autor = { userId: null, agent: (req as AgentReq).agent.key.name };
    const op = await oportunidadPor(req.params.ref);
    const file = readFile(req);
    const existentes = (await listar([op.id])).filter((p) => p.activa);
    const titulo = req.query.titulo ? parse(tituloSchema, String(req.query.titulo)) : "";
    const nueva = req.query.nueva === "1", reemplazar = req.query.reemplazar === "1";

    if (existentes.length && !nueva) {
      // Sustituir la propuesta vigente exige confirmación explícita y decir cuál.
      const objetivo = existentes.find((p) => String(p.id) === String(req.query.propuesta_id ?? ""));
      if (!reemplazar || !objetivo) {
        setAuditReason(res, "ya existen propuestas: falta confirmar");
        return res.status(409).json({ code: "exists", message: "La oportunidad ya tiene propuestas. Confirma con el usuario si se agrega una versión nueva a una de ellas (reemplazar=1 y propuesta_id) o si se crea otra opción (nueva=1).", oportunidad: op, propuestas: existentes.map(resumen) });
      }
      const numero = await agregarVersion(objetivo.id, file, autor);
      const dto = await una(objetivo.id);
      return res.status(201).json({ accion: "version", oportunidad: op, numero, propuesta: resumen(dto), version: dto.versiones.find((v) => v.numero === numero) });
    }
    const id = await crearPropuesta(op.id, titulo || sinExtension(file.filename), file, autor);
    const dto = await una(id);
    res.status(201).json({ accion: "creada", oportunidad: op, numero: 1, propuesta: resumen(dto), version: dto.versiones[0] });
  }));
}
