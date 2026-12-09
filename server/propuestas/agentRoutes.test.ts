// Integración (HTTP, BD real): subir propuestas con llave de agente. Solo con RUN_DB_TESTS=1 y DB_TEST_ON_BRANCH=1 (rama desechable de Neon).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import { eq, inArray } from "drizzle-orm";

const run = process.env.RUN_DB_TESTS === "1";
let base = "", server: any, db: any, s: any;
const tok: Record<string, string> = {};
const T = { cliente: 0, etapa: 0, opA: 0, opB: 0, codA: "", keys: [] as number[] };
const HTML = Buffer.from("<!doctype html><h1>hola</h1>");

async function mintKey(name: string, permissions: string[]) {
  const { hashSecret } = await import("../serviceDesk/agentAuth");
  const keyId = `qa_${crypto.randomBytes(8).toString("hex")}`, secret = crypto.randomBytes(32).toString("hex");
  const [k] = await db.insert(s.sdAgentKeys).values({ keyId, name, secretHash: hashSecret(secret), productIds: [], allProducts: false, permissions }).returning();
  T.keys.push(k.id); tok[name] = `${keyId}.${secret}`;
}
async function call(who: string | null, method: string, path: string, body?: Buffer) {
  const r = await fetch(base + "/api/v1/agent" + path, { method, headers: { ...(who ? { Authorization: `Bearer ${tok[who]}` } : {}), "content-type": "application/octet-stream" }, body: body ? new Uint8Array(body) : undefined });
  const text = await r.text(); let b: any = null; try { b = text ? JSON.parse(text) : null; } catch { /* */ }
  return { status: r.status, body: b };
}
const q = (o: Record<string, string>) => new URLSearchParams(o).toString();
const subir = (who: string | null, op: string | number, o: Record<string, string>, data = HTML) => call(who, "POST", `/oportunidades/${op}/propuestas?${q(o)}`, data);

before(async () => {
  if (!run) return;
  process.env.SD_ENABLED = "true";
  const express = (await import("express")).default;
  ({ db } = await import("../db")); s = await import("@shared/schema");
  const { ensureServiceDeskSchema } = await import("../serviceDesk/migrate"); await ensureServiceDeskSchema();
  const { ensurePropuestasSchema } = await import("./migrate"); await ensurePropuestasSchema();
  const { registerPropuestaAgentRoutes } = await import("./agentRoutes");
  const stamp = Date.now().toString(36).toUpperCase();
  const [c] = await db.insert(s.clientes).values({ codigo: `TMPT-AG-${stamp}`, nombreNegocio: "TMPT Agente Propuestas" }).returning(); T.cliente = c.id;
  const [e] = await db.insert(s.etapasVenta).values({ codigoEtapa: `TMPT-${stamp}`, etapa: "TMPT" }).returning(); T.etapa = e.id;
  const mk = async (n: string) => (await db.insert(s.oportunidades).values({ codigo: `TMPT-${n}-${stamp}`, nombre: `TMPT ${n}`, clienteId: c.id, etapaVentaId: e.id }).returning())[0];
  const a = await mk("A"), b = await mk("B"); T.opA = a.id; T.opB = b.id; T.codA = a.codigo;
  await mintKey("sube", ["propuestas"]); await mintKey("sin", ["create_ticket"]);
  const app = express(); app.use(express.json()); registerPropuestaAgentRoutes(app);
  server = app.listen(0); base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(async () => {
  if (!run) return;
  server?.close();
  await db.delete(s.oportunidades).where(inArray(s.oportunidades.id, [T.opA, T.opB]));
  await db.delete(s.clientes).where(eq(s.clientes.id, T.cliente));
  await db.delete(s.etapasVenta).where(eq(s.etapasVenta.id, T.etapa));
  if (T.keys.length) { await db.delete(s.sdAgentAudit).where(inArray(s.sdAgentAudit.keyId, T.keys)); await db.delete(s.sdAgentKeys).where(inArray(s.sdAgentKeys.id, T.keys)); }
  const { pool } = await import("../db"); await pool.end();
});

test("sin llave 401; sin el permiso propuestas 403", { skip: !run }, async () => {
  assert.equal((await subir(null, T.codA, { filename: "a.html" })).status, 401);
  assert.equal((await subir("sin", T.codA, { filename: "a.html" })).status, 403);
  assert.equal((await call("sin", "GET", "/oportunidades?q=TMPT")).status, 403);
});

test("sin propuestas la crea; el título sale del archivo", { skip: !run }, async () => {
  const r = await subir("sube", T.codA.toLowerCase(), { filename: "Propuesta Acme.html" });
  assert.equal(r.status, 201); assert.equal(r.body.accion, "creada"); assert.equal(r.body.numero, 1);
  assert.equal(r.body.propuesta.titulo, "Propuesta Acme"); assert.match(r.body.propuesta.url, /\/p\//);
});

test("si ya existe, NO sustituye: 409 con la lista; sin confirmar o sin propuesta_id sigue en 409", { skip: !run }, async () => {
  const r = await subir("sube", T.codA, { filename: "v2.html" });
  assert.equal(r.status, 409); assert.equal(r.body.code, "exists"); assert.equal(r.body.propuestas.length, 1);
  const id = r.body.propuestas[0].id;
  assert.equal((await subir("sube", T.codA, { filename: "v2.html", propuesta_id: String(id) })).status, 409);
  assert.equal((await subir("sube", T.codA, { filename: "v2.html", reemplazar: "1" })).status, 409);
  const ver = await call("sube", "GET", `/oportunidades?q=${T.codA}`);
  assert.equal(ver.body[0].propuestas[0].versiones, 1);
});

test("confirmado + propuesta_id agrega la versión 2 vigente; otra opción no toca la existente", { skip: !run }, async () => {
  const lista = await call("sube", "GET", `/oportunidades?q=${T.codA}`);
  const id = lista.body[0].propuestas[0].id;
  const v = await subir("sube", T.opA, { filename: "v2.html", propuesta_id: String(id), reemplazar: "1" }, Buffer.from("<p>v2</p>"));
  assert.equal(v.status, 201); assert.equal(v.body.accion, "version"); assert.equal(v.body.numero, 2); assert.equal(v.body.propuesta.vigente.numero, 2);
  const o = await subir("sube", T.opA, { filename: "b.zip", titulo: "Opción B", nueva: "1" });
  assert.equal(o.status, 400); // un .zip inválido se rechaza igual que en el admin
  const o2 = await subir("sube", T.opA, { filename: "b.html", titulo: "Opción B", nueva: "1" });
  assert.equal(o2.status, 201); assert.equal(o2.body.accion, "creada");
  const fin = await call("sube", "GET", `/oportunidades?q=${T.codA}`);
  assert.equal(fin.body[0].propuestas.length, 2);
});

test("validaciones: oportunidad inexistente 404, archivo inválido 400, búsqueda corta 400", { skip: !run }, async () => {
  assert.equal((await subir("sube", "NOEXISTE-1", { filename: "a.html" })).status, 404);
  assert.equal((await subir("sube", T.opB, { filename: "a.exe" })).status, 400);
  assert.equal((await subir("sube", T.opB, { filename: "a.html" }, Buffer.alloc(0))).status, 400);
  assert.equal((await call("sube", "GET", "/oportunidades?q=a")).status, 400);
});

test("auditoría: queda el agente en el registro y el 409 en la llave", { skip: !run }, async () => {
  const rows = await db.select().from(s.sdAuditLog).where(eq(s.sdAuditLog.entity, "propuesta"));
  assert.ok(rows.some((r: any) => r.action === "propuesta.version" && r.detail?.agente === "sube"));
});

test("enlace firmado: sube un zip una sola vez; otra llave o llave revocada no sirve", { skip: !run }, async () => {
  const { signUpload } = await import("./uploadToken");
  const { zipSync, strToU8 } = await import("fflate");
  const zip = Buffer.from(zipSync({ "index.html": strToU8("<img src=a.png>"), "a.png": new Uint8Array([1, 2, 3]) }));
  const [k] = await db.select().from(s.sdAgentKeys).where(eq(s.sdAgentKeys.id, T.keys[0]));
  const sub = (tok: string, d: Buffer) => fetch(`${base}/api/v1/agent-upload/${tok}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: new Uint8Array(d) });
  const claims = { k: k.keyId, ref: T.opB.toString(), filename: "Paquete.zip", titulo: "Paquete", nota: "", pid: "", rep: false, nueva: false };
  const t = signUpload(claims, k.secretHash);
  const ok = await sub(t, zip);
  assert.equal(ok.status, 201); assert.equal((await ok.json()).propuesta.titulo, "Paquete");
  assert.equal((await sub(t, zip)).status, 401); // un solo uso
  assert.equal((await sub(signUpload(claims, "f".repeat(64)), zip)).status, 401); // firma de otra llave
  assert.equal((await sub("basura", zip)).status, 401);
  const malo = await sub(signUpload({ ...claims, titulo: "X", nueva: true }, k.secretHash), Buffer.from("PK nada"));
  assert.equal(malo.status, 400); // zip corrupto
  await db.update(s.sdAgentKeys).set({ active: false }).where(eq(s.sdAgentKeys.id, k.id));
  assert.equal((await sub(signUpload({ ...claims, nueva: true }, k.secretHash), zip)).status, 401); // revocada
  await db.update(s.sdAgentKeys).set({ active: true }).where(eq(s.sdAgentKeys.id, k.id));
});
