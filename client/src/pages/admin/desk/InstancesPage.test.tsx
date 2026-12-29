import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import InstancesPage from "./InstancesPage";
import { groupPeople, summarize, usageLabel, type Tenant, type TenantUser } from "./instancesData";

const { apiRequest } = vi.hoisted(() => ({ apiRequest: vi.fn() }));
vi.mock("@/lib/queryClient", () => ({ apiRequest }));

const NOW = new Date("2026-12-28T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
const tenant = (id: number, name: string, over: Partial<Tenant> = {}): Tenant => ({
  id, name, slug: name, active: true, userCount: 1, lastLoginAt: null,
  activity: [{ key: "quotes", label: "Cotizaciones", last7: 0, last30: 0, lastAt: null }], ...over,
});
const TENANTS = [tenant(1, "Empresa A"), tenant(2, "Empresa B")];
const USERS: TenantUser[] = [
  { id: 1, tenantId: 1, email: "Ana@x.com", name: "Ana López", role: "admin", lastLoginAt: daysAgo(1) },
  { id: 2, tenantId: 2, email: "ana@x.com", name: "Ana López", role: "admin", lastLoginAt: null },
  { id: 3, tenantId: 1, email: "beto@x.com", name: "Beto Ruiz", role: "user", lastLoginAt: null },
];
const json = (v: unknown) => Promise.resolve({ json: () => Promise.resolve(v) });

function setup({ configured = true, fail = "" } = {}) {
  apiRequest.mockImplementation((method: string, url: string, body?: any) => {
    if (url === "/api/desk/consola/products") return json([{ code: "QNEXUSCONTROL", name: "QNexusControl", configured }]);
    if (fail && url.endsWith("/tenants")) return Promise.reject(new Error(`502: ${JSON.stringify({ message: fail })}`));
    if (url.endsWith("/tenants")) return json(TENANTS);
    if (url.endsWith("/users")) return json(USERS);
    if (method === "POST") return json({ delivery: body.delivery, email: "ana@x.com", expiresAt: daysAgo(-1), url: body.delivery === "link" ? "https://nexus.test/restablecer#token=abc" : undefined });
    return json(null);
  });
}

beforeEach(() => { apiRequest.mockReset(); });
const goTo = async (name: string) => userEvent.click(await screen.findByRole("tab", { name: new RegExp(name) }));
const firstColumn = () => screen.getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[0].textContent);
afterEach(cleanup);

describe("usageLabel", () => {
  const op = (last7: number, last30: number) => ({ activity: [{ key: "q", label: "Q", last7, last30, lastAt: null }] });
  it("clasifica por operaciones e inicios de sesión", () => {
    expect(usageLabel(tenant(1, "a", op(1, 1)), NOW)).toBe("En uso");
    expect(usageLabel(tenant(1, "a", op(0, 1)), NOW)).toBe("Poco uso");
    expect(usageLabel(tenant(1, "a", { lastLoginAt: daysAgo(29) }), NOW)).toBe("Poco uso");
    expect(usageLabel(tenant(1, "a", { lastLoginAt: daysAgo(31) }), NOW)).toBe("Sin uso");
  });
});

describe("groupPeople", () => {
  it("junta por correo sin distinguir mayúsculas", () => {
    const people = groupPeople(USERS);
    expect(people).toHaveLength(2);
    expect(people[0]).toMatchObject({ email: "ana@x.com", lastLoginAt: daysAgo(1) });
    expect(people[0].accounts.map((a) => a.tenantId)).toEqual([1, 2]);
  });
});

describe("InstancesPage", () => {
  it("filtra a quienes tienen varias empresas", async () => {
    setup(); render(<InstancesPage />);
    await goTo("Usuarios");
    await screen.findByText("Beto Ruiz");
    await userEvent.click(screen.getByLabelText("Solo con varias empresas"));
    expect(screen.queryByText("Beto Ruiz")).toBeNull();
    expect(screen.getByText("Ana López")).toBeTruthy();
  });

  it("restablece solo las empresas marcadas y muestra el enlace al copiar", async () => {
    setup(); render(<InstancesPage />);
    await goTo("Usuarios");
    const row = (await screen.findByText("Ana López")).closest("tr")!;
    await userEvent.click(within(row).getByRole("button", { name: "Restablecer" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByLabelText("Empresa B"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Copiar enlace" }));
    await waitFor(() => expect(screen.getByDisplayValue(/restablecer#token=abc/)).toBeTruthy());
    const post = apiRequest.mock.calls.find((c) => c[0] === "POST")!;
    expect(post[2]).toEqual({ userIds: [1], delivery: "link" });
  });

  it("muestra el error del producto en vez de una lista vacía", async () => {
    setup({ fail: "QNexusControl no responde" }); render(<InstancesPage />);
    expect((await screen.findByRole("alert")).textContent).toContain("QNexusControl no responde");
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("avisa cuando el producto no está configurado", async () => {
    setup({ configured: false }); render(<InstancesPage />);
    expect(await screen.findByText(/no está configurado/)).toBeTruthy();
    expect(apiRequest).toHaveBeenCalledTimes(1);
  });
});

describe("resumen", () => {
  const list = [
    tenant(1, "A", { activity: [{ key: "quotes", label: "Cotizaciones", last7: 2, last30: 5, lastAt: null }] }),
    tenant(2, "B", { lastLoginAt: daysAgo(3) }),
    tenant(3, "C"),
    tenant(4, "D", { active: false }),
  ];
  it("cuenta el uso solo en empresas activas y suma las operaciones", () => {
    expect(summarize(list, USERS, NOW)).toMatchObject({
      active: 3, inactive: 1, usage: { "En uso": 1, "Poco uso": 1, "Sin uso": 1 },
      people: 2, multiCompany: 1, ops7: 2, ops30: 5,
      byOperation: [{ label: "Cotizaciones", last7: 2, last30: 5 }],
    });
  });

  it("es la vista inicial y cada tarjeta abre la tabla filtrada", async () => {
    setup(); render(<InstancesPage />);
    await userEvent.click(await screen.findByRole("button", { name: /Sin uso/ }));
    expect(screen.getByRole("tab", { name: /Empresas/ }).getAttribute("aria-selected")).toBe("true");
    expect((screen.getByLabelText("Uso") as HTMLSelectElement).value).toBe("Sin uso");
  });
});

describe("filtros y orden", () => {
  it("ordena empresas al pulsar el encabezado y lo invierte al repetir", async () => {
    setup(); render(<InstancesPage />);
    await goTo("Empresas");
    await userEvent.click(screen.getByRole("button", { name: "Empresa" }));
    expect(firstColumn()).toEqual(["Empresa B", "Empresa A"]);
    await userEvent.click(screen.getByRole("button", { name: "Empresa" }));
    expect(firstColumn()).toEqual(["Empresa A", "Empresa B"]);
  });

  it("filtra empresas por nombre", async () => {
    setup(); render(<InstancesPage />);
    await goTo("Empresas");
    await userEvent.type(screen.getByPlaceholderText("Buscar empresa"), "b");
    expect(firstColumn()).toEqual(["Empresa B"]);
  });

  it("filtra usuarios por empresa y por inicio de sesión", async () => {
    setup(); render(<InstancesPage />);
    await goTo("Usuarios");
    await userEvent.selectOptions(screen.getByLabelText("Empresa"), "2");
    expect(firstColumn()).toEqual(["Ana López"]);
    await userEvent.selectOptions(screen.getByLabelText("Empresa"), "");
    await userEvent.selectOptions(screen.getByLabelText("Inicio de sesión"), "never");
    expect(firstColumn()).toEqual(["Beto Ruiz"]);
  });
});
