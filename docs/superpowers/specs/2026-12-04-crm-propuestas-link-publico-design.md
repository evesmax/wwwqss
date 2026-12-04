# CRM: propuestas por oportunidad con link público versionado

Fecha: 2026-12-04 · Estado: pendiente de aprobación

## Intención

Por cada cliente del CRM, subir propuestas (HTML o PDF) dentro de sus oportunidades y compartirlas
con un link alojado en qsoftwaresolutions.com. Quien tenga el link la ve sin iniciar sesión. Hoy las
propuestas se publican a mano como archivos del sitio (`client/public/autoos-propuesta.html`,
`client/public/clientes/cetis14/`), lo que exige un despliegue por cada una.

## Objetivos

- Subir HTML o PDF desde una oportunidad.
- Varias propuestas (opciones) por oportunidad, cada una con historial de versiones.
- Un link fijo por propuesta que muestra la versión vigente, y un link propio por cada versión.
- Ver en la ficha de cada cliente todas sus propuestas, agrupadas por oportunidad.

## No objetivos

- ZIP o HTML con carpetas de recursos: cada propuesta es un solo archivo.
- Contraseña, caducidad automática, firma o aceptación en línea.
- Estadísticas de apertura.
- Envío por correo o WhatsApp desde el módulo (se copia el link).
- Migrar las propuestas ya publicadas como archivos estáticos; siguen igual.

## Anti-objetivos

- Que un HTML subido pueda actuar con la sesión de un usuario del admin.
- Que se pueda adivinar o listar el link de una propuesta.
- Que subir una versión nueva altere o borre una versión anterior.

## Restricciones

- App actual: React + wouter, Express, Drizzle, Neon; Cloud Run con 512 MiB y una instancia.
- El DDL es idempotente al arrancar (como `server/serviceDesk/migrate.ts`), no `drizzle-kit push`.
- Las pruebas con base de datos solo en una rama desechable de Neon, nunca en producción.

## Enfoques considerados

- **A. Archivo en Neon (`bytea`), servido por la misma app. Elegido.** Sin infraestructura nueva;
  límite de 10 MB por archivo (la propuesta más pesada hoy mide 3.5 MB).
- **B. Google Cloud Storage.** Admite archivos grandes, pero pide bucket, permisos y entorno local.
  Se puede migrar después sin cambiar los links.
- **Descartado:** archivos en el repositorio (requiere despliegue por propuesta).

## Decisiones acordadas

- Link fijo = versión vigente; además un link por versión, cada uno con su propio código aleatorio:
  `https://qsoftwaresolutions.com/p/<código>`. Quien recibe un link no puede deducir los demás: el fijo
  muestra solo la vigente y el de versión solo esa versión. Se descartó `/p/<código>/v/<n>` porque
  dejaba ver todo el historial cambiando el número.
- Almacenamiento: enfoque A, 10 MB.
- El HTML se muestra aislado; sus scripts funcionan, pero no puede guardar datos en el navegador.

## Diseño

Lo que sigue son propuestas del redactor, corregibles al aprobar.

### Datos

`propuestas`: id, oportunidad_id (FK, borrado en cascada), titulo, token (único, 24 bytes
aleatorios en base64url), activa, creada_por, created_at.

`propuesta_versiones`: id, propuesta_id (FK, cascada), numero (único por propuesta, desde 1; solo se
ve en el admin), token (único, mismo formato; no se repite con los de `propuestas`), filename,
mime, size, data (`bytea`), nota (interna), retirada, creada_por, created_at.

El cliente se deduce de la oportunidad; no se duplica.

### Comportamiento

- Crear una propuesta pide título y archivo; queda activa con su versión 1.
- Subir versión nueva: pasa a ser la vigente de inmediato. Puede ser HTML o PDF aunque la anterior
  fuera de otro tipo.
- El archivo de una versión no se edita ni se borra. Se puede **retirar** (y restaurar): su link deja
  de funcionar y la vigente es la de mayor número no retirada.
- **Desactivar** una propuesta apaga todos sus links; reactivarla los restablece. No se cambia el token.
- Eliminar una propuesta o su oportunidad la borra con sus versiones; la confirmación avisa que los
  links dejarán de funcionar.
- Permisos: cualquier usuario autenticado del admin, igual que el Pipeline hoy.
- Crear, subir, retirar, desactivar y eliminar quedan en la bitácora de auditoría existente.

### Pantallas

Detalle de oportunidad (Pipeline), sección nueva:

```
Propuestas                                      [+ Nueva propuesta]
Opción A – Licencia anual            Activa   [Copiar link] [Ver] [Subir versión] [⋯]
  v2  vigente   propuesta.html  120 KB  04/12  Eva     [Copiar link] [Ver] [Retirar]
  v1            propuesta.pdf   900 KB  01/12  Eva     [Copiar link] [Ver] [Retirar]
Opción B – Pago mensual              Desactivada      [⋯]
```

Ficha del cliente, página nueva `/admin/catalogs/clientes/:id`, a la que se llega desde la lista de
clientes: datos básicos de solo lectura y sus propuestas agrupadas por oportunidad, con las mismas
acciones. Para subir se elige la oportunidad; si el cliente no tiene, se indica crearla en el Pipeline.

La sección de propuestas es un solo componente usado en ambas pantallas.

### API (requiere sesión)

Listar por oportunidad y por cliente; crear propuesta; subir versión (cuerpo binario, como los adjuntos
de soporte); retirar/restaurar versión; activar/desactivar y renombrar; eliminar. Los listados nunca
devuelven `data`.

### Vista pública

- Ruta de servidor `GET /p/:token`, registrada antes del catch-all del SPA. El código puede ser el de
  una propuesta (entrega la vigente) o el de una versión (entrega solo esa).
- Entregan el archivo directo, sin marco ni chat del sitio.
- Token inexistente, propuesta desactivada o versión retirada: misma página 404 simple.
- Cabeceras comunes: `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`,
  `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`.
- HTML: `Content-Security-Policy: sandbox allow-scripts allow-popups
  allow-popups-to-escape-sandbox allow-modals allow-downloads` (sin `allow-same-origin` ni
  `allow-forms`).
- PDF: `Content-Disposition: inline`, sin `sandbox` (rompe el visor del navegador).
- El link copiado usa `PUBLIC_BASE_URL`; si falta, el origen actual.

### Validación

Solo `.html`/`.htm` y `.pdf`, de 1 byte a 10 MB; el PDF debe empezar con `%PDF-`. El tipo con el que se
sirve lo fija el servidor. Los errores se muestran en español junto al formulario. La lista de tipos de
adjuntos de soporte no cambia.

### Pruebas

Unitarias: validación, token, elección de versión vigente. Con base de datos (rama de Neon): ciclo
subir → ver público → nueva versión (cada link entrega lo suyo) → retirar → desactivar, cabeceras, y que la API exija sesión.
Verificación en navegador: HTML y PDF reales, y que el HTML no pueda leer `/api/auth/me`.

## A criterio del implementador

Nombres de archivos y componentes, estilo visual (seguir el del admin) y forma exacta de los endpoints.
