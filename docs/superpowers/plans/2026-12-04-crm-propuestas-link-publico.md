# Propuestas con link público en el CRM: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Subir propuestas HTML/PDF en las oportunidades del CRM y compartirlas con links públicos versionados.

**Architecture:** Dos tablas nuevas en Neon (el archivo va en `bytea`), un módulo `server/propuestas/` con API autenticada y una ruta pública `GET /p/:token`, y un componente React único usado en el detalle de oportunidad y en una ficha nueva del cliente.

**Tech Stack:** Express, Drizzle (neon-serverless), React + wouter + Tailwind, node:test, vitest (jsdom).

**Spec:** `docs/superpowers/specs/2026-12-04-crm-propuestas-link-publico-design.md`

## Global Constraints

- Solo `.html`/`.htm` y `.pdf`, de 1 byte a 10 MB (`10 * 1024 * 1024`); el PDF empieza con `%PDF-`.
- Token: 24 bytes aleatorios en base64url (32 caracteres). Uno por propuesta y uno por versión.
- El archivo de una versión nunca se edita ni se borra suelto; solo se retira y restaura.
- Los listados nunca devuelven `data`.
- API: cualquier usuario autenticado del admin (`requireAuth`). Textos y errores en español.
- DDL idempotente al arrancar. **No usar `drizzle-kit push`.**
- Pruebas con BD solo en una rama desechable de Neon (`RUN_DB_TESTS=1 DB_TEST_ON_BRANCH=1`). Nunca imprimir cadenas de conexión ni guardarlas en archivos.
- No cambiar `server/serviceDesk/attachments.ts`.
- Línea base: `npm test` pasa (49 pruebas de BD omitidas); `npm run check` ya tiene errores previos, no agregar ninguno.

## Review Focus

- Nombre de archivo con acentos, comillas o emoji: el link público responde 200, sin error de cabecera (Tarea 3).
- HTML guardado en Latin-1/Windows-1252: no se fuerza `charset=utf-8` y se respeta su `<meta>` (Tareas 1 y 3).
- Archivo de más de 10 MB: mensaje en español con 413, no un error 500 genérico (Tarea 2).
- Dos subidas simultáneas (doble clic): números de versión distintos, sin 500 (Tarea 2).
- Link mal copiado (`/p/abc`, `/p/<token>/v/2`, caracteres raros): la 404 simple, nunca el sitio ni el SPA (Tarea 3).

## Preparación (antes de la Tarea 1)

La rama actual (`feat/ai-usage-registro`) tiene un commit sin fusionar. Partir de `main`; la spec y este plan están sin commit y viajan al cambiar de rama:

```bash
git fetch origin && git switch -c feat/crm-propuestas origin/main
git add docs/superpowers && git commit -m "docs: diseño y plan de propuestas del CRM"
```

Rama de pruebas de Neon (copia de producción, desechable; la salida de `create` contiene credenciales, descartarla):

```bash
neonctl branches create --project-id tiny-truth-21479788 --name test-propuestas --output json >/dev/null
# correr pruebas con BD:
DATABASE_URL="$(neonctl connection-string test-propuestas --project-id tiny-truth-21479788 --pooled)" RUN_DB_TESTS=1 DB_TEST_ON_BRANCH=1 npx tsx --import ./server/testSetup.ts --test server/propuestas/routes.test.ts
```

---

### Task 1: Tablas y reglas puras

**Files:**
- Create: `shared/propuestas.ts`, `server/propuestas/rules.ts`, `server/propuestas/migrate.ts`
- Modify: `shared/schema.ts` (al final), `server/index.ts` (junto a `ensureServiceDeskSchema`)
- Test: `server/propuestas/rules.test.ts`

**Interfaces (Produces):**

```ts
// shared/propuestas.ts
export const MAX_PROPUESTA_BYTES = 10 * 1024 * 1024;
export interface VersionDto { id: number; numero: number; filename: string; mime: string; size: number; nota: string; retirada: boolean; vigente: boolean; url: string; creadaPor: string | null; createdAt: string }
export interface PropuestaDto { id: number; oportunidadId: number; titulo: string; activa: boolean; url: string; createdAt: string; versiones: VersionDto[] } // versiones: numero descendente
export interface ClientePropuestasDto { cliente: { id: number; codigo: string; nombreNegocio: string; nombreContacto: string; telefonoContacto: string }; oportunidades: { id: number; codigo: string; nombre: string; estado: string; propuestas: PropuestaDto[] }[] }

// server/propuestas/rules.ts
export function newToken(): string;
export function isToken(s: string): boolean;                       // /^[A-Za-z0-9_-]{32}$/
export function validatePropuestaFile(filename: string, data: Buffer):
  { ok: true; filename: string; mime: "text/html" | "application/pdf" } | { ok: false; status: 400 | 413; error: string };
export function versionVigente<T extends { numero: number; retirada: boolean }>(v: T[]): T | null;
export function htmlContentType(data: Buffer): string;             // UTF-8 válido → "text/html; charset=utf-8"; si no → "text/html"
export function publicUrl(token: string): string;                  // (PUBLIC_BASE_URL sin "/" final, o "") + "/p/" + token
```

El mime lo decide la extensión, no el cliente. `filename` pasa por `cleanFilename` de `serviceDesk/attachments`.

Drizzle: `propuestas` y `propuestaVersiones` en `shared/schema.ts`. DDL en `migrate.ts`, exportando `ensurePropuestasSchema(): Promise<void>`:

- `propuestas`: `id serial PK`, `oportunidad_id integer NOT NULL REFERENCES oportunidades(id) ON DELETE CASCADE`, `titulo text NOT NULL`, `token text NOT NULL UNIQUE`, `activa boolean NOT NULL DEFAULT true`, `creada_por integer REFERENCES users(id) ON DELETE SET NULL`, `created_at timestamptz NOT NULL DEFAULT now()`; índice por `oportunidad_id`.
- `propuesta_versiones`: `id serial PK`, `propuesta_id integer NOT NULL REFERENCES propuestas(id) ON DELETE CASCADE`, `numero integer NOT NULL`, `token text NOT NULL UNIQUE`, `filename text NOT NULL`, `mime text NOT NULL`, `size integer NOT NULL`, `data bytea NOT NULL`, `nota text NOT NULL DEFAULT ''`, `retirada boolean NOT NULL DEFAULT false`, `creada_por` y `created_at` como arriba, `UNIQUE (propuesta_id, numero)`.

Para `bytea` reutilizar el tipo que ya usa `sdTicketAttachments`. En `index.ts` un fallo del DDL solo avisa (`console.error`), no tumba el sitio.

- [ ] **Step 1: Escribir las pruebas**

```ts
const pdf = Buffer.from("%PDF-1.7\n..."), html = Buffer.from("<h1>Hola</h1>");
test("token: 32 chars base64url y no se repite", () => { const a = newToken(); assert.ok(isToken(a)); assert.notEqual(a, newToken()); for (const bad of ["", "abc", a + "x", "../" + a.slice(3)]) assert.equal(isToken(bad), false); });
test("acepta html, htm y pdf sin importar mayúsculas", () => { for (const [n, d, m] of [["a.html", html, "text/html"], ["a.HTM", html, "text/html"], ["a.Pdf", pdf, "application/pdf"]] as const) { const v = validatePropuestaFile(n, d); assert.ok(v.ok && v.mime === m); } });
test("rechaza otros tipos, vacío y PDF falso", () => { for (const [n, d] of [["a.zip", html], ["a", html], ["a.pdf", html], ["a.html", Buffer.alloc(0)]] as const) { const v = validatePropuestaFile(n, d); assert.ok(!v.ok && v.status === 400); } });
test("límite de 10 MB", () => { assert.ok(validatePropuestaFile("a.html", Buffer.alloc(MAX_PROPUESTA_BYTES, 97)).ok); const v = validatePropuestaFile("a.html", Buffer.alloc(MAX_PROPUESTA_BYTES + 1, 97)); assert.ok(!v.ok && v.status === 413 && v.error === "El archivo excede 10 MB"); });
test("vigente = mayor número no retirado", () => { assert.equal(versionVigente([{ numero: 1, retirada: false }, { numero: 3, retirada: true }, { numero: 2, retirada: false }])?.numero, 2); assert.equal(versionVigente([{ numero: 1, retirada: true }]), null); assert.equal(versionVigente([]), null); });
test("charset solo si es UTF-8 válido", () => { assert.equal(htmlContentType(Buffer.from("año", "utf8")), "text/html; charset=utf-8"); assert.equal(htmlContentType(Buffer.from("año", "latin1")), "text/html"); });
test("publicUrl usa PUBLIC_BASE_URL", () => { process.env.PUBLIC_BASE_URL = "https://qsoftwaresolutions.com/"; assert.equal(publicUrl("t"), "https://qsoftwaresolutions.com/p/t"); delete process.env.PUBLIC_BASE_URL; assert.equal(publicUrl("t"), "/p/t"); });
```

- [ ] **Step 2:** `npm test` → falla porque `./rules` no existe.
- [ ] **Step 3:** Implementar `shared/propuestas.ts`, `rules.ts`, el schema, `migrate.ts` y la llamada en `index.ts`. UTF-8 válido: `new TextDecoder("utf-8", { fatal: true })`.
- [ ] **Step 4:** `npm test` → todo pasa; `npm run check` sin errores nuevos.
- [ ] **Step 5:** Commit `feat(crm): tablas y reglas de propuestas`.

---

### Task 2: API del admin

**Files:**
- Create: `server/propuestas/adminRoutes.ts`
- Modify: `server/routes.ts` (junto a `registerPipelineRoutes`)
- Test: `server/propuestas/routes.test.ts`

**Interfaces:**
- Consumes: todo lo de la Tarea 1; `writeAudit` de `server/serviceDesk/audit`.
- Produces: `registerPropuestaRoutes(app: Express, requireAuth: any): void` y:

| Método y ruta | Entrada | Respuesta |
|---|---|---|
| `GET /api/pipeline/oportunidades/:id/propuestas` | | `PropuestaDto[]` (más nueva primero) |
| `GET /api/catalog/clientes/:id/propuestas` | | `ClientePropuestasDto` (incluye oportunidades sin propuestas) |
| `POST /api/pipeline/oportunidades/:id/propuestas?titulo=&filename=&nota=` | cuerpo binario | 201 `PropuestaDto` |
| `POST /api/propuestas/:id/versiones?filename=&nota=` | cuerpo binario | 201 `PropuestaDto` |
| `PATCH /api/propuestas/:id` | `{ titulo?, activa? }` | `PropuestaDto` |
| `PATCH /api/propuestas/versiones/:id` | `{ retirada }` | `PropuestaDto` |
| `DELETE /api/propuestas/:id` | | 204 |

Reglas: id no numérico o inexistente → 404 `{ message }`. Título recortado, 1–150 caracteres, si no 400. Nota máx. 500. Cuerpo con `express.raw({ type: () => true, limit: "11mb" })`; su error `entity.too.large` se convierte en 413 `{ message: "El archivo excede 10 MB" }` dentro del módulo. `requireAuth` va antes del parser. Crear propuesta + versión 1 es una transacción. Al subir versión, la transacción bloquea la fila de la propuesta (`.for("update")`) antes de calcular `max(numero)+1`. Acciones de auditoría: `propuesta.crear`, `propuesta.version`, `propuesta.editar`, `propuesta.retirar` / `propuesta.restaurar`, `propuesta.eliminar`, con `entity: "propuesta"`.

- [ ] **Step 1: Escribir las pruebas** (`{ skip: !run }`). El `before` sigue a `server/serviceDesk/routes.test.ts`: llama `ensureServiceDeskSchema()` y `ensurePropuestasSchema()`, levanta `registerRoutes` en un puerto libre, crea usuario, cliente y oportunidades con prefijo `TMPT`, inicia sesión; `after` borra lo creado. Helper `upload(path, bytes, cookie)`.

```ts
test("la API exige sesión", ...)          // GET y POST sin cookie → 401
test("crear devuelve v1 vigente, sin data", ...)   // 201; versiones.length 1; vigente true; "data" in versiones[0] === false; url termina en /p/<32>; url de versión distinta a la de la propuesta
test("nueva versión pasa a vigente", ...) // numeros [2,1]; solo la 2 vigente
test("retirar la 2 devuelve la vigencia a la 1; restaurar la regresa", ...)
test("subidas simultáneas numeran distinto", ...)  // Promise.all de dos → ambas 201; numeros finales [4,3,2,1]
test("validaciones", ...)                 // sin título 400; a.zip 400; 10 MB+1 → 413 "El archivo excede 10 MB"; 12 MB → 413 mismo mensaje; oportunidad inexistente 404; /api/propuestas/abc 404
test("listado por cliente agrupa por oportunidad", ...)  // incluye la oportunidad vacía con propuestas: []
test("eliminar oportunidad borra sus propuestas", ...)   // DELETE oportunidad 204; PATCH de la propuesta → 404
test("queda en auditoría", ...)           // existen filas propuesta.crear y propuesta.version
```

- [ ] **Step 2:** Correr el comando de pruebas con BD → fallan con 404 en las rutas nuevas.
- [ ] **Step 3:** Implementar `adminRoutes.ts` y registrarlo. Los `select` de versiones enumeran columnas sin `data`.
- [ ] **Step 4:** Pruebas con BD pasan; `npm test` y `npm run check` sin regresiones.
- [ ] **Step 5:** Commit `feat(crm): API de propuestas por oportunidad y cliente`.

---

### Task 3: Vista pública

**Files:**
- Create: `server/propuestas/publicRoutes.ts`
- Modify: `server/routes.ts`
- Test: `server/propuestas/routes.test.ts` (agregar)

**Interfaces:**
- Consumes: `isToken`, `versionVigente`, `htmlContentType`, tablas.
- Produces: `registerPropuestaPublicRoutes(app: Express): void`: `GET /p/:token` y, después, un comodín para `/p` y `/p/*` que da la 404.

El token se valida con `isToken` antes de consultar. Primero se busca como propuesta (entrega la vigente), luego como versión (entrega esa). En ambos casos la propuesta debe estar activa y la versión no retirada. La 404 es un HTML mínimo en español ("Este documento no está disponible"). Cabeceras (también en la 404), tal como la spec:

- `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`
- HTML: `Content-Security-Policy: sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads`
- PDF: `Content-Type: application/pdf`, sin CSP
- Ambos: `Content-Disposition: inline; filename="<ascii>"; filename*=UTF-8''<encodeURIComponent>`

- [ ] **Step 1: Escribir las pruebas** (sin cookie)

```ts
test("link fijo entrega la vigente y link de versión solo la suya", ...)  // cuerpos byte a byte iguales a lo subido
test("html sale aislado", ...)    // CSP exacta; no contiene allow-same-origin ni allow-forms; las 4 cabeceras comunes; sin set-cookie
test("pdf sale inline sin sandbox", ...)
test("desactivar apaga todos los links y reactivar los regresa", ...)   // fijo y versión: 404 → 200
test("retirar apaga su link; con todas retiradas el fijo da 404", ...)
test("nombre con acentos, comillas y emoji", ...)   // 'Propuesta “año” 🚀.pdf' → 200 y filename*=UTF-8''
test("latin1 no fuerza utf-8", ...)                 // content-type === "text/html"
test("links mal formados dan la 404 simple", ...)   // /p, /p/abc, /p/<token>/v/2, /p/%00, token inexistente → 404 con "Este documento no está disponible"
```

- [ ] **Step 2:** Correr → fallan.
- [ ] **Step 3:** Implementar y registrar en `registerRoutes` (queda antes de Vite/estáticos). Enviar con `res.end(buffer)` tras `setHeader`, para que Express no reescriba el `Content-Type`.
- [ ] **Step 4:** Pruebas con BD y `npm test` pasan.
- [ ] **Step 5:** Commit `feat(crm): link público de propuestas con HTML aislado`.

---

### Task 4: Sección de propuestas en la oportunidad

**Files:**
- Create: `client/src/pages/admin/propuestas/PropuestasSection.tsx`
- Modify: `client/src/pages/admin/PipelinePage.tsx` (modal de detalle, antes de "Cotizaciones"; `handleDelete`)
- Test: `client/src/pages/admin/propuestas/PropuestasSection.test.tsx`

**Interfaces:**
- Consumes: DTOs de `@shared/propuestas`, API de la Tarea 2.
- Produces: `export default function PropuestasSection(props: { oportunidadId: number; initial?: PropuestaDto[]; onChange?: () => void })`. Sin `initial`, carga sola.

Comportamiento según el boceto de la spec: "+ Nueva propuesta" (título, archivo, nota opcional); por propuesta: estado, "Copiar link", "Ver", "Subir versión", y renombrar / desactivar-activar / eliminar; por versión: número, "vigente", archivo, tamaño, fecha, autor, nota, "Copiar link", "Ver", "Retirar"/"Restaurar". El link copiado es `new URL(url, window.location.origin).href`. "Ver" abre en pestaña nueva con `rel="noopener noreferrer"`. Archivo: `accept=".html,.htm,.pdf"`; si pesa más de `MAX_PROPUESTA_BYTES` no se envía. Mientras sube, el botón queda deshabilitado. Los errores muestran el `message` del servidor junto al formulario. Confirmaciones: "¿Eliminar esta propuesta? Sus links dejarán de funcionar." y en `handleDelete` del Pipeline "¿Eliminar esta oportunidad? Los links de sus propuestas dejarán de funcionar." En propuestas desactivadas o versiones retiradas, "Copiar link" y "Ver" quedan deshabilitados.

- [ ] **Step 1: Escribir las pruebas** (estilo de `AgentKeysPage.test.tsx`, `fetch` simulado)

```ts
it("muestra versiones y marca la vigente")
it("copia el link absoluto de la propuesta y el de una versión")   // clipboard.writeText con origin + url
it("no envía archivos de más de 10 MB y avisa")                    // fetch POST no llamado; "El archivo excede 10 MB"
it("crear envía título y nombre de archivo en la URL")             // POST .../propuestas?titulo=...&filename=...
it("muestra el error del servidor")
it("deshabilita copiar en propuestas desactivadas y versiones retiradas")
it("eliminar pide confirmación avisando de los links")
```

- [ ] **Step 2:** `npm run test:client` → fallan.
- [ ] **Step 3:** Implementar el componente (estilo Tailwind del modal) e integrarlo con `<PropuestasSection oportunidadId={selectedOp.id} />`.
- [ ] **Step 4:** `npm run test:client` pasa; `npm run check` sin errores nuevos.
- [ ] **Step 5:** Commit `feat(crm): propuestas en el detalle de oportunidad`.

---

### Task 5: Ficha del cliente

**Files:**
- Create: `client/src/pages/admin/ClientePropuestasPage.tsx`
- Modify: `client/src/pages/admin/AdminApp.tsx` (ruta `/catalogs/clientes/:id`, antes de `/catalogs/clientes`), `client/src/pages/admin/ClientesPage.tsx` (botón "Propuestas" en cada fila y tarjeta, junto a editar)
- Test: `client/src/pages/admin/ClientePropuestasPage.test.tsx`

**Interfaces:**
- Consumes: `ClientePropuestasDto`, `PropuestasSection` (con `initial` y `onChange` que recarga).
- Produces: `export default function ClientePropuestasPage({ id }: { id: string })`.

Datos básicos de solo lectura, enlace de regreso a Clientes y una sección por oportunidad (código, nombre, estado) con su `PropuestasSection`. Sin oportunidades: "Este cliente no tiene oportunidades. Créala en el Pipeline de Ventas para subir propuestas." con enlace a `/pipeline`. Si el menú lateral pierde el resaltado de "Clientes" en la ficha, no hace falta cambiarlo.

- [ ] **Step 1: Escribir las pruebas**

```ts
it("agrupa las propuestas por oportunidad")
it("sin oportunidades indica crearla en el Pipeline")
it("cliente inexistente muestra 'Cliente no encontrado'")
```

- [ ] **Step 2:** `npm run test:client` → fallan.
- [ ] **Step 3:** Implementar página, ruta y botón.
- [ ] **Step 4:** `npm run test:client` y `npm run check` sin regresiones.
- [ ] **Step 5:** Commit `feat(crm): ficha del cliente con sus propuestas`.

---

### Task 6: Verificación completa y notas de despliegue

**Files:**
- Modify: `replit.md` (rutas), `CLOUD_RUN_RUNBOOK.md` (variable `PUBLIC_BASE_URL`)

- [ ] **Step 1:** `npm test`, `npm run test:client`, pruebas con BD y `npm run build` pasan.
- [ ] **Step 2:** Con `npm run dev` apuntando a la rama de pruebas, en navegador: subir `client/public/clientes/cetis14/index.html` y un PDF; subir v2; abrir cada link en una ventana sin sesión; revisar que la propuesta se vea igual que el original.
- [ ] **Step 3:** Subir un HTML que ejecute `fetch("/api/auth/me",{credentials:"include"})` y escriba el resultado en la página; abrirlo **con** sesión de admin. Esperado: la petición falla, no aparecen datos del usuario.
- [ ] **Step 4:** Documentar la ruta `/p/:token` y `PUBLIC_BASE_URL=https://qsoftwaresolutions.com`. Commit `docs: propuestas del CRM`.
- [ ] **Step 5:** Borrar la rama de Neon: `neonctl branches delete test-propuestas --project-id tiny-truth-21479788`.

PR, fusión y despliegue a producción (las tablas se crean al arrancar) requieren el visto bueno del usuario.
