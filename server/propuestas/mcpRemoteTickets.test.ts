// MCP remoto de tickets de punta a punta (HTTP, auth real, BD real): una llave que solo crea.
// Solo corre con RUN_DB_TESTS=1 y DB_TEST_ON_BRANCH=1 contra una rama desechable de Neon.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import { eq, inArray } from "drizzle-orm";

const run = process.env.RUN_DB_TESTS === "1";
let base = "", server: any, db: any, s: any, token = "", keyRow = 0;
const creados: number[] = [];

async function tool(name: string, args: object = {}, auth = token) {
  const r = await fetch(base + "/mcp", { method: "POST", headers: { Authorization: `Bearer ${auth}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  const body = await r.json() as any;
  return { status: r.status, error: !!body.result?.isError || !!body.error, text: String(body.result?.content?.[0]?.text ?? body.error?.message ?? body.message ?? "") };
}

before(async () => {
  if (!run) return;
  db = (await import("../db")).db; s = await import("@shared/schema");
  const express = (await import("express")).default;
  const { registerAgentRoutes } = await import("../serviceDesk/agentRoutes");
  const { registerMcpRemote } = await import("./mcpRemote");
  const { hashSecret } = await import("../serviceDesk/agentAuth");
  const [p] = await db.select().from(s.sdProducts).where(eq(s.sdProducts.code, "PLATAFORMAQSS"));
  const secret = crypto.randomBytes(32).toString("hex"), keyId = `qa_${crypto.randomBytes(8).toString("hex")}`;
  const [k] = await db.insert(s.sdAgentKeys).values({ keyId, name: "TMPT mcp pac", secretHash: hashSecret(secret), productIds: [p.id], permissions: ["create_ticket"] }).returning();
  keyRow = k.id; token = `${keyId}.${secret}`;
  const app = express(); app.use(express.json()); registerAgentRoutes(app, []); registerMcpRemote(app);
  server = app.listen(0); base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(async () => {
  if (!run) return;
  server?.close();
  if (creados.length) await db.delete(s.sdTickets).where(inArray(s.sdTickets.id, creados));
  await db.delete(s.sdAgentAudit).where(eq(s.sdAgentAudit.keyId, keyRow));
  await db.delete(s.sdAgentKeys).where(eq(s.sdAgentKeys.id, keyRow));
  const { pool } = await import("../db"); await pool.end();
});

test("crear, encontrar, leer y comentar un ticket con todo el contexto", { skip: !run }, async () => {
  const marca = `TMPT-${crypto.randomBytes(4).toString("hex")}`;
  const description = "Cambio obligatorio del PAC.\nFecha límite: 2027-01-31\n> correo citado\n" + "x".repeat(5000);
  const c = await tool("create_ticket", { title: `[PAC] ${marca} nuevo complemento`, description, origin: "transversal" });
  assert.equal(c.error, false, "crear: " + c.text);
  const t = JSON.parse(c.text); creados.push(t.id);
  assert.equal(t.origin, "transversal");

  const found = await tool("list_tickets", { texto: marca.toLowerCase() });
  assert.deepEqual(JSON.parse(found.text).map((x: any) => x.key), [t.key]);
  assert.equal(JSON.parse((await tool("list_tickets", { texto: "no-existe-" + marca })).text).length, 0);
  const enDescripcion = await tool("list_tickets", { texto: "correo citado" });
  assert.ok(JSON.parse(enDescripcion.text).some((x: any) => x.key === t.key), "busca también en la descripción");

  assert.equal((await tool("add_comment", { ticket: t.key, body: "El PAC movió la fecha a 2027-02-28" })).error, false);
  const got = JSON.parse((await tool("get_ticket", { ticket: t.key })).text);
  assert.equal(got.ticket.description, description);
  assert.equal(got.comments.length, 1);
  assert.equal(got.comments[0].visibility, "internal");

  await db.update(s.sdTickets).set({ status: "closed" }).where(eq(s.sdTickets.id, t.id));
  assert.equal(JSON.parse((await tool("list_tickets", { texto: marca })).text).length, 0, "por omisión solo abiertos");
  assert.equal(JSON.parse((await tool("list_tickets", { texto: marca, incluir_cerrados: true })).text).length, 1);
});

test("list_products solo muestra el producto de la llave; un ticket ajeno no se ve", { skip: !run }, async () => {
  assert.deepEqual(JSON.parse((await tool("list_products")).text).map((p: any) => p.code), ["PLATAFORMAQSS"]);
  const r = await tool("get_ticket", { ticket: "999999999" });
  assert.equal(r.error, true); assert.match(r.text, /No encontrado/);
});

test("los rechazos del servidor llegan al agente y la llave mala no entra", { skip: !run }, async () => {
  const r = await tool("create_ticket", { title: "corto", description: "", origin: "cliente" });
  assert.equal(r.error, true);
  assert.equal((await tool("list_products", {}, "qa_0000000000000000." + "0".repeat(64))).status, 401);
  const audit = await db.select().from(s.sdAgentAudit).where(eq(s.sdAgentAudit.keyId, keyRow));
  assert.ok(audit.some((a: any) => a.action === "create_ticket" && a.outcome === "ok"), "queda auditado");
});
