import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { unzipSync } from "fflate";
import { prepararArchivo } from "./propuesta.js";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "prop-"));

test("html pegado se vuelve .html y no acepta vacío", () => {
  const f = prepararArchivo({ html: "<h1>x</h1>", nombre: "Opción A.html" });
  assert.equal(f.filename, "Opción A.html");
  assert.equal(f.data.toString(), "<h1>x</h1>");
  assert.throws(() => prepararArchivo({ html: "  " }));
});

test("carpeta: se comprime con index.html y sin basura", () => {
  const d = tmp(); fs.mkdirSync(path.join(d, "img"));
  fs.writeFileSync(path.join(d, "index.html"), "<img src=img/a.png>"); fs.writeFileSync(path.join(d, "img/a.png"), "png"); fs.writeFileSync(path.join(d, ".DS_Store"), "x");
  const f = prepararArchivo({ archivo: d });
  assert.ok(f.filename.endsWith(".zip"));
  assert.deepEqual(Object.keys(unzipSync(f.data)).sort(), ["img/a.png", "index.html"]);
});

test("carpeta sin index.html, tipo no permitido, inexistente y >10 MB fallan", () => {
  const d = tmp(); fs.writeFileSync(path.join(d, "a.html"), "x");
  assert.throws(() => prepararArchivo({ archivo: d }), /index\.html/);
  fs.writeFileSync(path.join(d, "a.txt"), "x");
  assert.throws(() => prepararArchivo({ archivo: path.join(d, "a.txt") }), /Solo se suben/);
  assert.throws(() => prepararArchivo({ archivo: path.join(d, "no.html") }), /No existe/);
  fs.writeFileSync(path.join(d, "big.pdf"), Buffer.alloc(10 * 1024 * 1024 + 1));
  assert.throws(() => prepararArchivo({ archivo: path.join(d, "big.pdf") }), /10 MB/);
  assert.deepEqual(prepararArchivo({ archivo: path.join(d, "a.html") }).filename, "a.html");
});
