# Consola de instancias (etapa 1: QNexusControl)

## Intención
Desde el admin de wwwqss, QSS necesita:
1. Ver las empresas (tenants) de sus productos y sus usuarios, incluyendo quién entra a varias.
2. Ayudar a quien olvidó su contraseña.
3. Saber, por las operaciones de cada empresa, si está usando el sistema.

## Objetivos
- Pantalla "Instancias" en el admin, con QNexusControl como primer producto.
- Un contrato de API que los demás productos puedan copiar sin cambiar la pantalla.
- Reset por enlace de un solo uso: el usuario pone su contraseña.
- Registro de quién generó cada reset, en ambos sistemas.

## No objetivos (etapa 1)
- QPulseMES, QCampusOne, QNexusApp e Inventia (etapas siguientes).
- "Olvidé mi contraseña" de autoservicio en el login de QNexusControl.
- Cerrar sesiones web abiertas al cambiar la contraseña (duran hasta 7 días). Un reset no expulsa a quien ya entró por web; las conexiones de agentes (MCP) sí se revocan.
- Crear, editar, borrar o desactivar usuarios o empresas; entrar como otro usuario.
- Sincronizar con las "Instancias" del Catálogo de soporte. La lista viene en vivo del producto.
- Ver datos de negocio de las empresas. Solo conteos y fechas.

## Anti-objetivos
- Que wwwqss tenga acceso a la base de datos de un producto.
- Que alguien de QSS tenga que conocer o dictar una contraseña.
- Que una llave filtrada permita tomar la cuenta de un administrador de plataforma.

## Enfoques considerados
1. **API de administración en cada producto (elegido).** El producto aplica sus reglas y audita. Cuesta programar en cada repositorio.
2. **Conexión directa a las bases.** Rápida, pero se rompe al cambiar tablas, se salta las reglas y concentra el acceso a todos los clientes en wwwqss.
3. **Mixto** (leer directo, reset por API). Sigue atado a las tablas y obliga a tocar cada producto igualmente.

Se eligió el 1 porque se cambian contraseñas de clientes y eso debe hacerlo el dueño de esos usuarios.

## La pantalla (wwwqss)
Menú "Instancias" (`/admin/soporte/instancias`), visible y permitida solo para el rol `owner` del Service Desk, validado en el servidor.

```
Producto: [QNexusControl]

Empresas
 Empresa     Usuarios  Último inicio de sesión  Operaciones 7d / 30d  Uso
 Empresa A      12     hoy                          84 / 310          En uso
 Empresa B       4     hace 41 días                  0 / 0            Sin uso

Usuarios  [buscar por nombre, correo o empresa]  [ ] solo con varias empresas
 Persona        Correo    Empresas               Último inicio
 Ana López      ana@…     Empresa A, Empresa B   ayer          [Restablecer]
```

- **Persona** = mismo correo sin distinguir mayúsculas, dentro de un producto.
- Al abrir una empresa: sus usuarios y, por tipo de operación, cuántas en 7 y 30 días y la fecha de la última.
- **Uso**: "En uso" si hubo al menos una operación en 7 días; "Poco uso" si no, pero hubo operación o inicio de sesión en 30 días; "Sin uso" en otro caso.
- "Último inicio de sesión" puede atrasarse respecto de la actividad real: la sesión web dura 7 días y el uso por agentes (MCP) no lo actualiza. La pantalla lo indica.
- Si el producto no responde, se muestra el error; nunca una lista vacía.

### Restablecer
1. Se elige en cuáles de las empresas de esa persona aplica (todas marcadas).
2. Se elige "Enviar por correo" (con el correo saliente de wwwqss) o "Copiar enlace" (para mandarlo por otro medio).
3. Se muestra hasta cuándo vale.

Riesgo aceptado: quien copia el enlace podría usarlo. Por eso cada generación queda auditada con su autor y el método.

## Contrato de la API (lo implementa cada producto)
Base `/api/platform-console`, autenticada con `Authorization: Bearer <llave>`.

| Método | Ruta | Devuelve |
|---|---|---|
| GET | `/tenants` | `[{ id, name, slug, active, createdAt, userCount, lastLoginAt, activity: [{ key, label, last7, last30, lastAt }] }]` |
| GET | `/users` | `[{ id, tenantId, email, name, role, lastLoginAt }]` |
| POST | `/users/reset-link` con `{ userIds: [] }` | `{ url, expiresAt, email }` |

- `activity` la define cada producto; la pantalla pinta lo que reciba.
- `reset-link` exige que todos los `userIds` tengan el mismo correo.
- El encabezado `X-Console-Actor` lleva el correo de quien actúa, para la auditoría del producto.
- Nunca se devuelven contraseñas, hashes ni tokens guardados.

## Cambios en QNexusControl (repo NexusTransporte)
- Las tres rutas de arriba. Llave en `PLATFORM_CONSOLE_KEY` (mínimo 32 caracteres, comparación en tiempo constante). Sin la variable, las rutas no existen (404).
- Operaciones que cuentan, por `created_at`: cotizaciones, órdenes de servicio, asignaciones, liquidaciones, facturas, cotizaciones y órdenes de renta, y órdenes de mantenimiento. La pantalla pinta las que la API mande, así que agregar otra no la cambia.
- El registro de una empresa nueva también guarda `lastLogin` (hoy no lo hace).
- Al usar un enlace de reset se revocan las conexiones de agentes (MCP) de ese usuario.
- `reset-link` responde error si `PLATFORM_ADMIN_EMAILS` está vacía.
- Usuarios operadores incluidos, identificados por su rol.
- **No se generan enlaces para correos de `PLATFORM_ADMIN_EMAILS`.**
- Migración nueva con los tokens (solo su hash, un solo uso, vence en 24 h; un enlace nuevo invalida los anteriores de esos usuarios) y la auditoría de la consola.
- Página pública `/restablecer#token=…` (el token va en el fragmento para que no quede en logs) y `POST /api/auth/reset-password` con límite de intentos. Contraseña mínima: la misma regla que ya usa el sistema.
- La URL del enlace usa `PUBLIC_APP_URL`; sin ella, `reset-link` responde error.

## Cambios en wwwqss
- Configuración por producto en variables de entorno: `CONSOLE_QNEXUSCONTROL_URL` y `CONSOLE_QNEXUSCONTROL_KEY`. La llave nunca llega al navegador.
- Rutas propias que consultan el producto (con tiempo límite) y la pantalla.
- Auditoría en `sd_audit_log`: actor, producto, correo afectado, empresas y método. Nunca el enlace.
- El correo lleva solo el enlace y su vigencia.

## Restricciones
- Fusionar a `main` en cualquiera de los dos repos despliega a producción. Se trabaja en ramas y no se fusiona sin visto bueno.
- Orden de salida: primero QNexusControl, luego wwwqss.
- La llave es un secreto de Secret Manager en ambos proyectos; no va en archivos, commits ni chat.
- Pruebas: wwwqss con Vitest (BD solo en una rama de Neon); NexusTransporte con scripts `check:*`, sin framework nuevo.

## Lo que decide quien construye
Nombres de archivos y tablas, forma de las consultas, componentes visuales y paginación.
