import { test } from "node:test";
import assert from "node:assert/strict";
import { consumirUpload, peekUpload, signUpload, UPLOAD_TTL_MS, verifyUpload } from "./uploadToken";

const claims = { k: "qa_0123456789abcdef", ref: "OP-1", filename: "a.zip", titulo: "", nota: "", pid: "", rep: false, nueva: false };
const H1 = "a".repeat(64), H2 = "b".repeat(64);

test("firma válida con el hash de la llave; otra llave, manipulación o vencimiento fallan", () => {
  const t = signUpload(claims, H1, 1_000);
  assert.equal(peekUpload(t)?.k, claims.k);
  assert.equal(verifyUpload(t, H1, 2_000)?.ref, "OP-1");
  assert.equal(verifyUpload(t, H2, 2_000), null); // llave rotada
  assert.equal(verifyUpload(t, H1, 1_000 + UPLOAD_TTL_MS + 1), null);
  const [p, s] = t.split(".");
  const evil = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, "base64url").toString()), ref: "OP-2" })).toString("base64url");
  assert.equal(verifyUpload(`${evil}.${s}`, H1, 2_000), null);
  for (const bad of ["", "x", "a.b", "..", `${p}.`]) assert.equal(verifyUpload(bad, H1), null);
});

test("un enlace se consume una sola vez", () => {
  assert.equal(consumirUpload("j1", Date.now() + 1000), true);
  assert.equal(consumirUpload("j1", Date.now() + 1000), false);
});
