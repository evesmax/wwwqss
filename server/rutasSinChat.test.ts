import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";

// SFG SEC-01: /api/conversations* no debe volver a registrarse sin autenticación.
test("routes.ts no registra el chat genérico de Gemini", () => {
  const src = readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
  assert.ok(!/registerChatRoutes\s*\(/.test(src), "registerChatRoutes no debe llamarse");
  assert.ok(!/replit_integrations\/chat/.test(src), "no debe importar el módulo del chat");
});

test("el cliente no usa /api/conversations", () => {
  const hits = execSync("grep -rl '/api/conversations' ../client/src || true", { cwd: new URL(".", import.meta.url).pathname }).toString().trim();
  assert.equal(hits, "");
});
