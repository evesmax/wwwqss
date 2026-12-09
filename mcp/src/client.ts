export class Api {
  constructor(private url: string, private key: string) {}
  async call<T = any>(method: "GET" | "POST" | "PATCH" | "DELETE", p: string, body?: unknown): Promise<T> {
    const r = await fetch(`${this.url}/api/v1/agent${p}`, {
      method, headers: { Authorization: `Bearer ${this.key}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!r.ok) {
      let m = r.statusText; try { m = (await r.json()).message ?? m; } catch { /* keep */ }
      throw new Error(`QSS ${r.status}: ${m}`);
    }
    if (r.status === 204) return undefined as T;
    return (await r.json()) as T;
  }
  async raw(p: string) {
    const r = await fetch(`${this.url}/api/v1/agent${p}`, { headers: { Authorization: `Bearer ${this.key}` } });
    if (!r.ok) throw new Error(`QSS ${r.status}`);
    return { mime: r.headers.get("content-type") ?? "application/octet-stream", data: Buffer.from(await r.arrayBuffer()) };
  }
  /** Sube bytes crudos. Devuelve el estatus y el JSON también en 409 (el llamador decide); otros errores lanzan. */
  async upload(p: string, query: Record<string, string>, data: Buffer): Promise<{ status: number; body: any }> {
    const r = await fetch(`${this.url}/api/v1/agent${p}?${new URLSearchParams(query)}`, {
      method: "POST", headers: { Authorization: `Bearer ${this.key}`, "Content-Type": "application/octet-stream" }, body: new Uint8Array(data),
    });
    let body: any = null; try { body = await r.json(); } catch { /* sin cuerpo */ }
    if (!r.ok && r.status !== 409) throw new Error(`QSS ${r.status}: ${body?.message ?? r.statusText}`);
    return { status: r.status, body };
  }
}
