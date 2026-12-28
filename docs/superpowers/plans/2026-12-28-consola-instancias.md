# Consola de instancias (etapa 1) — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (ejecución nativa en la sesión, revisión independiente al final).

**Goal:** Ver desde el admin de wwwqss las empresas, usuarios y uso de QNexusControl, y restablecer contraseñas por enlace de un solo uso.

**Architecture:** QNexusControl expone `/api/platform-console` protegida por llave. wwwqss la consume desde su servidor y la muestra al `owner`.

**Tech Stack:** Express + TypeScript en ambos. PGlite (`check:*`) en NexusTransporte; node:test y Vitest en wwwqss.

**Spec:** `docs/superpowers/specs/2026-12-28-consola-instancias-design.md`

## Global Constraints
- Llave: mínimo 32 caracteres, comparación en tiempo constante; sin ella las rutas responden 404.
- Token de reset: solo su hash, un uso, 24 h; un enlace nuevo invalida los anteriores de esos usuarios.
- Contraseña nueva: 8 o más, una mayúscula y un número.
- Sin `PUBLIC_APP_URL` o sin `PLATFORM_ADMIN_EMAILS`, no se generan enlaces. Nunca para un correo de esa lista.
- Nunca devolver ni registrar contraseñas, hashes, llaves o enlaces.
- No fusionar a `main` (despliega a producción). NexusTransporte se trabaja en `../NexusTransporte-consola`.

## Review Focus
- Mismo correo con distinta capitalización en dos empresas: es una sola persona y un reset los cubre.
- Enlace usado dos veces o vencido: falla sin cambiar nada.
- El usuario cambia de correo entre la creación y el uso del enlace: esa cuenta no se cambia.
- `userIds` de correos distintos, inexistentes o vacíos: se rechaza.
- Producto caído o mal configurado: la pantalla muestra error, no lista vacía.

---

### Task 1: API de consola (NexusTransporte)
**Files:** Create `server/platformConsole/store.ts`, `server/platformConsole/routes.ts`, `server/migrations/zz99zz-platform-console.sql`, `server/checks/platformConsole.check.ts`. Modify `server/routes.ts` (registro; `lastLogin` en `/api/auth/register`), `package.json` (`check:platform-console`, en `check:ci`).

**Interfaces (Produces):**
- `listTenants(db: FeatureDb): Promise<{id,name,slug,active,createdAt,userCount,lastLoginAt,activity:{key,label,last7,last30,lastAt}[]}[]>`
- `listUsers(db): Promise<{id,tenantId,email,name,role,lastLoginAt}[]>`
- `createResetLink(db, {userIds, actor, publicUrl, adminEmails}): Promise<{url,expiresAt,email}>`
- `redeemReset(db, token, password): Promise<boolean>`
- `setupPlatformConsoleRoutes(app, {db, env})`: `GET /api/platform-console/tenants|users`, `POST /api/platform-console/users/reset-link`, `POST /api/auth/reset-password` (10 intentos por IP cada 15 min).

Tablas: `password_reset_tokens` y `platform_console_audit` con `user_ids int[]`, sin columna `tenant_id` (así el borrado transaccional no las toca).

- [ ] Check que falla: 401 sin llave, 404 sin variable, conteos 7/30 días, Review Focus 1 a 4, tokens MCP revocados.
- [ ] Implementar; `npm run check:platform-console`, `check:mcp`, `check:route-auth`, `tsc --noEmit`.
- [ ] Commit.

### Task 2: Página de restablecer (NexusTransporte)
**Files:** Create `client/src/pages/ResetPassword.tsx`. Modify `client/src/App.tsx` (`/restablecer`), `docs/reference.md`, `docs/modules/14-administracion-rbac.md`.
- El token se lee de `location.hash` (`#token=`) y se borra de la barra al cargar. Dos campos de contraseña; éxito enlaza a `/login`.
- [ ] Implementar; `tsc --noEmit`, `npm run build`, prueba en navegador con la API simulada. Commit.

### Task 3: Cliente y rutas (wwwqss)
**Files:** Create `server/serviceDesk/consoleClient.ts`, `consoleRoutes.ts`, `consoleClient.test.ts`. Modify `server/serviceDesk/routes.ts`.

**Interfaces:**
- `consoleProducts(env): {code:"QNEXUSCONTROL",name:"QNexusControl",configured:boolean}[]`
- `consoleRequest(env, code, path, {method?,body?,actor,fetchImpl?}): Promise<any>` — lee `CONSOLE_<code>_URL/KEY`, límite 15 s, lanza `ConsoleError(status,message)` con status 502/503/400.
- `GET /api/desk/consola/products`, `/:code/tenants`, `/:code/users`; `POST /:code/reset {userIds, delivery:"email"|"link"}`; todas `requireRole("owner")`.
- Con `delivery:"email"` la respuesta no trae `url`. Auditoría `console.reset_link` sin el enlace.

- [ ] Test que falla: configuración ausente → 503, respuesta no 2xx → 502 sin filtrar la llave, encabezados `Authorization` y `X-Console-Actor`.
- [ ] Implementar; correr el test y `tsc`. Commit.

### Task 4: Pantalla "Instancias" (wwwqss)
**Files:** Create `client/src/pages/admin/desk/InstancesPage.tsx`, `InstancesPage.test.tsx`. Modify `AdminApp.tsx`, `AdminLayout.tsx` (solo `deskOwner`).

**Interfaces:** `usageLabel(tenant, now): "En uso"|"Poco uso"|"Sin uso"`; `groupPeople(users, tenants)` por correo en minúsculas.
- "En uso": operación en 7 días. "Poco uso": operación o inicio de sesión en 30. Si no, "Sin uso".
- [ ] Test que falla: etiquetas, agrupación, filtro "varias empresas", error visible, envío del reset con las empresas marcadas.
- [ ] Implementar; `npx vitest run`, `tsc`, `npm run build`. Commit.

### Task 5: Verificación de punta a punta y revisión
- [ ] Levantar la API de Nexus sobre PGlite y llamarla con `consoleRequest` real.
- [ ] Revisión independiente de ambas ramas; corregir hallazgos.
