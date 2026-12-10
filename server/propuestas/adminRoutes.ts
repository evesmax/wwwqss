import express, { type Express, type Request, type RequestHandler, type Response } from "express";
import { desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { clientes, oportunidades, propuestas, propuestaVersiones, users } from "@shared/schema";
import type { ClientePropuestasDto, PropuestaDto } from "@shared/propuestas";
import { writeAudit } from "../serviceDesk/audit";
import { MSG_TOO_BIG, newToken, publicUrl, validatePropuestaFile, versionVigente } from "./rules";

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
const notFound = () => new HttpError(404, "No encontrado");

function wrap(fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler {
  return (req, res) => {
    fn(req, res).catch((e) => {
      if (e instanceof HttpError) return res.status(e.status).json({ message: e.message });
      console.error("Propuestas:", e?.message ?? e);
      res.status(500).json({ message: "Error del servidor" });
    });
  };
}

export const parseRaw = express.raw({ type: () => true, limit: "11mb" });
export const fileBody: RequestHandler = (req, res, next) =>
  parseRaw(req, res, (err: any) => {
    if (!err) return next();
    if (err.type === "entity.too.large") return res.status(413).json({ message: MSG_TOO_BIG });
    res.status(400).json({ message: "No se pudo leer el archivo" });
  });

export function parseId(raw: string): number {
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || n < 1 || n > 2147483647) throw notFound();
  return n;
}

export const titulo = z.string().trim().min(1, "El título es obligatorio").max(150, "El título admite máximo 150 caracteres");
export const nota = z.string().trim().max(500, "La nota admite máximo 500 caracteres").default("");
const patchSchema = z.object({ titulo: titulo.optional(), activa: z.boolean().optional() }).strict()
  .refine((v) => v.titulo !== undefined || v.activa !== undefined, "Nada que cambiar");
const retiroSchema = z.object({ retirada: z.boolean() }).strict();

export function parse<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new HttpError(400, r.error.issues[0]?.message ?? "Datos inválidos");
  return r.data;
}

export function readFile(req: Request) {
  const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const v = validatePropuestaFile(String(req.query.filename ?? ""), data);
  if (!v.ok) throw new HttpError(v.status, v.error);
  return { filename: v.filename, mime: v.mime, size: data.length, data, nota: parse(nota, req.query.nota) };
}

export async function listar(oportunidadIds: number[]): Promise<PropuestaDto[]> {
  if (!oportunidadIds.length) return [];
  const rows = await db.select().from(propuestas).where(inArray(propuestas.oportunidadId, oportunidadIds)).orderBy(desc(propuestas.id));
  if (!rows.length) return [];
  // Sin `data`: los listados nunca cargan los archivos.
  const versiones = await db.select({
    id: propuestaVersiones.id, propuestaId: propuestaVersiones.propuestaId, numero: propuestaVersiones.numero, token: propuestaVersiones.token,
    filename: propuestaVersiones.filename, mime: propuestaVersiones.mime, size: propuestaVersiones.size, nota: propuestaVersiones.nota,
    retirada: propuestaVersiones.retirada, createdAt: propuestaVersiones.createdAt, creadaPor: sql<string | null>`COALESCE(NULLIF(${users.fullName}, ''), ${users.username})`,
  }).from(propuestaVersiones).leftJoin(users, eq(users.id, propuestaVersiones.creadaPor))
    .where(inArray(propuestaVersiones.propuestaId, rows.map((p) => p.id))).orderBy(desc(propuestaVersiones.numero));
  return rows.map((p) => {
    const propias = versiones.filter((v) => v.propuestaId === p.id);
    const vigente = versionVigente(propias);
    return {
      id: p.id, oportunidadId: p.oportunidadId, titulo: p.titulo, activa: p.activa, url: publicUrl(p.token), createdAt: p.createdAt.toISOString(),
      versiones: propias.map(({ token, propuestaId: _, createdAt, ...v }) => ({ ...v, vigente: v.id === vigente?.id, url: publicUrl(token), createdAt: createdAt.toISOString() })),
    };
  });
}

export async function una(id: number): Promise<PropuestaDto> {
  const [p] = await db.select({ op: propuestas.oportunidadId }).from(propuestas).where(eq(propuestas.id, id));
  const dto = p && (await listar([p.op])).find((x) => x.id === id);
  if (!dto) throw notFound();
  return dto;
}

export type Autor = { userId: number | null; agent?: string };
type Archivo = ReturnType<typeof readFile>;
const detalleAutor = (a: Autor) => (a.agent ? { agente: a.agent } : {});

export async function crearPropuesta(oportunidadId: number, t: string, file: Archivo, autor: Autor): Promise<number> {
  return db.transaction(async (tx) => {
    const [p] = await tx.insert(propuestas).values({ oportunidadId, titulo: t, token: newToken(), creadaPor: autor.userId }).returning({ id: propuestas.id });
    await tx.insert(propuestaVersiones).values({ ...file, propuestaId: p.id, numero: 1, token: newToken(), creadaPor: autor.userId });
    await writeAudit({ actorUserId: autor.userId, action: "propuesta.crear", entity: "propuesta", entityId: String(p.id), detail: { oportunidadId, filename: file.filename, ...detalleAutor(autor) } }, tx as any);
    return p.id;
  });
}

export async function agregarVersion(id: number, file: Archivo, autor: Autor): Promise<number> {
  return db.transaction(async (tx) => {
    // El bloqueo serializa subidas simultáneas para que no repitan número.
    const [p] = await tx.select({ id: propuestas.id }).from(propuestas).where(eq(propuestas.id, id)).for("update");
    if (!p) throw notFound();
    const [{ max }] = await tx.select({ max: sql<number>`COALESCE(MAX(${propuestaVersiones.numero}), 0)::int` }).from(propuestaVersiones).where(eq(propuestaVersiones.propuestaId, id));
    await tx.insert(propuestaVersiones).values({ ...file, propuestaId: id, numero: max + 1, token: newToken(), creadaPor: autor.userId });
    await writeAudit({ actorUserId: autor.userId, action: "propuesta.version", entity: "propuesta", entityId: String(id), detail: { numero: max + 1, filename: file.filename, ...detalleAutor(autor) } }, tx as any);
    return max + 1;
  });
}

export function registerPropuestaRoutes(app: Express, requireAuth: any) {
  const actor = (req: Request) => req.session.userId!;

  app.get("/api/pipeline/oportunidades/:id/propuestas", requireAuth, wrap(async (req, res) => {
    res.json(await listar([parseId(req.params.id)]));
  }));

  app.get("/api/catalog/clientes/:id/propuestas", requireAuth, wrap(async (req, res) => {
    const id = parseId(req.params.id);
    const [cliente] = await db.select({ id: clientes.id, codigo: clientes.codigo, nombreNegocio: clientes.nombreNegocio, nombreContacto: clientes.nombreContacto, telefonoContacto: clientes.telefonoContacto })
      .from(clientes).where(eq(clientes.id, id));
    if (!cliente) throw notFound();
    const ops = await db.select({ id: oportunidades.id, codigo: oportunidades.codigo, nombre: oportunidades.nombre, estado: oportunidades.estado })
      .from(oportunidades).where(eq(oportunidades.clienteId, id)).orderBy(desc(oportunidades.id));
    const todas = await listar(ops.map((o) => o.id));
    const dto: ClientePropuestasDto = { cliente, oportunidades: ops.map((o) => ({ ...o, propuestas: todas.filter((p) => p.oportunidadId === o.id) })) };
    res.json(dto);
  }));

  app.post("/api/pipeline/oportunidades/:id/propuestas", requireAuth, fileBody, wrap(async (req, res) => {
    const oportunidadId = parseId(req.params.id);
    const t = parse(titulo, req.query.titulo ?? "");
    const file = readFile(req);
    const [op] = await db.select({ id: oportunidades.id }).from(oportunidades).where(eq(oportunidades.id, oportunidadId));
    if (!op) throw notFound();
    const id = await crearPropuesta(oportunidadId, t, file, { userId: actor(req) });
    res.status(201).json(await una(id));
  }));

  app.post("/api/propuestas/:id/versiones", requireAuth, fileBody, wrap(async (req, res) => {
    const id = parseId(req.params.id);
    const file = readFile(req);
    await agregarVersion(id, file, { userId: actor(req) });
    res.status(201).json(await una(id));
  }));

  app.patch("/api/propuestas/versiones/:id", requireAuth, wrap(async (req, res) => {
    const id = parseId(req.params.id);
    const { retirada } = parse(retiroSchema, req.body);
    const [v] = await db.update(propuestaVersiones).set({ retirada }).where(eq(propuestaVersiones.id, id))
      .returning({ propuestaId: propuestaVersiones.propuestaId, numero: propuestaVersiones.numero });
    if (!v) throw notFound();
    await writeAudit({ actorUserId: actor(req), action: retirada ? "propuesta.retirar" : "propuesta.restaurar", entity: "propuesta", entityId: String(v.propuestaId), detail: { numero: v.numero } });
    res.json(await una(v.propuestaId));
  }));

  app.patch("/api/propuestas/:id", requireAuth, wrap(async (req, res) => {
    const id = parseId(req.params.id);
    const cambios = parse(patchSchema, req.body);
    const [p] = await db.update(propuestas).set(cambios).where(eq(propuestas.id, id)).returning({ id: propuestas.id });
    if (!p) throw notFound();
    await writeAudit({ actorUserId: actor(req), action: "propuesta.editar", entity: "propuesta", entityId: String(id), detail: cambios });
    res.json(await una(id));
  }));

  app.delete("/api/propuestas/:id", requireAuth, wrap(async (req, res) => {
    const id = parseId(req.params.id);
    const [p] = await db.delete(propuestas).where(eq(propuestas.id, id)).returning({ titulo: propuestas.titulo });
    if (!p) throw notFound();
    await writeAudit({ actorUserId: actor(req), action: "propuesta.eliminar", entity: "propuesta", entityId: String(id), detail: { titulo: p.titulo } });
    res.status(204).send();
  }));
}
