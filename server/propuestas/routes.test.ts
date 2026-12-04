// Integración por HTTP contra una rama desechable de Neon. Solo con RUN_DB_TESTS=1.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { and, eq, inArray } from "drizzle-orm";
import { MAX_PROPUESTA_BYTES, type ClientePropuestasDto, type PropuestaDto } from "@shared/propuestas";

const run = process.env.RUN_DB_TESTS === "1";
let base = "", server: any, cookie = "";
const ids = { user: 0, cliente: 0, etapa: 0, op: 0, opVacia: 0 };
const V1 = Buffer.from("<!doctype html><h1>versión 1</h1>");
const V2 = Buffer.from("%PDF-1.7\nversion dos");

async function api(method: string, path: string, body?: unknown, auth = true) {
  const raw = Buffer.isBuffer(body);
  const r = await fetch(base + path, {
    method,
    headers: { "content-type": raw ? "application/octet-stream" : "application/json", ...(auth ? { cookie } : {}) },
    body: body === undefined ? undefined : raw ? (body as Buffer) : JSON.stringify(body),
  });
  const text = await r.text();
  let parsed: any = null; try { parsed = text ? JSON.parse(text) : null; } catch { /* no JSON */ }
  return { status: r.status, body: parsed };
}
const q = (o: Record<string, string>) => new URLSearchParams(o).toString();
const crear = (titulo: string, filename: string, data: Buffer, op = ids.op) => api("POST", `/api/pipeline/oportunidades/${op}/propuestas?${q({ titulo, filename })}`, data);
const subir = (id: number, filename: string, data: Buffer) => api("POST", `/api/propuestas/${id}/versiones?${q({ filename })}`, data);
const vigentes = (p: PropuestaDto) => p.versiones.filter((v) => v.vigente).map((v) => v.numero);

before(async () => {
  if (!run) return;
  process.env.SESSION_SECRET ||= "test-session-secret";
  const express = (await import("express")).default;
  const { registerRoutes } = await import("../routes");
  const { ensureServiceDeskSchema } = await import("../serviceDesk/migrate");
  const { ensurePropuestasSchema } = await import("./migrate");
  const { db } = await import("../db");
  const s = await import("@shared/schema");
  const { hashPassword } = await import("../auth");
  await ensureServiceDeskSchema();
  await ensurePropuestasSchema();
  const app = express();
  app.use(express.json());
  server = await registerRoutes(app);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  base = `http://127.0.0.1:${server.address().port}`;

  const stamp = Date.now().toString(36).toUpperCase();
  const [u] = await db.insert(s.users).values({ username: `tmpt_prop_${stamp}`, password: hashPassword("pw-test-12345"), email: "tmpt@t.test", fullName: "TMPT Autor", active: true }).returning();
  ids.user = u.id;
  const [c] = await db.insert(s.clientes).values({ codigo: `TMPT-PR-${stamp}`, nombreNegocio: "TMPT propuestas" }).returning();
  ids.cliente = c.id;
  const [e] = await db.insert(s.etapasVenta).values({ codigoEtapa: `TMPT-${stamp}`, etapa: "TMPT" }).returning();
  ids.etapa = e.id;
  const mkOp = async (n: string) => (await db.insert(s.oportunidades).values({ codigo: `TMPT-${n}-${stamp}`, nombre: `TMPT ${n}`, clienteId: c.id, etapaVentaId: e.id }).returning())[0].id;
  ids.op = await mkOp("OP");
  ids.opVacia = await mkOp("VACIA");
  const r = await fetch(base + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: u.username, password: "pw-test-12345" }) });
  assert.equal(r.status, 200);
  cookie = r.headers.getSetCookie()[0].split(";")[0];
});

after(async () => {
  if (!run) return;
  const { db, pool } = await import("../db");
  const s = await import("@shared/schema");
  server?.close();
  await db.delete(s.oportunidades).where(inArray(s.oportunidades.id, [ids.op, ids.opVacia]));
  await db.delete(s.clientes).where(eq(s.clientes.id, ids.cliente));
  await db.delete(s.etapasVenta).where(eq(s.etapasVenta.id, ids.etapa));
  await db.delete(s.users).where(eq(s.users.id, ids.user));
  await pool.end();
});

let prop: PropuestaDto;

test("la API exige sesión", { skip: !run }, async () => {
  assert.equal((await api("GET", `/api/pipeline/oportunidades/${ids.op}/propuestas`, undefined, false)).status, 401);
  assert.equal((await api("POST", `/api/pipeline/oportunidades/${ids.op}/propuestas?titulo=x&filename=a.html`, V1, false)).status, 401);
});

test("crear devuelve v1 vigente, sin data", { skip: !run }, async () => {
  const r = await crear("Opción A", "propuesta.html", V1);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  prop = r.body;
  assert.equal(prop.versiones.length, 1);
  assert.equal(prop.versiones[0].vigente, true);
  assert.equal(prop.versiones[0].creadaPor, "TMPT Autor");
  assert.equal(prop.versiones[0].size, V1.length);
  assert.equal("data" in prop.versiones[0], false);
  assert.match(prop.url, /\/p\/[A-Za-z0-9_-]{32}$/);
  assert.notEqual(prop.versiones[0].url, prop.url);
});

test("nueva versión pasa a vigente", { skip: !run }, async () => {
  const r = await subir(prop.id, "propuesta.pdf", V2);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  prop = r.body;
  assert.deepEqual(prop.versiones.map((v) => v.numero), [2, 1]);
  assert.deepEqual(vigentes(prop), [2]);
});

test("retirar la 2 devuelve la vigencia a la 1; restaurar la regresa", { skip: !run }, async () => {
  const v2 = prop.versiones[0].id;
  assert.deepEqual(vigentes((await api("PATCH", `/api/propuestas/versiones/${v2}`, { retirada: true })).body), [1]);
  assert.deepEqual(vigentes((await api("PATCH", `/api/propuestas/versiones/${v2}`, { retirada: false })).body), [2]);
});

test("subidas simultáneas numeran distinto", { skip: !run }, async () => {
  const rs = await Promise.all([subir(prop.id, "a.html", V1), subir(prop.id, "b.html", V1)]);
  assert.deepEqual(rs.map((r) => r.status), [201, 201]);
  const list = (await api("GET", `/api/pipeline/oportunidades/${ids.op}/propuestas`)).body as PropuestaDto[];
  assert.deepEqual(list[0].versiones.map((v) => v.numero), [4, 3, 2, 1]);
});

test("renombrar y desactivar", { skip: !run }, async () => {
  const r = await api("PATCH", `/api/propuestas/${prop.id}`, { titulo: "  Opción A bis ", activa: false });
  assert.equal(r.body.titulo, "Opción A bis");
  assert.equal(r.body.activa, false);
});

test("validaciones", { skip: !run }, async () => {
  assert.equal((await crear("  ", "a.html", V1)).status, 400);
  assert.equal((await crear("x".repeat(151), "a.html", V1)).status, 400);
  assert.equal((await crear("t", "a.zip", V1)).status, 400);
  for (const size of [MAX_PROPUESTA_BYTES + 1, 12 * 1024 * 1024]) {
    const r = await crear("t", "a.html", Buffer.alloc(size, 97));
    assert.equal(r.status, 413);
    assert.equal(r.body.message, "El archivo excede 10 MB");
  }
  assert.equal((await crear("t", "a.html", V1, 999999999)).status, 404);
  assert.equal((await api("PATCH", "/api/propuestas/abc", { activa: true })).status, 404);
  assert.equal((await api("PATCH", "/api/propuestas/99999999999", { activa: true })).status, 404);
  assert.equal((await api("PATCH", `/api/propuestas/${prop.id}`, { activa: "si" })).status, 400);
  assert.equal((await subir(999999999, "a.html", V1)).status, 404);
});

test("listado por cliente agrupa por oportunidad", { skip: !run }, async () => {
  const r = await api("GET", `/api/catalog/clientes/${ids.cliente}/propuestas`);
  const body = r.body as ClientePropuestasDto;
  assert.equal(body.cliente.nombreNegocio, "TMPT propuestas");
  assert.equal(body.oportunidades.find((o) => o.id === ids.op)!.propuestas.length, 1);
  assert.deepEqual(body.oportunidades.find((o) => o.id === ids.opVacia)!.propuestas, []);
  assert.equal((await api("GET", "/api/catalog/clientes/999999999/propuestas")).status, 404);
});

test("eliminar propuesta", { skip: !run }, async () => {
  const p = (await crear("Para borrar", "a.html", V1)).body as PropuestaDto;
  assert.equal((await api("DELETE", `/api/propuestas/${p.id}`)).status, 204);
  assert.equal((await api("PATCH", `/api/propuestas/${p.id}`, { activa: true })).status, 404);
});

test("queda en auditoría", { skip: !run }, async () => {
  const { db } = await import("../db");
  const s = await import("@shared/schema");
  const rows = await db.select({ a: s.sdAuditLog.action }).from(s.sdAuditLog).where(and(eq(s.sdAuditLog.actorUserId, ids.user), eq(s.sdAuditLog.entity, "propuesta")));
  const acciones = new Set(rows.map((r) => r.a));
  for (const a of ["propuesta.crear", "propuesta.version", "propuesta.editar", "propuesta.retirar", "propuesta.restaurar", "propuesta.eliminar"]) assert.ok(acciones.has(a), a);
});

test("eliminar oportunidad borra sus propuestas", { skip: !run }, async () => {
  assert.equal((await api("DELETE", `/api/pipeline/oportunidades/${ids.op}`)).status, 204);
  assert.equal((await api("PATCH", `/api/propuestas/${prop.id}`, { activa: true })).status, 404);
});
