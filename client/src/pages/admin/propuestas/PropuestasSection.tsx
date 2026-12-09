import { useCallback, useEffect, useState, type FormEvent } from "react";
import { MAX_PROPUESTA_BYTES, type PropuestaDto, type VersionDto } from "@shared/propuestas";

// fetch propio (no apiRequest) para mostrar tal cual el `message` del servidor y subir binarios.
async function call(method: string, url: string, body?: File | object) {
  const binary = body instanceof File;
  const res = await fetch(url, {
    method,
    credentials: "include",
    headers: body ? { "Content-Type": binary ? "application/octet-stream" : "application/json" } : {},
    body: body ? (binary ? body : JSON.stringify(body)) : undefined,
  });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.message ?? `Error ${res.status}`);
  return data;
}

const absolute = (url: string) => new URL(url, window.location.origin).href;
const size = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const fecha = (iso: string) => new Date(iso).toLocaleDateString("es-MX", { day: "2-digit", month: "short", year: "numeric" });

const btn = "px-2 py-1 rounded-md text-[11px] font-medium text-gray-600 hover:bg-gray-200 disabled:opacity-40 disabled:hover:bg-transparent";
const primary = "px-3 py-1.5 bg-[#00aeef] text-white rounded-lg text-xs font-medium hover:bg-[#0099d6] disabled:opacity-50";
const input = "w-full px-2 py-1.5 border border-gray-300 rounded-lg text-xs outline-none focus:ring-1 focus:ring-[#00aeef]";

function Links({ url, label, enabled, onCopy }: { url: string; label: string; enabled: boolean; onCopy: (url: string) => void }) {
  return (
    <>
      <button type="button" className={btn} disabled={!enabled} onClick={() => onCopy(url)}>{label}</button>
      {enabled
        ? <a className={`${btn} text-[#0089bd]`} href={url} target="_blank" rel="noopener noreferrer">Ver</a>
        : <button type="button" className={btn} disabled>Ver</button>}
    </>
  );
}

function UploadForm({ nueva, busy, error, onSubmit, onCancel, onError }: {
  nueva: boolean; busy: boolean; error: string; onSubmit: (titulo: string, file: File, nota: string) => void; onCancel: () => void; onError: (m: string) => void;
}) {
  const [titulo, setTitulo] = useState("");
  const [nota, setNota] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (nueva && !titulo.trim()) return onError("El título es obligatorio");
    if (!file) return onError("Elige un archivo HTML, PDF o ZIP");
    if (file.size > MAX_PROPUESTA_BYTES) return onError("El archivo excede 10 MB");
    onSubmit(titulo.trim(), file, nota.trim());
  };
  return (
    <form onSubmit={submit} className="bg-blue-50 rounded-lg p-3 mb-2 space-y-2">
      {nueva && (
        <label className="block text-[11px] text-gray-600">Título
          <input className={input} value={titulo} maxLength={150} placeholder="Opción A – Licencia anual" onChange={(e) => setTitulo(e.target.value)} />
        </label>
      )}
      <label className="block text-[11px] text-gray-600">Archivo
        <input className="block w-full text-xs" type="file" accept=".html,.htm,.pdf,.zip" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </label>
      <label className="block text-[11px] text-gray-600">Nota interna (opcional)
        <input className={input} value={nota} maxLength={500} onChange={(e) => setNota(e.target.value)} />
      </label>
      <p className="text-[11px] text-gray-500">HTML, PDF o ZIP (con index.html y sus imágenes/recursos), máximo 10 MB.{!nueva && " La versión nueva queda vigente al subirla."}</p>
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" className={primary} disabled={busy}>{busy ? "Subiendo…" : "Subir"}</button>
        <button type="button" className={btn} disabled={busy} onClick={onCancel}>Cancelar</button>
      </div>
    </form>
  );
}

export default function PropuestasSection({ oportunidadId, initial, onChange }: { oportunidadId: number; initial?: PropuestaDto[]; onChange?: () => void }) {
  const controlled = initial !== undefined;
  const [propuestas, setPropuestas] = useState<PropuestaDto[] | null>(initial ?? null);
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploadFor, setUploadFor] = useState<number | "nueva" | null>(null);
  const [rename, setRename] = useState<{ id: number; titulo: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setPropuestas(await call("GET", `/api/pipeline/oportunidades/${oportunidadId}/propuestas`));
    } catch (e: any) {
      setError(e.message);
    }
  }, [oportunidadId]);

  useEffect(() => { if (!controlled) load(); }, [controlled, load]);
  useEffect(() => { if (initial) setPropuestas(initial); }, [initial]);

  const mutate = async (method: string, url: string, body?: File | object) => {
    setBusy(true); setError(""); setAviso("");
    try {
      await call(method, url, body);
      if (!controlled) await load();
      onChange?.();
      return true;
    } catch (e: any) {
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const copiar = async (url: string) => {
    setError("");
    try {
      await navigator.clipboard.writeText(absolute(url));
      setAviso("Link copiado");
    } catch {
      setAviso(`Copia el link: ${absolute(url)}`);
    }
  };

  const subir = async (titulo: string, file: File, nota: string) => {
    const url = uploadFor === "nueva"
      ? `/api/pipeline/oportunidades/${oportunidadId}/propuestas?${new URLSearchParams({ titulo, filename: file.name, nota })}`
      : `/api/propuestas/${uploadFor}/versiones?${new URLSearchParams({ filename: file.name, nota })}`;
    if (await mutate("POST", url, file)) setUploadFor(null);
  };

  const abrir = (target: number | "nueva") => { setError(""); setAviso(""); setUploadFor(target); };
  const form = (nueva: boolean) => <UploadForm nueva={nueva} busy={busy} error={error} onSubmit={subir} onError={setError} onCancel={() => { setError(""); setUploadFor(null); }} />;

  const version = (p: PropuestaDto, v: VersionDto) => (
    <li key={v.id} aria-label={`Versión ${v.numero}`} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5">
      <span className="text-xs font-bold text-gray-700">v{v.numero}</span>
      {v.vigente && <span className="text-[10px] px-1.5 py-0.5 rounded bg-green-100 text-green-700">vigente</span>}
      {v.retirada && <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-200 text-gray-600">retirada</span>}
      <span className="text-xs text-gray-700 break-all">{v.filename}</span>
      <span className="text-[10px] text-gray-400">{size(v.size)} · {fecha(v.createdAt)}{v.creadaPor ? ` · ${v.creadaPor}` : ""}</span>
      <span className="ml-auto flex items-center gap-1">
        <Links url={v.url} label="Copiar link" enabled={p.activa && !v.retirada} onCopy={copiar} />
        <button type="button" className={btn} disabled={busy} onClick={() => mutate("PATCH", `/api/propuestas/versiones/${v.id}`, { retirada: !v.retirada })}>{v.retirada ? "Restaurar" : "Retirar"}</button>
      </span>
      {v.nota && <p className="w-full text-[11px] text-gray-500">{v.nota}</p>}
    </li>
  );

  return (
    <section>
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-bold text-gray-900">Propuestas</h3>
        <button type="button" className={primary} onClick={() => abrir("nueva")}>Nueva propuesta</button>
      </div>
      {error && uploadFor === null && <p role="alert" className="text-xs text-red-600 mb-2">{error}</p>}
      {aviso && <p role="status" className="text-xs text-green-700 mb-2 break-all">{aviso}</p>}
      {uploadFor === "nueva" && form(true)}
      {propuestas === null && !error && <p className="text-xs text-gray-400">Cargando…</p>}
      {propuestas?.length === 0 && <p className="text-xs text-gray-400">Sin propuestas</p>}
      <div className="space-y-2">
        {propuestas?.map((p) => (
          <article key={p.id} aria-label={p.titulo} className="bg-gray-50 rounded-lg p-3">
            <div className="flex flex-wrap items-center gap-2">
              {rename?.id === p.id ? (
                <form className="flex gap-1 flex-1" onSubmit={async (e) => { e.preventDefault(); if (await mutate("PATCH", `/api/propuestas/${p.id}`, { titulo: rename.titulo })) setRename(null); }}>
                  <input aria-label="Nuevo título" className={input} maxLength={150} autoFocus value={rename.titulo} onChange={(e) => setRename({ id: p.id, titulo: e.target.value })} />
                  <button type="submit" className={primary} disabled={busy}>Guardar</button>
                  <button type="button" className={btn} onClick={() => setRename(null)}>Cancelar</button>
                </form>
              ) : (
                <span className="text-sm font-semibold text-gray-900">{p.titulo}</span>
              )}
              <span className={`text-[10px] px-1.5 py-0.5 rounded ${p.activa ? "bg-blue-100 text-blue-700" : "bg-red-100 text-red-700"}`}>{p.activa ? "Activa" : "Desactivada"}</span>
              <span className="ml-auto flex flex-wrap items-center gap-1">
                <Links url={p.url} label="Copiar link vigente" enabled={p.activa && p.versiones.some((v) => v.vigente)} onCopy={copiar} />
                <button type="button" className={btn} onClick={() => abrir(p.id)}>Subir versión</button>
                <button type="button" className={btn} onClick={() => setRename({ id: p.id, titulo: p.titulo })}>Renombrar</button>
                <button type="button" className={btn} disabled={busy} onClick={() => mutate("PATCH", `/api/propuestas/${p.id}`, { activa: !p.activa })}>{p.activa ? "Desactivar" : "Activar"}</button>
                <button type="button" className={`${btn} text-red-600`} disabled={busy} onClick={() => { if (window.confirm("¿Eliminar esta propuesta? Sus links dejarán de funcionar.")) mutate("DELETE", `/api/propuestas/${p.id}`); }}>Eliminar</button>
              </span>
            </div>
            {uploadFor === p.id && <div className="mt-2">{form(false)}</div>}
            <ul className="mt-1 divide-y divide-gray-200">{p.versiones.map((v) => version(p, v))}</ul>
          </article>
        ))}
      </div>
    </section>
  );
}
