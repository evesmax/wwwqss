import type { Request, Response, NextFunction, RequestHandler } from "express";
import { and, eq } from "drizzle-orm";
import { db } from "./db";
import { sdRoleAssignments } from "@shared/schema";
import { getUserPermissions } from "./auth";
import { canAdminister, targetIsProtected } from "./userAdminRules";

async function isDeskOwner(userId: number): Promise<boolean> {
  const rows = await db.select({ role: sdRoleAssignments.role }).from(sdRoleAssignments)
    .where(and(eq(sdRoleAssignments.userId, userId), eq(sdRoleAssignments.role, "owner"))).limit(1);
  return rows.length > 0;
}

/** Va después de requireAuth. Con :id de usuario, además protege las cuentas owner. */
export const requireAdministration = (needed: string): RequestHandler => async (req: Request, res: Response, next: NextFunction) => {
  try {
    const actorId = req.session.userId!;
    const actorIsOwner = await isDeskOwner(actorId);
    if (!canAdminister(actorIsOwner ? [] : await getUserPermissions(actorId), actorIsOwner, needed)) {
      return res.status(403).json({ message: "No tienes permiso para esta acción" });
    }
    const targetId = Number(req.params.id);
    if (needed.startsWith("users.") && Number.isInteger(targetId) && targetId !== actorId &&
        targetIsProtected({ targetIsOwner: await isDeskOwner(targetId), actorIsOwner })) {
      return res.status(403).json({ message: "Solo un owner puede modificar esa cuenta" });
    }
    next();
  } catch (e) {
    next(e);
  }
};
