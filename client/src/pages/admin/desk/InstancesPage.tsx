import { useEffect, useState } from "react";
import { apiRequest } from "@/lib/queryClient";
import { fmt } from "./ticketUi";
import { copyText } from "./clipboard";
import InstancesDashboard from "./InstancesDashboard";
import { groupPeople, sortRows, sum, usageLabel, within30, type Person, type Sort, type Tenant, type TenantUser, type Usage } from "./instancesData";

type Product = { code: string; name: string; configured: boolean };

const inp = "border rounded-lg px-3 py-2 text-sm";
const btn = "px-3 py-1.5 rounded-lg text-sm font-semibold disabled:opacity-50";
const errMsg = (e: any, d: string) => { try { return JSON.parse(String(e.message).replace(/^\d+: /, "")).message ?? d; } catch { return d; } };
const USAGE_STYLE = { "En uso": "bg-green-100 text-green-800", "Poco uso": "bg-amber-100 text-amber-800", "Sin uso": "bg-gray-100 text-gray-600" };

const TABS = ["Resumen", "Empresas", "Usuarios"] as const;
type Tab = (typeof TABS)[number];
const USAGE_ORDER: Usage[] = ["Sin uso", "Poco uso", "En uso"];
const NO_COMPANY_FILTER = { q: "", usage: "" as Usage | "", state: "" };
const NO_PERSON_FILTER = { q: "", tenant: "", login: "", multi: false };

function SortHeader({ label, sort, onSort }: { label: string; sort: Sort; onSort: (s: Sort) => void }) {
  const current = sort.key === label;
  return (
    <th className="px-3 py-2 font-medium" aria-sort={current ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button type="button" className="hover:text-gray-900" onClick={() => onSort({ key: label, dir: current && sort.dir === 1 ? -1 : 1 })}>
        {label}<span aria-hidden="true">{current ? (sort.dir === 1 ? " ▲" : " ▼") : ""}</span>
      </button>
    </th>
  );
}

export default function InstancesPage() {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [code, setCode] = useState("");
  const [data, setData] = useState<{ tenants: Tenant[]; users: TenantUser[] } | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>("Resumen");
  const [companies, setCompanies] = useState(NO_COMPANY_FILTER);
  const [companySort, setCompanySort] = useState<Sort>({ key: "Empresa", dir: 1 });
  const [persons, setPersons] = useState(NO_PERSON_FILTER);
  const [personSort, setPersonSort] = useState<Sort>({ key: "Persona", dir: 1 });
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
    setCompanies(NO_COMPANY_FILTER); setPersons(NO_PERSON_FILTER);
    const get = (list: string) => apiRequest("GET", `/api/desk/consola/${product.code}/${list}`).then((r) => r.json());
    Promise.all([get("tenants"), get("users")])
      .then(([tenants, users]) => live && setData({ tenants, users }))
      .catch((e) => live && setError(errMsg(e, `No se pudo consultar ${product.name}.`)));
    return () => { live = false; };
  }, [product]);

  const tenantName = (id: number) => data?.tenants.find((t) => t.id === id)?.name ?? `#${id}`;
  const has = (text: string, q: string) => text.toLowerCase().includes(q.trim().toLowerCase());
  const companyValue: Record<string, (t: Tenant) => string | number> = {
    "Empresa": (t) => t.name,
    "Usuarios": (t) => t.userCount,
    "Último inicio de sesión": (t) => t.lastLoginAt ?? "",
    "Operaciones 7d / 30d": (t) => sum(t, "last30"),
    "Uso": (t) => USAGE_ORDER.indexOf(usageLabel(t)),
  };
  const tenants = sortRows((data?.tenants ?? []).filter((t) =>
    has(t.name, companies.q) &&
    (!companies.usage || usageLabel(t) === companies.usage) &&
    (!companies.state || t.active === (companies.state === "active"))),
    companyValue[companySort.key], companySort.dir);

  const everyone = groupPeople(data?.users ?? []);
  const personValue: Record<string, (p: Person) => string | number> = {
    "Persona": (p) => p.name,
    "Correo": (p) => p.email,
    "Empresas": (p) => p.accounts.length,
    "Último inicio": (p) => p.lastLoginAt ?? "",
  };
  const people = sortRows(everyone.filter((p) =>
    (!persons.multi || p.accounts.length > 1) &&
    (!persons.tenant || p.accounts.some((a) => String(a.tenantId) === persons.tenant)) &&
    (!persons.login || (persons.login === "never" ? !p.lastLoginAt
      : persons.login === "recent" ? within30(p.lastLoginAt) : !within30(p.lastLoginAt))) &&
    has(`${p.name} ${p.email} ${p.accounts.map((a) => tenantName(a.tenantId)).join(" ")}`, persons.q)),
    personValue[personSort.key], personSort.dir);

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
        <div role="tablist" aria-label="Vistas" className="flex gap-1 border-b">
          {TABS.map((name) => (
            <button key={name} role="tab" aria-selected={tab === name} onClick={() => setTab(name)}
              className={`px-3 py-2 text-sm font-semibold border-b-2 -mb-px ${tab === name ? "border-[#00aeef] text-gray-900" : "border-transparent text-gray-500"}`}>
              {name}{name === "Empresas" ? ` (${data.tenants.length})` : name === "Usuarios" ? ` (${everyone.length})` : ""}
            </button>
          ))}
        </div>

        {tab === "Resumen" && <InstancesDashboard tenants={data.tenants} users={data.users}
          onTenants={(f) => { setCompanies({ ...NO_COMPANY_FILTER, ...f }); setTab("Empresas"); }}
          onPeople={(f) => { setPersons({ ...NO_PERSON_FILTER, ...f }); setTab("Usuarios"); }} />}

        {tab === "Empresas" && <>
        <div className="flex items-center gap-3 flex-wrap text-sm text-gray-600">
          <input className={inp} placeholder="Buscar empresa" value={companies.q} onChange={(e) => setCompanies({ ...companies, q: e.target.value })} />
          <label>Uso{" "}
            <select className={inp} value={companies.usage} onChange={(e) => setCompanies({ ...companies, usage: e.target.value as Usage | "" })}>
              <option value="">Todos</option>{USAGE_ORDER.map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
          </label>
          <label>Estado{" "}
            <select className={inp} value={companies.state} onChange={(e) => setCompanies({ ...companies, state: e.target.value })}>
              <option value="">Todas</option><option value="active">Activas</option><option value="inactive">Desactivadas</option>
            </select>
          </label>
          <span>{tenants.length} de {data.tenants.length}</span>
        </div>
        <div className="bg-white border rounded-xl overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left text-gray-500"><tr>
              {Object.keys(companyValue).map((h) => <SortHeader key={h} label={h} sort={companySort} onSort={setCompanySort} />)}
            </tr></thead>
            <tbody>
              {tenants.map((t) => {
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
              {!tenants.length && <tr><td colSpan={5} className="px-3 py-4 text-center text-gray-500">Sin resultados.</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-gray-500">El último inicio de sesión puede atrasarse: la sesión dura 7 días y los agentes de IA no lo actualizan.</p>

        </>}

        {tab === "Usuarios" && <>
        <div className="flex items-center gap-3 flex-wrap text-sm text-gray-600">
          <input className={inp} placeholder="Buscar por nombre, correo o empresa" value={persons.q} onChange={(e) => setPersons({ ...persons, q: e.target.value })} />
          <label>Empresa{" "}
            <select className={inp} value={persons.tenant} onChange={(e) => setPersons({ ...persons, tenant: e.target.value })}>
              <option value="">Todas</option>
              {sortRows(data.tenants, (t) => t.name, 1).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <label>Inicio de sesión{" "}
            <select className={inp} value={persons.login} onChange={(e) => setPersons({ ...persons, login: e.target.value })}>
              <option value="">Cualquiera</option><option value="recent">En los últimos 30 días</option>
              <option value="old">Hace más de 30 días o nunca</option><option value="never">Nunca</option>
            </select>
          </label>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={persons.multi} onChange={(e) => setPersons({ ...persons, multi: e.target.checked })} /> Solo con varias empresas</label>
          <span>{people.length} de {everyone.length}</span>
        </div>
        <div className="bg-white border rounded-xl overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left text-gray-500"><tr>
              {Object.keys(personValue).map((h) => <SortHeader key={h} label={h} sort={personSort} onSort={setPersonSort} />)}
              <th />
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
