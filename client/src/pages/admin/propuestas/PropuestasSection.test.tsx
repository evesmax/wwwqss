import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MAX_PROPUESTA_BYTES, type PropuestaDto } from "@shared/propuestas";
import PropuestasSection from "./PropuestasSection";

const v = (id: number, numero: number, extra = {}) => ({ id, numero, filename: `v${numero}.html`, mime: "text/html", size: 2048, nota: "", retirada: false, vigente: false, url: `/p/ver${id}`, creadaPor: "Eva", createdAt: "2026-12-04T10:00:00Z", ...extra });
const LISTA: PropuestaDto[] = [
  { id: 1, oportunidadId: 7, titulo: "Opción A", activa: true, url: "/p/fijoA", createdAt: "2026-12-01T10:00:00Z", versiones: [v(12, 2, { vigente: true }), v(11, 1, { retirada: true })] },
  { id: 2, oportunidadId: 7, titulo: "Opción B", activa: false, url: "/p/fijoB", createdAt: "2026-12-01T10:00:00Z", versiones: [v(21, 1, { vigente: true })] },
];
const fetchMock = vi.fn();
const writeText = vi.fn(() => Promise.resolve());
const res = (body: unknown, status = 200) => Promise.resolve(new Response(status === 204 ? null : JSON.stringify(body), { status }));
const posts = () => fetchMock.mock.calls.filter((c) => c[1]?.method === "POST");
const card = (titulo: string) => within(screen.getByRole("article", { name: titulo }));
const fila = (titulo: string, n: number) => within(card(titulo).getByRole("listitem", { name: `Versión ${n}` }));
const btn = (scope: ReturnType<typeof within>, name: string) => scope.getByRole("button", { name }) as HTMLButtonElement;

beforeEach(() => {
  fetchMock.mockReset().mockImplementation((_u: string, o?: RequestInit) => (o?.method && o.method !== "GET" ? res(LISTA[0], 201) : res(LISTA)));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function setup() {
  const user = userEvent.setup();
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  writeText.mockClear();
  render(<PropuestasSection oportunidadId={7} />);
  await screen.findByRole("article", { name: "Opción A" });
  return user;
}
async function llenarNueva(user: ReturnType<typeof userEvent.setup>, file: File) {
  await user.click(screen.getByRole("button", { name: "Nueva propuesta" }));
  await user.type(screen.getByLabelText("Título"), "Opción C");
  fireEvent.change(screen.getByLabelText("Archivo"), { target: { files: [file] } });
}

describe("PropuestasSection", () => {
  it("muestra versiones y marca la vigente", async () => {
    await setup();
    expect(fila("Opción A", 2).queryByText("vigente")).not.toBeNull();
    expect(fila("Opción A", 1).queryByText("vigente")).toBeNull();
    expect(fila("Opción A", 1).queryByText("retirada")).not.toBeNull();
    expect(card("Opción B").queryByText("Desactivada")).not.toBeNull();
  });

  it("copia el link absoluto de la propuesta y el de una versión", async () => {
    const user = await setup();
    await user.click(btn(card("Opción A"), "Copiar link vigente"));
    await user.click(btn(fila("Opción A", 2), "Copiar link"));
    expect(writeText.mock.calls).toEqual([[`${window.location.origin}/p/fijoA`], [`${window.location.origin}/p/ver12`]]);
  });

  it("deshabilita copiar en propuestas desactivadas y versiones retiradas", async () => {
    await setup();
    expect(btn(card("Opción B"), "Copiar link vigente").disabled).toBe(true);
    expect(btn(fila("Opción B", 1), "Copiar link").disabled).toBe(true);
    expect(btn(fila("Opción A", 1), "Copiar link").disabled).toBe(true);
    expect(fila("Opción A", 1).queryByRole("link", { name: "Ver" })).toBeNull();
    expect(fila("Opción A", 2).getByRole("link", { name: "Ver" }).getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("no envía archivos de más de 10 MB y avisa", async () => {
    const user = await setup();
    const grande = new File(["x"], "g.html", { type: "text/html" });
    Object.defineProperty(grande, "size", { value: MAX_PROPUESTA_BYTES + 1 });
    await llenarNueva(user, grande);
    await user.click(screen.getByRole("button", { name: "Subir" }));
    expect((await screen.findByRole("alert")).textContent).toBe("El archivo excede 10 MB");
    expect(posts()).toHaveLength(0);
  });

  it("crear envía título y nombre de archivo en la URL", async () => {
    const user = await setup();
    await llenarNueva(user, new File(["<p></p>"], "oferta c.html", { type: "text/html" }));
    await user.click(screen.getByRole("button", { name: "Subir" }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    const url = new URL(posts()[0][0], "http://x");
    expect(url.pathname).toBe("/api/pipeline/oportunidades/7/propuestas");
    expect(url.searchParams.get("titulo")).toBe("Opción C");
    expect(url.searchParams.get("filename")).toBe("oferta c.html");
    expect(posts()[0][1].headers["Content-Type"]).toBe("application/octet-stream");
  });

  it("subir versión envía el archivo a la propuesta", async () => {
    const user = await setup();
    await user.click(btn(card("Opción A"), "Subir versión"));
    fireEvent.change(screen.getByLabelText("Archivo"), { target: { files: [new File(["<p></p>"], "n.html")] } });
    await user.click(screen.getByRole("button", { name: "Subir" }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0][0]).toBe("/api/propuestas/1/versiones?filename=n.html&nota=");
  });

  it("muestra el error del servidor", async () => {
    const user = await setup();
    fetchMock.mockImplementation(() => res({ message: "Solo se permiten archivos HTML, PDF o ZIP" }, 400));
    await llenarNueva(user, new File(["x"], "a.zip"));
    await user.click(screen.getByRole("button", { name: "Subir" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Solo se permiten archivos HTML, PDF o ZIP");
  });

  it("el error al subir una versión aparece junto a su formulario", async () => {
    const user = await setup();
    await user.click(btn(card("Opción B"), "Subir versión"));
    await user.click(screen.getByRole("button", { name: "Subir" }));
    const alert = await screen.findByRole("alert");
    expect(alert.closest("form")).not.toBeNull();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("eliminar pide confirmación avisando de los links", async () => {
    const user = await setup();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await user.click(btn(card("Opción A"), "Eliminar"));
    expect(confirm).toHaveBeenCalledWith("¿Eliminar esta propuesta? Sus links dejarán de funcionar.");
    expect(fetchMock.mock.calls.some((c) => c[1]?.method === "DELETE")).toBe(false);
    confirm.mockReturnValue(true);
    await user.click(btn(card("Opción A"), "Eliminar"));
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => c[0] === "/api/propuestas/1" && c[1]?.method === "DELETE")).toBe(true));
  });

  it("desactivar y retirar mandan PATCH", async () => {
    const user = await setup();
    await user.click(btn(card("Opción A"), "Desactivar"));
    await user.click(btn(fila("Opción A", 1), "Restaurar"));
    const patches = fetchMock.mock.calls.filter((c) => c[1]?.method === "PATCH").map((c) => [c[0], JSON.parse(c[1].body)]);
    expect(patches).toEqual([["/api/propuestas/1", { activa: false }], ["/api/propuestas/versiones/11", { retirada: false }]]);
  });
});
