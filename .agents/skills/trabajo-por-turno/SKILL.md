---
name: trabajo-por-turno
description: Protocolo sincronizado de inicio, trabajo paralelo y cierre de sesión por turnos entre los 3 entornos de OdontoSaludLV 4.0 (ryzen7 Laptop, ryzen5 PC Potente y nube Teléfono/Web). Úsalo siempre que el usuario diga "inicia sesión de trabajo", "cierre de sesión de trabajo", "retoma el proyecto", "toma el turno" o pida evitar solapamientos entre equipos.
---

# Protocolo de Trabajo por Turno — 3 Entornos (`ryzen7` | `ryzen5` | `nube`)

Este protocolo evita solapamientos, sobrescrituras silenciosas y pérdida de contexto entre los tres entornos de trabajo del proyecto **OdontoSaludLV 4.0**:

| ID de entorno | Equipo | Sistema |
| :--- | :--- | :--- |
| `ryzen7` | Laptop | Windows local |
| `ryzen5` | PC Potente | Windows local |
| `nube` | Teléfono / Web remota (`☁`) | VM Linux remota |

---

## 1. Detección Automática del Entorno

1. **En Linux remoto (VM en la nube):** si no existe `COMPUTERNAME` o el usuario es `antigravity`, identificar como **`nube`** (`☁ Nube / Teléfono`).
2. **En Windows:** leer `$env:COMPUTERNAME`:
   - Si contiene `RYZEN7` → **`ryzen7`** (`💻 Laptop Ryzen7`).
   - Si contiene `RYZEN5` → **`ryzen5`** (`🖥️ PC Ryzen5`).
   - Si el hostname es distinto, pedir confirmación al usuario una sola vez antes de escribir el bloqueo.

---

## 2. Al Iniciar Sesión (“inicia sesión de trabajo”)

1. Verificar estado local **antes** de sincronizar:
   ```bash
   git status -sb
   ```
   - Si existen cambios locales sin commitear, **no ejecutar `git pull` destructivo**; advertir al usuario y preguntar si se hace stash/commit primero.
2. Traer cambios remotos:
   ```bash
   git fetch origin && git pull --rebase origin main
   ```
3. Leer el encabezado **`estado_sesion`** de `HANDOFF.md`:
   ```yaml
   estado_sesion: libre          # libre | en_curso
   entorno_activo: ninguno       # ryzen7 | ryzen5 | nube | ninguno
   rama_activa: main
   ultimo_commit: <hash>
   actualizado_utc: <ISO-8601>
   ```
4. **Regla anti-solapamiento:**
   - Si `estado_sesion: en_curso` y `entorno_activo` es **otro** de los 3 entornos:
     - **DETENERSE antes de editar `main`.**
     - Advertir claramente qué entorno dejó la sesión abierta y desde qué hora (`actualizado_utc`).
     - Ofrecer 3 opciones al usuario:
       1. Continuar en el equipo dueño del turno.
       2. Tomar el turno en este entorno (solo si confirma que el otro ya no está editando).
       3. Trabajar en **rama aislada** (`wip/<entorno>-<YYYYMMDD>-<tema>`) para trabajo paralelo seguro.
   - Si `estado_sesion: libre` (o el mismo entorno): continuar con la notificación estándar de inicio.
5. **Notificación estándar de inicio de turno:**
   - Entorno detectado (`ryzen7` / `ryzen5` / `nube`).
   - Rama y commit `HEAD` sincronizados con `origin/main`.
   - Estado de salud de producción (solo lectura, si hay red): `https://app.odontosaludlv.com` y `POST /api/webhooks/telegram` (`HTTP 401` esperado sin firma).
   - Lista exacta de pendientes desde `HANDOFF.md`.

> Nota: no es necesario hacer commit inmediato solo para cambiar `estado_sesion` a `en_curso` si el usuario únicamente está consultando. Si se inicia edición real sobre `main` y se coordina entre equipos, puede registrarse el turno antes de cambios grandes.

---

## 3. Regla para Trabajo Paralelo (2 o 3 Equipos a la Vez)

- **Solo un entorno puede escribir directamente en `main` a la vez.**
- Cualquier otro entorno trabajando en paralelo **debe crear su propia rama**:
  - `wip/ryzen7-<tema>`
  - `wip/ryzen5-<tema>`
  - `wip/nube-<tema>`
- Al finalizar, cada rama se sube con `git push -u origin <rama>` y se integra a `main` mediante Pull Request o merge revisado.

---

## 4. Al Cerrar Sesión (“cierre de sesión de trabajo”)

1. Si hubo cambios de código, ejecutar la verificación obligatoria:
   - `npx tsc --noEmit`
   - `npx vitest run`
   - `npm run build`
2. Verificar que **no** se incluyan secretos, `.dev.vars`, `.backup.env` ni archivos temporales (`git status -s`).
3. Actualizar `HANDOFF.md`:
   - Colocar en el encabezado:
     - `estado_sesion: libre`
     - `entorno_activo: ninguno`
     - `rama_activa: main` (o la rama actual si es trabajo paralelo)
     - `ultimo_commit`: hash corto actualizado
     - `actualizado_utc`: marca UTC actual
   - Resumir lo completado y verificado.
   - Dejar el **exacto Paso 1** para el próximo turno.
4. Confirmar y subir cambios:
   - `git add <archivos específicos>`
   - `git commit -m "..."`
   - `git push origin <rama>`
5. Presentar notificación de cierre confirmando: entorno que entrega, commit/rama en GitHub, estado de pruebas/producción y que `estado_sesion` quedó **`libre`**.
