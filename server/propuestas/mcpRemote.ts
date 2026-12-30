// MCP remoto (Streamable HTTP, sin sesión): un agente se conecta con solo la URL y su llave (Authorization: Bearer qa_…).
// Qué herramientas ofrece sale de los permisos de la llave. Atender y liberar tickets sigue en el MCP local de mcp/.
import type { Express, Request, RequestHandler, Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { agentAuth, type AgentReq } from "../serviceDesk/agentAuth";
import { buscarOportunidades, decidirSubida, subirPropuesta, type Destino } from "./agentRoutes";
import { HttpError } from "./adminRoutes";
import { validatePropuestaFile } from "./rules";
import { signUpload, UPLOAD_TTL_MS } from "./uploadToken";
import { INSTRUCCIONES_TICKETS, registerTicketTools } from "../serviceDesk/mcpTicketTools";

const INSTRUCCIONES_PROPUESTAS = `Propuestas del CRM de QSS. Flujo: (1) si no tienes el código de la oportunidad, busca con buscar_oportunidad. (2) Sube con subir_propuesta (HTML como texto) o, para ZIP/PDF/carpeta, con preparar_subida_archivo y luego curl. Si la oportunidad ya tiene propuestas, NO se sustituye nada: el servidor te lista las existentes; pregunta al usuario si agrega una versión nueva a una (propuesta_id + confirmado_por_usuario=true) o crea otra opción (nueva_opcion=true y titulo). Nunca marques confirmado_por_usuario sin que el usuario lo haya aprobado en esta conversación. Nunca imprimas la llave del agente.`;

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const fail = (e: unknown) => ({ isError: true, content: [{ type: "text" as const, text: e instanceof HttpError ? e.message : (console.error("MCP remoto:", (e as Error)?.message), "Error del servidor") }] });
const run = (fn: () => Promise<ReturnType<typeof text>>) => fn().catch(fail);

const destino = {
  oportunidad: z.string().min(1).max(60).describe("Código de la oportunidad (ej. OP-0012) o su id; si no lo sabes, usa buscar_oportunidad"),
  titulo: z.string().max(150).optional().describe("Título de la propuesta (por omisión, el nombre del archivo). Obligatorio al crear otra opción"),
  nota: z.string().max(500).optional().describe("Nota interna de la versión"),
  propuesta_id: z.number().int().positive().optional().describe("Propuesta existente a la que se agrega una versión nueva (queda vigente)"),
  confirmado_por_usuario: z.boolean().optional().describe("true SOLO si el usuario aprobó explícitamente agregar una versión nueva a `propuesta_id` en esta conversación"),
  nueva_opcion: z.boolean().optional().describe("true para crear otra propuesta (opción) en una oportunidad que ya tiene; no reemplaza nada"),
};
type Args = { oportunidad: string; titulo?: string; nota?: string; propuesta_id?: number; confirmado_por_usuario?: boolean; nueva_opcion?: boolean };
const toDestino = (a: Args): Destino => ({ ref: a.oportunidad, titulo: a.titulo ?? "", nueva: !!a.nueva_opcion, reemplazar: !!a.confirmado_por_usuario, propuestaId: a.propuesta_id ? String(a.propuesta_id) : "" });

function conflicto(b: any): string {
  const list = b.propuestas.map((p: any) => `  • [id ${p.id}] ${p.titulo} · ${p.versiones} versión(es), vigente v${p.vigente?.numero ?? "-"} (${p.vigente?.filename ?? ""}) · ${p.url}`).join("\n");
  return `NO SE SUBIÓ NADA. ${b.oportunidad.codigo} — ${b.oportunidad.nombre} ya tiene propuestas:\n${list}\n\nPregunta al usuario qué prefiere:\n1) Agregar una versión nueva a una existente (queda vigente; las anteriores se conservan): vuelve a llamar con propuesta_id y confirmado_por_usuario=true.\n2) Crear otra opción sin tocar las existentes: vuelve a llamar con nueva_opcion=true y un titulo.`;
}
function exito(b: any): string {
  return `${b.accion === "creada" ? "Propuesta creada" : `Versión ${b.numero} agregada y vigente`} en ${b.oportunidad.codigo} — ${b.oportunidad.nombre}.\nTítulo: ${b.propuesta.titulo}\nArchivo: ${b.version.filename} (${(b.version.size / 1024).toFixed(0)} KB)\nLink fijo (siempre la versión vigente): ${b.propuesta.url}\nLink de esta versión: ${b.version.url}`;
}

function buildServer(req: Request): McpServer {
  const { key } = (req as AgentReq).agent;
  const base = (process.env.PUBLIC_BASE_URL ?? `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");
  const { permissions } = (req as AgentReq).agent;
  const propuestas = permissions.includes("propuestas");
  const server = new McpServer({ name: "qss", version: "1.1.0" }, { instructions: [INSTRUCCIONES_TICKETS, propuestas ? INSTRUCCIONES_PROPUESTAS : ""].filter(Boolean).join("\n\n") });
  registerTicketTools(server, req, permissions);
  if (!propuestas) return server;

  server.tool("buscar_oportunidad", "Busca oportunidades del CRM por código, nombre o cliente y muestra sus propuestas actuales (con link).", {
    texto: z.string().min(2).max(100).describe("Código (ej. OP-0012), parte del nombre de la oportunidad o del cliente"),
  }, (a) => run(async () => {
    const rows = await buscarOportunidades(a.texto);
    if (!rows.length) return text("Sin coincidencias.");
    return text(rows.map((o) => `${o.codigo} — ${o.nombre} (${o.cliente ?? "sin cliente"}, ${o.estado})\n` + (o.propuestas.length
      ? o.propuestas.map((p) => `  • [id ${p.id}] ${p.titulo}${p.activa ? "" : " (desactivada)"} · ${p.versiones} versión(es), vigente v${p.vigente?.numero ?? "-"} · ${p.url}`).join("\n")
      : "  (sin propuestas)")).join("\n"));
  }));

  server.tool("subir_propuesta", "Sube una propuesta HTML completa (el contenido como texto) a una oportunidad y devuelve el link público para el cliente. Sin propuestas previas la crea; si ya hay, no sustituye nada y te lista las existentes para preguntar al usuario. Para ZIP, PDF o carpetas usa preparar_subida_archivo.", {
    ...destino, html: z.string().min(1).describe("HTML completo de la propuesta (máx. 10 MB)"),
  }, (a) => run(async () => {
    const data = Buffer.from(a.html, "utf8");
    const v = validatePropuestaFile(`${(a.titulo ?? "propuesta").replace(/\.html?$/i, "").replace(/[\\/]/g, "-")}.html`, data);
    if (!v.ok) throw new HttpError(v.status, v.error);
    const r = await subirPropuesta({ ...toDestino(a), file: { filename: v.filename, mime: v.mime, size: data.length, data, nota: (a.nota ?? "").trim() }, agent: key.name });
    return text(r.status === 409 ? conflicto(r.body) : exito(r.body));
  }));

  server.tool("preparar_subida_archivo", "Para subir un ZIP (HTML + imágenes/recursos), PDF o carpeta: valida la oportunidad y devuelve un comando curl con un enlace de un solo uso (10 min) para enviar el archivo desde la máquina del agente. Si la oportunidad ya tiene propuestas, igual que subir_propuesta: no emite el enlace hasta que el usuario decida. Una carpeta debe comprimirse antes en un .zip con index.html.", {
    ...destino, filename: z.string().min(1).max(150).describe("Nombre del archivo a subir, con extensión .zip, .pdf, .html o .htm"),
  }, (a) => run(async () => {
    if (!/\.(html?|pdf|zip)$/i.test(a.filename)) throw new HttpError(400, "Solo se permiten archivos HTML, PDF o ZIP");
    const d = toDestino(a);
    const r = await decidirSubida(d);
    if (r.tipo === "conflicto") return text(conflicto(r.body));
    const token = signUpload({ k: key.keyId, ref: a.oportunidad, filename: a.filename, titulo: d.titulo, nota: a.nota ?? "", pid: d.propuestaId, rep: d.reemplazar, nueva: d.nueva }, key.secretHash);
    const url = `${base}/api/v1/agent-upload/${token}`;
    const accion = r.tipo === "version" ? `agregará la versión nueva a "${r.objetivo.titulo}"` : "creará la propuesta";
    return text(`Listo: ${r.op.codigo} — ${r.op.nombre}. Al enviar el archivo se ${accion}.\nEjecuta en la máquina donde está el archivo (el enlace sirve una vez y vence en ${UPLOAD_TTL_MS / 60000} min):\n\ncurl -sS -X POST --data-binary @"<ruta/al/${a.filename}>" "${url}"\n\nLa respuesta es JSON con el link público (propuesta.url y version.url): compártelo con el usuario. Si el enlace venció, vuelve a llamar a esta herramienta.`);
  }));

  return server;
}

export function registerMcpRemote(app: Express, auth: RequestHandler[] = [agentAuth]): void {
  app.post("/mcp", ...auth, async (req: Request, res: Response) => {
    const call = req.body?.method === "tools/call" ? String(req.body?.params?.name ?? "") : "";
    res.locals.auditAction = call ? `mcp:${call.slice(0, 40)}` : `mcp:${String(req.body?.method ?? "").slice(0, 40)}`;
    const server = buildServer(req);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => { void transport.close(); void server.close(); });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e: any) {
      console.error("MCP remoto:", e?.message ?? e);
      if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Error del servidor" }, id: null });
    }
  });
  const noSession = (_req: Request, res: Response) => void res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "Método no permitido: este servidor no usa sesiones" }, id: null });
  app.get("/mcp", noSession);
  app.delete("/mcp", noSession);
}
