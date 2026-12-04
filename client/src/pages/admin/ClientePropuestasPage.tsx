import { useCallback, useEffect, useState } from "react";
import { Link } from "wouter";
import { ArrowLeft } from "lucide-react";
import type { ClientePropuestasDto } from "@shared/propuestas";
import PropuestasSection from "./propuestas/PropuestasSection";

export default function ClientePropuestasPage({ id }: { id: string }) {
  const [data, setData] = useState<ClientePropuestasDto | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/catalog/clientes/${encodeURIComponent(id)}/propuestas`, { credentials: "include" });
      if (res.status === 404) return setError("Cliente no encontrado");
      if (!res.ok) throw new Error();
      setData(await res.json());
      setError("");
    } catch {
      setError("Error al cargar las propuestas del cliente");
    }
  }, [id]);

  useEffect(() => { setData(null); load(); }, [load]);

  const c = data?.cliente;
  return (
    <div className="max-w-4xl">
      <Link href="/catalogs/clientes" className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-[#00aeef] mb-4">
        <ArrowLeft className="w-4 h-4" /> Clientes
      </Link>
      {error && <p role="alert" className="text-sm text-red-600 mb-4">{error}</p>}
      {!data && !error && <p className="text-sm text-gray-400">Cargando…</p>}
      {c && (
        <div className="bg-white rounded-xl border border-gray-200 p-4 mb-6">
          <h1 className="text-xl font-bold text-gray-900">{c.nombreNegocio}</h1>
          <p className="text-sm text-gray-500">{[c.codigo, c.nombreContacto, c.telefonoContacto].filter(Boolean).join(" · ")}</p>
        </div>
      )}
      {data?.oportunidades.length === 0 && (
        <div className="bg-white rounded-xl border border-gray-200 p-6 text-sm text-gray-600">
          <p className="mb-2">Este cliente no tiene oportunidades. Créala en el Pipeline de Ventas para subir propuestas.</p>
          <Link href="/pipeline" className="text-[#0089bd] font-medium">Ir al Pipeline</Link>
        </div>
      )}
      <div className="space-y-4">
        {data?.oportunidades.map((o) => (
          <section key={o.id} aria-label={`${o.codigo} ${o.nombre}`} className="bg-white rounded-xl border border-gray-200 p-4">
            <div className="flex items-center gap-2 mb-3">
              <span className="bg-blue-100 text-blue-700 text-xs font-bold px-2.5 py-1 rounded-md">{o.codigo}</span>
              <h2 className="text-sm font-bold text-gray-900">{o.nombre}</h2>
              <span className="text-xs text-gray-500 capitalize">{o.estado}</span>
            </div>
            <PropuestasSection oportunidadId={o.id} initial={o.propuestas} onChange={load} />
          </section>
        ))}
      </div>
    </div>
  );
}
