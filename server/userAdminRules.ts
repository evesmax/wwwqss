// Quién puede administrar usuarios, roles y permisos del admin.
// El owner de soporte siempre puede: así restringir nunca deja el sistema sin administrador,
// aunque ningún rol tenga todavía los permisos users.* / roles.*.
export const canAdminister = (perms: string[], isDeskOwner: boolean, needed: string) => isDeskOwner || perms.includes(needed);

/** Cambiar o borrar la cuenta de un owner (contraseña, correo, roles) queda reservado a otro owner. */
export const targetIsProtected = (x: { targetIsOwner: boolean; actorIsOwner: boolean }) => x.targetIsOwner && !x.actorIsOwner;
