// Consola de instancias: empresas, usuarios y uso de cada producto, y restablecimiento de contraseñas.
// Solo el owner: cruza clientes y cambia accesos.
import type { Express, RequestHandler, Response } from "express";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { users } from "@shared/schema";
import { wrap, requireRole, type Req } from "./httpUtil";
import { writeAudit } from "./audit";
import { sendEmail } from "./emailService";
import { ConsoleError, consoleProducts, consoleRequest } from "./consoleClient";

const resetSchema = z.object({
  userIds: z.array(z.number().int().positive()).min(1).max(50),
  delivery: z.enum(["email", "link"]),
});

async function actorLabel(userId: number): Promise<string> {
  const [u] = await db.select({ email: users.email, username: users.username }).from(users).where(eq(users.id, userId));
  return u?.email || u?.username || `usuario ${userId}`;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function registerConsoleRoutes(app: Express, auth: RequestHandler[]) {
  const guard = [...auth, requireRole("owner")];
  const handle = (fn: (req: Req, res: Response) => Promise<unknown>) => wrap(async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      await fn(req, res);
    } catch (e) {
      if (e instanceof ConsoleError) return res.status(e.status).json({ message: e.message });
      throw e;
    }
  });

  app.get("/api/desk/consola/products", ...guard, handle(async (_req, res) => res.json(consoleProducts(process.env))));

  for (const list of ["tenants", "users"] as const) {
    app.get(`/api/desk/consola/:code/${list}`, ...guard, handle(async (req, res) => {
      res.json(await consoleRequest(process.env, req.params.code, `/${list}`, { actor: await actorLabel(req.actor.userId) }));
    }));
  }

  app.post("/api/desk/consola/:code/reset", ...guard, handle(async (req, res) => {
    const { userIds, delivery } = resetSchema.parse(req.body);
    const code = req.params.code;
    const link = await consoleRequest(process.env, code, "/users/reset-link", {
      method: "POST", body: { userIds }, actor: await actorLabel(req.actor.userId),
    });
    // Nunca el enlace en la auditoría.
    await writeAudit({
      actorUserId: req.actor.userId, action: "console.reset_link", entity: "console_user", entityId: `${code}:${link.email}`,
      detail: { product: code, email: link.email, userIds, delivery },
    });
    if (delivery === "link") return res.json({ delivery, email: link.email, expiresAt: link.expiresAt, url: link.url });

    const product = consoleProducts(process.env).find((p) => p.code === code)!.name;
    const until = new Date(link.expiresAt).toLocaleString("es-MX", { timeZone: "America/Mexico_City", dateStyle: "long", timeStyle: "short" });
    const sent = await sendEmail({
      to: link.email,
      subject: `Restablece tu contraseña de ${product}`,
      text: `Para poner una contraseña nueva entra a:\n${link.url}\n\nEl enlace sirve una sola vez y vence el ${until} (hora del centro de México). Si no lo pediste, ignora este correo.`,
      html: `<p>Para poner una contraseña nueva de ${escapeHtml(product)}:</p><p><a href="${escapeHtml(link.url)}">Restablecer contraseña</a></p><p>El enlace sirve una sola vez y vence el ${escapeHtml(until)} (hora del centro de México). Si no lo pediste, ignora este correo.</p>`,
    });
    if (sent.status !== "sent") {
      return res.status(502).json({
        message: sent.status === "not_configured"
          ? "No hay correo saliente configurado. Usa «Copiar enlace»."
          : "No se pudo enviar el correo. Usa «Copiar enlace».",
      });
    }
    res.json({ delivery, email: link.email, expiresAt: link.expiresAt });
  }));
}
