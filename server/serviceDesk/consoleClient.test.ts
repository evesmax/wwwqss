import { test } from "node:test";
import assert from "node:assert/strict";
import { ConsoleError, consoleProducts, consoleRequest } from "./consoleClient";

const KEY = "k".repeat(40);
const env = { CONSOLE_QNEXUSCONTROL_URL: "https://nexus.test/", CONSOLE_QNEXUSCONTROL_KEY: KEY };
const reply = (status: number, body: unknown) => (async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })) as typeof fetch;
const fails = (status: number) => (e: unknown) => e instanceof ConsoleError && e.status === status && !e.message.includes(KEY);

test("consoleProducts marca si el producto está configurado", () => {
  assert.equal(consoleProducts(env)[0].configured, true);
  assert.equal(consoleProducts({})[0].configured, false);
  assert.equal(consoleProducts({ CONSOLE_QNEXUSCONTROL_URL: "https://x" })[0].configured, false);
});

test("manda la llave y el actor a la ruta de consola", async () => {
  let seen: { url: string; init: any } | undefined;
  const fetchImpl = (async (url: any, init: any) => { seen = { url: String(url), init }; return new Response("[1]"); }) as typeof fetch;
  assert.deepEqual(await consoleRequest(env, "QNEXUSCONTROL", "/tenants", { actor: "eve@qss.mx", fetchImpl }), [1]);
  assert.equal(seen!.url, "https://nexus.test/api/platform-console/tenants");
  assert.equal(seen!.init.headers.Authorization, `Bearer ${KEY}`);
  assert.equal(seen!.init.headers["X-Console-Actor"], "eve@qss.mx");
  assert.equal(seen!.init.redirect, "error");
});

test("errores: sin configuración, producto desconocido, caído o con respuesta rara", async () => {
  const actor = "a";
  await assert.rejects(consoleRequest({}, "QNEXUSCONTROL", "/tenants", { actor }), fails(503));
  await assert.rejects(consoleRequest(env, "OTRO", "/tenants", { actor }), fails(404));
  await assert.rejects(consoleRequest(env, "QNEXUSCONTROL", "/tenants", { actor, fetchImpl: reply(401, { message: "No autorizado" }) }), fails(502));
  await assert.rejects(consoleRequest(env, "QNEXUSCONTROL", "/tenants", { actor, fetchImpl: reply(200, "<html>") }), fails(502));
  await assert.rejects(consoleRequest(env, "QNEXUSCONTROL", "/tenants", { actor, fetchImpl: (async () => { throw new Error("ECONNREFUSED " + KEY); }) as typeof fetch }), fails(502));
  await assert.rejects(consoleRequest(env, "QNEXUSCONTROL", "/users/reset-link", { actor, fetchImpl: reply(403, { message: "No se generan enlaces" }) }),
    (e: unknown) => e instanceof ConsoleError && e.status === 400 && e.message === "No se generan enlaces");
  await assert.rejects(consoleRequest(env, "QNEXUSCONTROL", "/users/reset-link", { actor, fetchImpl: reply(503, { message: "Falta configurar" }) }),
    (e: unknown) => e instanceof ConsoleError && e.status === 503 && e.message === "Falta configurar");
});
