import { unzipSync } from "fflate";

export const MAX_ZIP_FILES = 200;
export const MAX_ZIP_UNPACKED = 30 * 1024 * 1024;
export const MAX_ZIP_ENTRY = 15 * 1024 * 1024;

const TYPES: Record<string, string> = {
  html: "text/html", htm: "text/html", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8",
  json: "application/json", txt: "text/plain; charset=utf-8", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
  gif: "image/gif", webp: "image/webp", avif: "image/avif", ico: "image/x-icon", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf",
  otf: "font/otf", pdf: "application/pdf", mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg",
};

export function entryContentType(path: string): string {
  const ext = path.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";
  return TYPES[ext] ?? "application/octet-stream";
}

export interface ZipIndex { files: Map<string, string> } // ruta relativa a la raíz del sitio → nombre real dentro del zip

function ignorado(name: string): boolean {
  return name.endsWith("/") || name.startsWith("__MACOSX/") || name.includes("/__MACOSX/") || /(^|\/)(\.DS_Store|Thumbs\.db)$/.test(name);
}

function insegura(name: string): boolean {
  return name.startsWith("/") || name.includes("\\") || name.includes("\0") || /^[A-Za-z]:/.test(name) || name.split("/").some((s) => s === ".." || s === ".");
}

/** Lee solo el directorio central: no descomprime nada. */
export function indexZip(data: Uint8Array): { ok: true; index: ZipIndex } | { ok: false; error: string } {
  const names: string[] = [];
  let total = 0, count = 0, tooBig = false, unsafe = false;
  try {
    unzipSync(data, {
      filter: (f) => {
        if (ignorado(f.name)) return false;
        if (insegura(f.name)) unsafe = true;
        names.push(f.name);
        total += f.originalSize;
        count++;
        if (f.originalSize > MAX_ZIP_ENTRY) tooBig = true;
        return false;
      },
    });
  } catch {
    return { ok: false, error: "El archivo no es un ZIP válido" };
  }
  if (unsafe) return { ok: false, error: "El ZIP contiene rutas no permitidas" };
  if (count > MAX_ZIP_FILES) return { ok: false, error: `El ZIP admite máximo ${MAX_ZIP_FILES} archivos` };
  if (tooBig || total > MAX_ZIP_UNPACKED) return { ok: false, error: "El contenido del ZIP es demasiado grande (máximo 30 MB descomprimido)" };
  // Raíz: el propio zip, o una única carpeta que lo envuelve (lo que genera "Comprimir" de macOS).
  let prefix = "";
  if (!names.includes("index.html")) {
    const tops = new Set(names.map((n) => n.split("/")[0]));
    const only = tops.size === 1 ? Array.from(tops)[0] : "";
    if (only && names.includes(`${only}/index.html`)) prefix = `${only}/`;
    else return { ok: false, error: "El ZIP debe incluir un index.html en la raíz" };
  }
  const files = new Map<string, string>();
  for (const n of names) if (n.startsWith(prefix)) files.set(n.slice(prefix.length), n);
  return { ok: true, index: { files } };
}

export function readEntry(data: Uint8Array, realName: string): Buffer | null {
  try {
    const out = unzipSync(data, { filter: (f) => f.name === realName && f.originalSize <= MAX_ZIP_ENTRY });
    const e = out[realName];
    return e && e.length <= MAX_ZIP_ENTRY ? Buffer.from(e.buffer, e.byteOffset, e.byteLength) : null;
  } catch {
    return null;
  }
}
