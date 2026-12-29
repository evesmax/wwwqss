// Cálculos de la pantalla Instancias, sobre lo que ya devuelve la consola del producto.
export type Activity = { key: string; label: string; last7: number; last30: number; lastAt: string | null };
export type Tenant = { id: number; name: string; slug: string; active: boolean; userCount: number; lastLoginAt: string | null; activity: Activity[] };
export type TenantUser = { id: number; tenantId: number; email: string; name: string; role: string; lastLoginAt: string | null };
export type Person = { email: string; name: string; lastLoginAt: string | null; accounts: TenantUser[] };
export type Usage = "En uso" | "Poco uso" | "Sin uso";

const DAY = 86_400_000;
export const sum = (t: Tenant, k: "last7" | "last30") => t.activity.reduce((n, a) => n + a[k], 0);
export const within30 = (at: string | null, now = new Date()) => !!at && now.getTime() - Date.parse(at) <= 30 * DAY;

export function usageLabel(t: Tenant, now = new Date()): Usage {
  if (sum(t, "last7") > 0) return "En uso";
  if (sum(t, "last30") > 0 || within30(t.lastLoginAt, now)) return "Poco uso";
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

/** El uso y las operaciones cuentan solo empresas activas. */
export function summarize(tenants: Tenant[], users: TenantUser[], now = new Date()) {
  const active = tenants.filter((t) => t.active);
  const usage: Record<Usage, number> = { "En uso": 0, "Poco uso": 0, "Sin uso": 0 };
  const ops = new Map<string, { label: string; last7: number; last30: number }>();
  for (const t of active) {
    usage[usageLabel(t, now)]++;
    for (const a of t.activity) {
      const o = ops.get(a.key) ?? { label: a.label, last7: 0, last30: 0 };
      o.last7 += a.last7;
      o.last30 += a.last30;
      ops.set(a.key, o);
    }
  }
  const people = groupPeople(users);
  const byOperation = Array.from(ops.values()).sort((a, b) => b.last30 - a.last30);
  return {
    active: active.length,
    inactive: tenants.length - active.length,
    usage,
    people: people.length,
    recentPeople: people.filter((p) => within30(p.lastLoginAt, now)).length,
    multiCompany: people.filter((p) => p.accounts.length > 1).length,
    ops7: byOperation.reduce((n, o) => n + o.last7, 0),
    ops30: byOperation.reduce((n, o) => n + o.last30, 0),
    byOperation,
    top: active.filter((t) => sum(t, "last30") > 0).sort((a, b) => sum(b, "last30") - sum(a, "last30")).slice(0, 5),
    idle: active.filter((t) => usageLabel(t, now) === "Sin uso"),
  };
}

export type Sort = { key: string; dir: 1 | -1 };

/** Orden estable; las fechas vacías ("Nunca") cuentan como las más antiguas. */
export function sortRows<T>(rows: T[], value: (row: T) => string | number, dir: 1 | -1): T[] {
  return [...rows].sort((a, b) => {
    const x = value(a), y = value(b);
    return dir * (typeof x === "number" ? x - (y as number) : x.localeCompare(y as string, "es", { sensitivity: "base" }));
  });
}
