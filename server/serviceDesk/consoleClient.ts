// Cliente de las consolas de plataforma de cada producto (/api/platform-console).
// La llave vive solo en el servidor. Contrato: docs/superpowers/specs/2026-12-28-consola-instancias-design.md
const PRODUCTS = [{ code: "QNEXUSCONTROL", name: "QNexusControl" }];
const TIMEOUT_MS = 15_000;

type Env = Record<string, string | undefined>;

export class ConsoleError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const config = (env: Env, code: string) => ({
  url: (env[`CONSOLE_${code}_URL`] ?? "").trim().replace(/\/+$/, ""),
  key: (env[`CONSOLE_${code}_KEY`] ?? "").trim(),
});

export function consoleProducts(env: Env) {
  return PRODUCTS.map((p) => {
    const c = config(env, p.code);
    return { ...p, configured: !!c.url && !!c.key };
  });
}

export async function consoleRequest(
  env: Env,
  code: string,
  path: string,
  opts: { actor: string; method?: string; body?: unknown; fetchImpl?: typeof fetch },
): Promise<any> {
  const product = PRODUCTS.find((p) => p.code === code);
  if (!product) throw new ConsoleError(404, "Producto sin consola");
  const { url, key } = config(env, code);
  if (!url || !key) throw new ConsoleError(503, `${product.name} no está configurado en este servidor`);

  let res: Response;
  try {
    res = await (opts.fetchImpl ?? fetch)(`${url}/api/platform-console${path}`, {
      method: opts.method ?? "GET",
      headers: {
        Authorization: `Bearer ${key}`,
        // Los encabezados solo admiten latin-1.
        "X-Console-Actor": opts.actor.replace(/[^\x20-\x7e]/g, "?"),
        ...(opts.body ? { "Content-Type": "application/json" } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      redirect: "error", // la llave no sigue redirecciones
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new ConsoleError(502, `${product.name} no responde`);
  }
  const data = await res.json().catch(() => null);
  // Rechazos de negocio (400/403) y "no configurado" (503) se muestran tal cual; lo demás es una falla de conexión.
  if ([400, 403, 503].includes(res.status) && typeof data?.message === "string") throw new ConsoleError(res.status === 503 ? 503 : 400, data.message);
  if (!res.ok || data === null) throw new ConsoleError(502, `${product.name} respondió con error (${res.status})`);
  return data;
}
