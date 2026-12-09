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

// ───────── Vista pública (sin cookie) ─────────
async function ver(url: string) {
  const r = await fetch(base + url);
  return { status: r.status, h: r.headers, body: Buffer.from(await r.arrayBuffer()) };
}
const noDisponible = async (url: string) => {
  const r = await ver(url);
  assert.equal(r.status, 404, url);
  assert.ok(r.body.toString().includes("Este documento no está disponible"), url);
  assert.equal(r.h.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(r.h.get("cache-control"), "no-store");
};
const nueva = async (filename = "a.html", data = V1) => (await crear("Pública", filename, data)).body as PropuestaDto;

test("link fijo entrega la vigente y link de versión solo la suya", { skip: !run }, async () => {
  const p = await nueva();
  const p2 = (await subir(p.id, "b.pdf", V2)).body as PropuestaDto;
  assert.deepEqual((await ver(p2.url)).body, V2);
  assert.deepEqual((await ver(p2.versiones[0].url)).body, V2);
  assert.deepEqual((await ver(p2.versiones[1].url)).body, V1);
});

test("html sale aislado", { skip: !run }, async () => {
  const r = await ver((await nueva()).url);
  assert.equal(r.status, 200);
  assert.equal(r.h.get("content-type"), "text/html; charset=utf-8");
  assert.equal(r.h.get("content-security-policy"), "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads");
  assert.equal(r.h.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(r.h.get("referrer-policy"), "no-referrer");
  assert.equal(r.h.get("x-content-type-options"), "nosniff");
  assert.equal(r.h.get("cache-control"), "no-store");
  assert.equal(r.h.get("set-cookie"), null);
});

test("pdf sale inline sin sandbox", { skip: !run }, async () => {
  const r = await ver((await nueva("doc.pdf", V2)).url);
  assert.equal(r.h.get("content-type"), "application/pdf");
  assert.equal(r.h.get("content-security-policy"), null);
  assert.match(r.h.get("content-disposition")!, /^inline; filename="doc\.pdf"/);
});

test("desactivar apaga todos los links y reactivar los regresa", { skip: !run }, async () => {
  const p = await nueva();
  const urls = [p.url, p.versiones[0].url];
  await api("PATCH", `/api/propuestas/${p.id}`, { activa: false });
  for (const u of urls) await noDisponible(u);
  await api("PATCH", `/api/propuestas/${p.id}`, { activa: true });
  for (const u of urls) assert.equal((await ver(u)).status, 200);
});

test("retirar apaga su link; con todas retiradas el fijo da 404", { skip: !run }, async () => {
  const p = (await subir((await nueva()).id, "b.pdf", V2)).body as PropuestaDto;
  const [v2, v1] = p.versiones;
  await api("PATCH", `/api/propuestas/versiones/${v2.id}`, { retirada: true });
  await noDisponible(v2.url);
  assert.deepEqual((await ver(p.url)).body, V1);
  await api("PATCH", `/api/propuestas/versiones/${v1.id}`, { retirada: true });
  await noDisponible(p.url);
});

test("nombre con acentos, comillas y emoji", { skip: !run }, async () => {
  const r = await ver((await nueva("Propuesta “año” 🚀 (final)'.pdf", V2)).url);
  assert.equal(r.status, 200);
  assert.match(r.h.get("content-disposition")!, /filename\*=UTF-8''Propuesta%20%E2%80%9Ca%C3%B1o/);
});

test("latin1 no fuerza utf-8", { skip: !run }, async () => {
  const r = await ver((await nueva("l.html", Buffer.from("<p>año</p>", "latin1"))).url);
  assert.equal(r.h.get("content-type"), "text/html");
});

test("links mal formados dan la 404 simple", { skip: !run }, async () => {
  const p = await nueva();
  for (const u of ["/p", "/p/", "/p/abc", `${p.url}/v/2`, "/p/%00", "/p/%E0%A4%A", `/p/${"A".repeat(32)}`]) await noDisponible(u);
});

test("zip: redirige a la barra final y sirve index y recursos con su tipo", { skip: !run }, async () => {
  const { zipSync, strToU8 } = await import("fflate");
  const zip = Buffer.from(zipSync({ "Prop/index.html": strToU8('<img src="logo.png">'), "Prop/logo.png": new Uint8Array([137, 80, 78, 71]), "Prop/img.svg": strToU8("<svg/>") }));
  const p = await nueva("Prop.zip", zip);
  assert.equal(p.versiones[0].mime, "application/zip");
  const red = await fetch(base + p.url, { redirect: "manual" });
  assert.equal(red.status, 302);
  assert.ok(red.headers.get("location")!.endsWith(`/p/${p.url.split("/p/")[1]}/`));
  const idx = await ver(p.url + "/");
  assert.equal(idx.status, 200);
  assert.ok(idx.h.get("content-type")!.startsWith("text/html"));
  assert.ok(idx.h.get("content-security-policy")!.startsWith("sandbox"));
  const img = await ver(p.url + "/logo.png");
  assert.equal(img.status, 200);
  assert.equal(img.h.get("content-type"), "image/png");
  assert.equal(img.h.get("access-control-allow-origin"), "*");
  assert.deepEqual([...img.body], [137, 80, 78, 71]);
  assert.ok((await ver(p.url + "/img.svg")).h.get("content-security-policy")!.startsWith("sandbox"));
  // El link de versión da lo mismo; rutas inexistentes o fuera del zip, 404.
  assert.equal((await ver(p.versiones[0].url + "/logo.png")).status, 200);
  for (const u of ["/nada.png", "/../x", "/%2e%2e/x", "/%E0%A4%A", "/Prop/logo.png"]) await noDisponible(p.url + u);
});

test("eliminar oportunidad borra sus propuestas", { skip: !run }, async () => {
  assert.equal((await api("DELETE", `/api/pipeline/oportunidades/${ids.op}`)).status, 204);
  assert.equal((await api("PATCH", `/api/propuestas/${prop.id}`, { activa: true })).status, 404);
});
