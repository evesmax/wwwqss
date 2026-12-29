import { summarize, sum, type Tenant, type TenantUser, type Usage } from "./instancesData";

const card = "bg-white border rounded-xl p-4";

export default function InstancesDashboard({ tenants, users, onTenants, onPeople }: {
  tenants: Tenant[];
  users: TenantUser[];
  onTenants: (filter: { usage?: Usage; state?: "active" }) => void;
  onPeople: (filter: { multi?: boolean }) => void;
}) {
  const s = summarize(tenants, users);
  const max = Math.max(1, ...s.byOperation.map((o) => o.last30));
  const stat = (label: string, value: number, note: string, onClick: () => void, tone = "text-gray-900") => (
    <button type="button" onClick={onClick} className={`${card} text-left hover:border-[#00aeef]`}>
      <span className="block text-xs text-gray-500">{label}</span>
      <span className={`block text-2xl font-bold ${tone}`}>{value}</span>
      <span className="block text-xs text-gray-500">{note}</span>
    </button>
  );

  return (
    <div className="space-y-4">
      <div className="grid gap-3 grid-cols-2 md:grid-cols-3">
        {stat("Empresas activas", s.active, `Desactivadas: ${s.inactive}`, () => onTenants({ state: "active" }))}
        {stat("Personas", s.people, `Con acceso en 30 días: ${s.recentPeople}`, () => onPeople({}))}
        {stat("Con varias empresas", s.multiCompany, "mismo correo en más de una", () => onPeople({ multi: true }))}
        {stat("En uso", s.usage["En uso"], "operaron en 7 días", () => onTenants({ usage: "En uso", state: "active" }), "text-green-700")}
        {stat("Poco uso", s.usage["Poco uso"], "algo en 30 días", () => onTenants({ usage: "Poco uso", state: "active" }), "text-amber-700")}
        {stat("Sin uso", s.usage["Sin uso"], "nada en 30 días", () => onTenants({ usage: "Sin uso", state: "active" }), "text-gray-600")}
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <section className={card}>
          <h2 className="font-semibold text-gray-900">Operaciones en 30 días: {s.ops30}</h2>
          <p className="text-xs text-gray-500 mb-2">{s.ops7} en los últimos 7 días</p>
          <ul className="space-y-2">
            {s.byOperation.map((o) => (
              <li key={o.label} className="text-xs">
                <div className="flex justify-between gap-2"><span>{o.label}</span><span className="font-medium">{o.last30}</span></div>
                <div className="h-1.5 bg-gray-100 rounded"><div className="h-1.5 bg-[#00aeef] rounded" style={{ width: `${(o.last30 / max) * 100}%` }} /></div>
              </li>
            ))}
          </ul>
        </section>

        <div className="space-y-3">
          <section className={card}>
            <h2 className="font-semibold text-gray-900 mb-2">Las que más operan (30 días)</h2>
            {s.top.length ? (
              <ol className="text-sm space-y-1">
                {s.top.map((t) => <li key={t.id} className="flex justify-between gap-2"><span>{t.name}</span><span className="text-gray-500">{sum(t, "last30")}</span></li>)}
              </ol>
            ) : <p className="text-sm text-gray-500">Ninguna empresa registró operaciones.</p>}
          </section>
          <section className={card}>
            <h2 className="font-semibold text-gray-900 mb-2">Para dar seguimiento (sin uso)</h2>
            {s.idle.length
              ? <p className="text-sm text-gray-700">{s.idle.map((t) => t.name).join(", ")}</p>
              : <p className="text-sm text-gray-500">Todas las activas tienen algún uso.</p>}
          </section>
        </div>
      </div>
    </div>
  );
}
