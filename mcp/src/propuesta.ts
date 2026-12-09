import fs from "node:fs";
import path from "node:path";
import { zipSync } from "fflate";

export const MAX_BYTES = 10 * 1024 * 1024;
const IGNORADOS = /(^|\/)(\.DS_Store|Thumbs\.db|\.git|node_modules|__MACOSX)(\/|$)/;

function walk(dir: string, base = ""): string[] {
  return fs.readdirSync(path.join(dir, base), { withFileTypes: true }).flatMap((e) => {
    const rel = base ? `${base}/${e.name}` : e.name;
    if (IGNORADOS.test(rel)) return [];
    return e.isDirectory() ? walk(dir, rel) : e.isFile() ? [rel] : [];
  });
}

/** Lo que se sube: un archivo (.html/.htm/.pdf/.zip), una carpeta con index.html (se comprime) o HTML pegado. */
export function prepararArchivo(a: { archivo?: string; html?: string; nombre?: string }): { filename: string; data: Buffer } {
  if (a.html !== undefined) {
    if (!a.html.trim()) throw new Error("El HTML está vacío");
    return { filename: `${(a.nombre ?? "propuesta").replace(/\.html?$/i, "").replace(/[\\/]/g, "-")}.html`, data: Buffer.from(a.html, "utf8") };
  }
  if (!a.archivo) throw new Error("Indica `archivo` (ruta local a un .html, .pdf, .zip o carpeta) o `html` (contenido).");
  const p = path.resolve(a.archivo.replace(/^~(?=\/|$)/, process.env.HOME ?? "~"));
  if (!fs.existsSync(p)) throw new Error(`No existe: ${p}`);
  if (fs.statSync(p).isDirectory()) {
    const files = walk(p);
    if (!files.includes("index.html")) throw new Error("La carpeta debe tener un index.html en su raíz.");
    const zipped = Buffer.from(zipSync(Object.fromEntries(files.map((f) => [f, new Uint8Array(fs.readFileSync(path.join(p, f)))]))));
    return check({ filename: `${path.basename(p)}.zip`, data: zipped });
  }
  if (!/\.(html?|pdf|zip)$/i.test(p)) throw new Error("Solo se suben archivos .html, .pdf o .zip (o una carpeta).");
  return check({ filename: path.basename(p), data: fs.readFileSync(p) });
}

function check(f: { filename: string; data: Buffer }) {
  if (f.data.length > MAX_BYTES) throw new Error(`El archivo pesa ${(f.data.length / 1048576).toFixed(1)} MB y el máximo es 10 MB.`);
  return f;
}
