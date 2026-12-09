import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_PROPUESTA_BYTES } from "@shared/propuestas";
import { zipSync, strToU8 } from "fflate";
import { htmlContentType, isToken, newToken, publicUrl, validatePropuestaFile, versionVigente } from "./rules";

const pdf = Buffer.from("%PDF-1.7\n..."), html = Buffer.from("<h1>Hola</h1>");

test("token: 32 chars base64url y no se repite", () => {
  const a = newToken();
  assert.ok(isToken(a));
  assert.notEqual(a, newToken());
  for (const bad of ["", "abc", a + "x", "../" + a.slice(3)]) assert.equal(isToken(bad), false);
});

test("acepta html, htm y pdf sin importar mayúsculas", () => {
  for (const [n, d, m] of [["a.html", html, "text/html"], ["a.HTM", html, "text/html"], ["a.Pdf", pdf, "application/pdf"]] as const) {
    const v = validatePropuestaFile(n, d);
    assert.ok(v.ok && v.mime === m, n);
  }
});

test("rechaza otros tipos, vacío y PDF falso", () => {
  for (const [n, d] of [["a.rar", html], ["a.zip", html], ["a", html], ["a.pdf", html], ["a.html", Buffer.alloc(0)]] as const) {
    const v = validatePropuestaFile(n, d);
    assert.ok(!v.ok && v.status === 400, n);
  }
});

test("límite de 10 MB", () => {
  assert.ok(validatePropuestaFile("a.html", Buffer.alloc(MAX_PROPUESTA_BYTES, 97)).ok);
  const v = validatePropuestaFile("a.html", Buffer.alloc(MAX_PROPUESTA_BYTES + 1, 97));
  assert.ok(!v.ok && v.status === 413 && v.error === "El archivo excede 10 MB");
});

test("vigente = mayor número no retirado", () => {
  assert.equal(versionVigente([{ numero: 1, retirada: false }, { numero: 3, retirada: true }, { numero: 2, retirada: false }])?.numero, 2);
  assert.equal(versionVigente([{ numero: 1, retirada: true }]), null);
  assert.equal(versionVigente([]), null);
});

test("charset solo si es UTF-8 válido", () => {
  assert.equal(htmlContentType(Buffer.from("año", "utf8")), "text/html; charset=utf-8");
  assert.equal(htmlContentType(Buffer.from("año", "latin1")), "text/html");
});

test("publicUrl usa PUBLIC_BASE_URL", () => {
  process.env.PUBLIC_BASE_URL = "https://qsoftwaresolutions.com/";
  assert.equal(publicUrl("t"), "https://qsoftwaresolutions.com/p/t");
  delete process.env.PUBLIC_BASE_URL;
  assert.equal(publicUrl("t"), "/p/t");
});

const zip = (files: Record<string, string>) => Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]))));

test("zip: acepta index.html en la raíz o dentro de una carpeta, ignorando __MACOSX", () => {
  for (const f of [{ "index.html": "<p>x</p>", "logo.png": "png" }, { "Propuesta/index.html": "<p>x</p>", "Propuesta/a.png": "p", "__MACOSX/Propuesta/._index.html": "x", ".DS_Store": "x" }]) {
    const v = validatePropuestaFile("Propuesta.zip", zip(f));
    assert.ok(v.ok && v.mime === "application/zip", JSON.stringify(Object.keys(f)));
  }
});

test("zip: rechaza sin index, con rutas peligrosas, corrupto o demasiado grande", () => {
  const malos: [string, Buffer][] = [
    ["sin index", zip({ "a.html": "x" })],
    ["dos carpetas", zip({ "a/index.html": "x", "b/x.png": "x" })],
    ["ruta ..", zip({ "index.html": "x", "../evil.txt": "x" })],
    ["absoluta", zip({ "index.html": "x", "/etc/passwd": "x" })],
    ["corrupto", Buffer.from("PK\x03\x04 basura")],
    ["no zip", html],
    ["bomba", zip({ "index.html": "x", "big.bin": "a".repeat(16 * 1024 * 1024) })],
  ];
  for (const [n, d] of malos) {
    const v = validatePropuestaFile("a.zip", d);
    assert.ok(!v.ok && v.status === 400, n);
  }
});
