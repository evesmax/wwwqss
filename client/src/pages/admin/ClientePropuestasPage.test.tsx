import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ClientePropuestasDto } from "@shared/propuestas";
import ClientePropuestasPage from "./ClientePropuestasPage";

const CLIENTE = { id: 3, codigo: "C-003", nombreNegocio: "Acme", nombreContacto: "Ana", telefonoContacto: "555" };
const prop = (id: number, op: number, titulo: string) => ({ id, oportunidadId: op, titulo, activa: true, url: `/p/${id}`, createdAt: "2026-12-04T10:00:00Z", versiones: [] });
const DATA: ClientePropuestasDto = { cliente: CLIENTE, oportunidades: [
  { id: 1, codigo: "OP-1", nombre: "ERP", estado: "activa", propuestas: [prop(10, 1, "Anual")] },
  { id: 2, codigo: "OP-2", nombre: "App", estado: "ganada", propuestas: [] },
] };
const fetchMock = vi.fn();
const res = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));

beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("ClientePropuestasPage", () => {
  it("agrupa las propuestas por oportunidad", async () => {
    fetchMock.mockImplementation(() => res(DATA));
    render(<ClientePropuestasPage id="3" />);
    expect(await screen.findByRole("heading", { name: "Acme" })).toBeTruthy();
    const erp = within(screen.getByRole("region", { name: "OP-1 ERP" }));
    const app = within(screen.getByRole("region", { name: "OP-2 App" }));
    expect(erp.getByRole("article", { name: "Anual" })).toBeTruthy();
    expect(app.queryByRole("article")).toBeNull();
    expect(app.getByText("Sin propuestas")).toBeTruthy();
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(["/api/catalog/clientes/3/propuestas"]);
  });

  it("sin oportunidades indica crearla en el Pipeline", async () => {
    fetchMock.mockImplementation(() => res({ cliente: CLIENTE, oportunidades: [] }));
    render(<ClientePropuestasPage id="3" />);
    expect(await screen.findByText(/Créala en el Pipeline de Ventas/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ir al Pipeline" }).getAttribute("href")).toBe("/pipeline");
  });

  it("cliente inexistente muestra 'Cliente no encontrado'", async () => {
    fetchMock.mockImplementation(() => res({ message: "No encontrado" }, 404));
    render(<ClientePropuestasPage id="999" />);
    expect(await screen.findByText("Cliente no encontrado")).toBeTruthy();
  });
});
