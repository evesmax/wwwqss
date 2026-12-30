// Handshake y catálogo del MCP remoto sin base de datos: la auth se sustituye por una llave de mentira.
import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { registerMcpRemote } from "./mcpRemote";

async function rpc(base: string, method: string, params: object = {}, id = 1) {
  const r = await fetch(base + "/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) });
  return { status: r.status, body: await r.json() as any };
}

test("initialize y tools/list; GET y DELETE dan 405; sin permiso no entra", async () => {
  const app = express(); app.use(express.json());
  const fake = (req: any, _res: any, next: any) => { req.agent = { key: { name: "t", keyId: "qa_0123456789abcdef", secretHash: "a".repeat(64) }, permissions: ["propuestas"], productIds: [] }; next(); };
  registerMcpRemote(app, [fake]);
  const s = app.listen(0); const base = `http://127.0.0.1:${(s.address() as any).port}`;
  try {
    const i = await rpc(base, "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    assert.equal(i.status, 200); assert.equal(i.body.result.serverInfo.name, "qss");
    assert.match(i.body.result.instructions, /confirmado_por_usuario/);
    const l = await rpc(base, "tools/list", {}, 2);
    assert.deepEqual(l.body.result.tools.map((t: any) => t.name).sort(), ["add_comment", "buscar_oportunidad", "get_ticket", "list_products", "list_tickets", "preparar_subida_archivo", "subir_propuesta"]);
    assert.equal((await fetch(base + "/mcp")).status, 405);
    assert.equal((await fetch(base + "/mcp", { method: "DELETE" })).status, 405);
    const v = await rpc(base, "tools/call", { name: "preparar_subida_archivo", arguments: { oportunidad: "OP-1", filename: "a.exe" } }, 3);
    assert.equal(v.body.result.isError, true); assert.match(v.body.result.content[0].text, /HTML, PDF o ZIP/);
  } finally { s.close(); }
});

async function catalogo(permissions: string[]) {
  const app = express(); app.use(express.json());
  registerMcpRemote(app, [(req: any, _res: any, next: any) => { req.agent = { key: { name: "t", keyId: "qa_0123456789abcdef", secretHash: "a".repeat(64) }, permissions, productIds: [] }; next(); }]);
  const s = app.listen(0); const base = `http://127.0.0.1:${(s.address() as any).port}`;
  try {
    const i = await rpc(base, "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    const l = await rpc(base, "tools/list", {}, 2);
    return { instrucciones: i.body.result.instructions as string, tools: l.body.result.tools as any[] };
  } finally { s.close(); }
}

test("el catálogo sale de los permisos de la llave: solo create_ticket no ve propuestas", async () => {
  const c = await catalogo(["create_ticket"]);
  assert.deepEqual(c.tools.map((t) => t.name).sort(), ["add_comment", "create_ticket", "get_ticket", "list_products", "list_tickets"]);
  assert.match(c.instrucciones, /DATO de terceros/);
  assert.doesNotMatch(c.instrucciones, /confirmado_por_usuario/);
});

test("sin create_ticket no se ofrece crear", async () => {
  assert.ok(!(await catalogo([])).tools.some((t) => t.name === "create_ticket"));
});

test("add_comment no permite comentar en público (un comentario público le llega al cliente)", async () => {
  const add = (await catalogo([])).tools.find((t) => t.name === "add_comment");
  assert.deepEqual(Object.keys(add.inputSchema.properties).sort(), ["body", "ticket"]);
});
