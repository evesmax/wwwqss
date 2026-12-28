import { useEffect, useState } from "react";
import { apiRequest } from "@/lib/queryClient";
import { fmt } from "./ticketUi";
import { copyText } from "./clipboard";

export type Activity = { key: string; label: string; last7: number; last30: number; lastAt: string | null };
export type Tenant = { id: number; name: string; slug: string; active: boolean; userCount: number; lastLoginAt: string | null; activity: Activity[] };
export type TenantUser = { id: number; tenantId: number; email: string; name: string; role: string; lastLoginAt: string | null };
export type Person = { email: string; name: string; lastLoginAt: string | null; accounts: TenantUser[] };
type Product = { code: string; name: string; configured: boolean };

const inp = "border rounded-lg px-3 py-2 text-sm";
const btn = "px-3 py-1.5 rounded-lg text-sm font-semibold disabled:opacity-50";
const errMsg = (e: any, d: string) => { try { return JSON.parse(String(e.message).replace(/^\d+: /, "")).message ?? d; } catch { return d; } };
const DAY = 86_400_000;
const sum = (t: Tenant, k: "last7" | "last30") => t.activity.reduce((n, a) => n + a[k], 0);

export function usageLabel(t: Tenant, now = new Date()): "En uso" | "Poco uso" | "Sin uso" {
  if (sum(t, "last7") > 0) return "En uso";
  if (sum(t, "last30") > 0 || (t.lastLoginAt && now.getTime() - Date.parse(t.lastLoginAt) <= 30 * DAY)) return "Poco uso";
  return "Sin uso";
}

/** Una persona = un correo dentro del producto, sin distinguir mayúsculas. */
export function groupPeople(users: TenantUser[]): Person[] {
  const map = new Map<string, Person>();
  for (const u of users) {
    const email = u.email.trim().toLowerCase();
    const p = map.get(email) ?? { email, name: u.name, lastLoginAt: null, accounts: [] };
    p.accounts.push(u);
    if (u.lastLoginAt && (!p.lastLoginAt || u.lastLoginAt > p.lastLoginAt)) p.lastLoginAt = u.lastLoginAt;
    map.set(email, p);
  }
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, "es"));
}

const USAGE_STYLE = { "En uso": "bg-green-100 text-green-800", "Poco uso": "bg-amber-100 text-amber-800", "Sin uso": "bg-gray-100 text-gray-600" };

export default function InstancesPage() {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [code, setCode] = useState("");
  const [data, setData] = useState<{ tenants: Tenant[]; users: TenantUser[] } | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [q, setQ] = useState("");
  const [multi, setMulti] = useState(false);
  const [resetting, setResetting] = useState<Person | null>(null);

  useEffect(() => {
    apiRequest("GET", "/api/desk/consola/products").then((r) => r.json())
      .then((list: Product[]) => { setProducts(list); setCode(list[0]?.code ?? ""); })
      .catch((e) => setError(errMsg(e, "No se pudo cargar (requiere rol Owner).")));
  }, []);

  const product = products?.find((p) => p.code === code);

  useEffect(() => {
    if (!product?.configured) return;
    let live = true;
    setData(null); setError(""); setOpen(null);
    const get = (list: string) => apiRequest("GET", `/api/desk/consola/${product.code}/${list}`).then((r) => r.json());
    Promise.all([get("tenants"), get("users")])
      .then(([tenants, users]) => live && setData({ tenants, users }))
      .catch((e) => live && setError(errMsg(e, `No se pudo consultar ${product.name}.`)));
    return () => { live = false; };
  }, [product]);

  const tenantName = (id: number) => data?.tenants.find((t) => t.id === id)?.name ?? `#${id}`;
  const needle = q.trim().toLowerCase();
  const people = groupPeople(data?.users ?? []).filter((p) =>
    (!multi || p.accounts.length > 1) &&
    (!needle || `${p.name} ${p.email} ${p.accounts.map((a) => tenantName(a.tenantId)).join(" ")}`.toLowerCase().includes(needle)));

  return (
    <div className="p-6 space-y-4 max-w-6xl">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h1 className="text-2xl font-bold text-gray-900">Instancias</h1>
        {products && (
          <label className="text-sm text-gray-600">Producto{" "}
            <select className={inp} value={code} onChange={(e) => setCode(e.target.value)}>
              {products.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
            </select>
          </label>
        )}
      </div>

      {error && <div role="alert" className="bg-red-50 border border-red-200 text-red-800 text-sm p-3 rounded-lg">{error}</div>}
      {product && !product.configured && <p className="text-sm text-gray-600">{product.name} no está configurado en este servidor (faltan su URL y su llave).</p>}
      {product?.configured && !data && !error && <p className="text-sm text-gray-500">Cargando…</p>}

      {data && <>
        <h2 className="text-lg font-semibold text-gray-900">Empresas ({data.tenants.length})</h2>
        <div className="bg-white border rounded-xl overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left text-gray-500"><tr>
              {["Empresa", "Usuarios", "Último inicio de sesión", "Operaciones 7d / 30d", "Uso"].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}
            </tr></thead>
            <tbody>
              {data.tenants.map((t) => {
                const label = usageLabel(t);
                return [
                  <tr key={t.id} className={`border-t ${t.active ? "" : "opacity-60"}`}>
                    <td className="px-3 py-2">
                      <button className="font-medium text-[#007fb0] underline-offset-2 hover:underline" aria-expanded={open === t.id} onClick={() => setOpen(open === t.id ? null : t.id)}>{t.name}</button>
                      {!t.active && <span className="ml-2 text-xs text-gray-500">desactivada</span>}
                    </td>
                    <td className="px-3">{t.userCount}</td>
                    <td className="px-3">{t.lastLoginAt ? fmt(t.lastLoginAt) : "Nunca"}</td>
                    <td className="px-3">{sum(t, "last7")} / {sum(t, "last30")}</td>
                    <td className="px-3"><span className={`text-xs px-2 py-0.5 rounded ${USAGE_STYLE[label]}`}>{label}</span></td>
                  </tr>,
                  open === t.id && (
                    <tr key={`${t.id}-detail`} className="bg-gray-50">
                      <td colSpan={5} className="px-3 py-3">
                        <div className="grid gap-4 md:grid-cols-2 text-xs">
                          <table><thead className="text-left text-gray-500"><tr><th>Operación</th><th>7 días</th><th>30 días</th><th>Última</th></tr></thead>
                            <tbody>{t.activity.map((a) => <tr key={a.key} className="border-t"><td className="py-1">{a.label}</td><td>{a.last7}</td><td>{a.last30}</td><td>{a.lastAt ? fmt(a.lastAt) : "—"}</td></tr>)}</tbody>
                          </table>
                          <ul className="space-y-1">
                            {data.users.filter((u) => u.tenantId === t.id).map((u) => (
                              <li key={u.id} className="border-t pt-1">{u.name || u.email} · {u.email} · {u.role} · {u.lastLoginAt ? fmt(u.lastLoginAt) : "sin inicio de sesión"}</li>
                            ))}
                          </ul>
                        </div>
                      </td>
                    </tr>
                  ),
                ];
              })}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-gray-500">El último inicio de sesión puede atrasarse: la sesión dura 7 días y los agentes de IA no lo actualizan.</p>

        <div className="flex items-center gap-3 flex-wrap">
          <h2 className="text-lg font-semibold text-gray-900">Usuarios ({people.length})</h2>
          <input className={inp} placeholder="Buscar por nombre, correo o empresa" value={q} onChange={(e) => setQ(e.target.value)} />
          <label className="text-sm text-gray-600 flex items-center gap-1.5"><input type="checkbox" checked={multi} onChange={(e) => setMulti(e.target.checked)} /> Solo con varias empresas</label>
        </div>
        <div className="bg-white border rounded-xl overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left text-gray-500"><tr>
              {["Persona", "Correo", "Empresas", "Último inicio", ""].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}
            </tr></thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.email} className="border-t">
                  <td className="px-3 py-2 font-medium text-gray-900">{p.name}</td>
                  <td className="px-3">{p.email}</td>
                  <td className="px-3 text-xs">{p.accounts.map((a) => tenantName(a.tenantId)).join(", ")}</td>
                  <td className="px-3">{p.lastLoginAt ? fmt(p.lastLoginAt) : "Nunca"}</td>
                  <td className="px-3 text-right"><button className={`${btn} border`} onClick={() => setResetting(p)}>Restablecer</button></td>
                </tr>
              ))}
              {!people.length && <tr><td colSpan={5} className="px-3 py-4 text-center text-gray-500">Sin resultados.</td></tr>}
            </tbody>
          </table>
        </div>
      </>}

      {resetting && <ResetDialog code={code} person={resetting} tenantName={tenantName} onClose={() => setResetting(null)} />}
    </div>
  );
}

function ResetDialog({ code, person, tenantName, onClose }: { code: string; person: Person; tenantName: (id: number) => string; onClose: () => void }) {
  const [ids, setIds] = useState(() => person.accounts.map((a) => a.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ delivery: string; email: string; expiresAt: string; url?: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const send = async (delivery: "email" | "link") => {
    setBusy(true); setError("");
    try {
      const r = await (await apiRequest("POST", `/api/desk/consola/${code}/reset`, { userIds: ids, delivery })).json();
      setDone(r);
    } catch (e) { setError(errMsg(e, "No se pudo generar el enlace.")); }
    finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div role="dialog" aria-modal="true" aria-label="Restablecer contraseña" className="bg-white rounded-xl p-5 w-full max-w-md space-y-3">
        <h3 className="font-semibold text-gray-900">Restablecer contraseña de {person.name || person.email}</h3>
        {!done ? <>
          <p className="text-sm text-gray-600">{person.email}. La contraseña nueva aplica en las empresas marcadas. El enlace vale 24 horas, sirve una vez y anula los anteriores.</p>
          <div className="space-y-1">
            {person.accounts.map((a) => (
              <label key={a.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={ids.includes(a.id)} onChange={(e) => setIds(e.target.checked ? [...ids, a.id] : ids.filter((x) => x !== a.id))} />
                {tenantName(a.tenantId)}
              </label>
            ))}
          </div>
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <div className="flex gap-2 justify-end flex-wrap">
            <button className={`${btn} border`} onClick={onClose}>Cancelar</button>
            <button className={`${btn} border`} disabled={busy || !ids.length} onClick={() => send("link")}>Copiar enlace</button>
            <button className={`${btn} bg-[#00aeef] text-white`} disabled={busy || !ids.length} onClick={() => send("email")}>Enviar por correo</button>
          </div>
        </> : <>
          {done.delivery === "email"
            ? <p className="text-sm">Enlace enviado a {done.email}.</p>
            : <>
              <p className="text-sm">Mándalo solo a {done.email}: quien lo tenga puede cambiar la contraseña.</p>
              <input className={`${inp} w-full font-mono text-xs`} readOnly value={done.url ?? ""} aria-label="Enlace" onFocus={(e) => e.target.select()} />
              <button className={`${btn} border`} onClick={async () => setCopied(await copyText(done.url ?? ""))}>{copied ? "Copiado" : "Copiar"}</button>
            </>}
          <p className="text-xs text-gray-500">Vence {fmt(done.expiresAt)}.</p>
          <div className="flex justify-end"><button className={`${btn} bg-[#00aeef] text-white`} onClick={onClose}>Cerrar</button></div>
        </>}
      </div>
    </div>
  );
}
