# HANDOFF — OdontoSaludLV 4.0

- **Fecha de cierre:** 2026-12-23
- **Equipo de origen:** `RYZEN7`
- **Rama activa:** `main` (sincronizada con `origin/main` en `https://github.com/SIGMAPROVZLA/OdontoSaludLV4.0.git`, último commit de código `b6b9e20`)

---

## 1. Qué Quedó Completado y Verificado en Producción

### A. Auditoría de Seguridad & Privacidad (Olas 1, 2 y Auto-Logout)
- **Eliminación de credenciales y PII hardcodeadas:** Removidos `seedUsers` (7 cuentas + PINs en claro), auto-recreación de `usr-7`, PII de `sanearBaseDeDatos`, `INITIAL_PACIENTES_FALLBACK` y `AVATAR_FALLBACK_BY_CEDULA`. Bootstrap opcional solo desde secretos de entorno (`BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PIN`).
- **Criptografía & CORS:** `JWT_SECRET` *fail-closed* (`>= 24` chars) en producción, soporte separado de `R2_SIGNING_SECRET`, CORS acotado a `*.odontosalud-app.pages.dev` (y `localhost` bloqueado en prod), revocación inmediata en KV (`user_revoked_before:{userId}`) y **auto-logout por inactividad (25 min)** en `src/App.tsx`.
- **RBAC, Minimización PII & Auditoría:** Guardas `requireRoles` / `requireBillingAccess` en rutas clínicas, financieras, `edge-health`, `control-data` y prefijos R2; `GET /api/pacientes/cedula/:cedula` (anónima) sin patología/nacimiento/avatar; `autoregistro` anónimo sin sobrescritura de `avatar_url`; política de claves `>= 8` (Admin/Directora) / `>= 6` (otros roles); `GEO_BLOCK_LOGIN` corregido con `registrarAuditoria(...)`; `POST /api/public/confirmar-cita` habilitada como ruta pública.
- **Cabeceras & Backups Cifrados:** `public/_headers` con `CSP`, `HSTS`, `X-Frame-Options`, `Referrer-Policy` y `Permissions-Policy`. Script `scripts/backup-to-gdrive.ps1` cifrado **AES-256-CBC + HMAC-SHA256 (PBKDF2 100k)** con credenciales/IDs en `.backup.env` (ignorado por Git) y limpieza garantizada de `%TEMP%`.

### B. Limpieza de Datos Semilla y Veracidad Real D1
- **Backend + Frontend sin datos inventados:** `GET /api/dashboard/pulse`, `GET /api/analytics/box-productivity`, `PulsoPerformanceMotionDial`, `OdontologaPerformanceCard`, `DashboardView`, `DesktopDashboardView`, `PulsoDetailModal` y `BoxProductivityDashboard` calculan 100% desde D1.
- **D1 como fuente única:** Eliminada mezcla/parpadeo de caché vieja de `localStorage` en `AgendaView`, `AppointmentCoordinationView` y `ControlDataView` (`pacientes` y `citas`). Badge fantasma `4` removido en `BottomNavigation`.
- **Purga en D1 local y remoto:** Eliminados `tr-1..3`, `pac-carlos`, `pac-patricia` y `pac-marcos` sin afectar los registros reales de producción (`19` pagos, `22` pacientes, `7` citas y `7` usuarios).
- **Vista Clínica `higienista`:** `PulsoPerformanceMotionDial` y `OdontologaPerformanceCard` no llaman `/api/pagos` sin permiso `cobros` (sin `403` en consola; muestra *“Vista Clínica (sin montos)”*).

### C. UX de Cobros, Gastos, Abono Parcial y Deudores
- **Muelita Glassmorphic (`ToothLoadingOverlay.tsx`):** Estados `loading`, `success` (**“¡Guardado completado!”**) y `error` conectados en Admin, Data (incluyendo Sedes), Gastos, Ficha/Odontograma, Agenda y Notificaciones.
- **Listas desplegables (`<select>`):** Centrado vertical global en `src/index.css`.
- **KPIs & Gráficos con Gastos (`BillingView.tsx`):** Nuevos KPIs **Gastos** y **Balance Neto**, selector **Métodos | Ing vs Gas** en el gráfico semicircular y barras pareadas Ingresos vs Gastos en últimos 7 días.
- **Abono Parcial & Pacientes Deudores:** Campo **Costo Total del Tratamiento (USD)** con medición de deuda en vivo; `POST /api/cobros/xpress` registra estado `aprobado_parcial` real; nuevo endpoint `GET /api/presupuestos/:id/pagos` (sin tope global de 300 pagos); tarjeta de **Pacientes Deudores** con `sort` inmutable, historial por fecha/hora, imagen PNG (`receiptImageGenerator.ts`) y botones **Compartir App**, **WhatsApp Directo** y **Abonar / Liquidar**.

### D. Verificación y Despliegue
- `npx tsc --noEmit`: `0` errores • `npx vitest run`: **29/29** aprobadas • `npm run build`: `112` módulos en `9.25s`.
- Worker `odontosalud-api` desplegado (`edc160cb-a4ee-4082-b34a-9c9fe0092f5f`) y Pages `odontosalud-app` desplegado (`https://e9addaa2.odontosalud-app.pages.dev` / `https://app.odontosaludlv.com`).
- Commits subidos a `origin/main`: `de76f9f` y `b6b9e20`.
- Emuladores locales Vite (`3000`) y Wrangler (`8787`) detenidos al cierre. Respaldo automático cada 12h (`task-905`) permanece activo.

---

## 2. Exacto Paso 1 Para el Próximo Turno
1. Ejecutar `git status -sb` y `git pull --rebase origin main`.
2. **Próxima mejora solicitada (Vista Cobros):** Agregar una **ventana flotante con el resumen de Cierre Total y Cierre Parcial** que incluya botones para **Compartir** y **Descargar en formato imagen (PNG de alta calidad)**, reutilizando la arquitectura de `src/utils/receiptImageGenerator.ts`.
3. **Acciones operativas recomendadas:** rotar las claves de los 7 usuarios activos en producción desde **Admin** (mín. 8 caracteres para Admin/Directora y 6+ para otros roles), revisar si se mantiene o desactiva `usr-7`, y verificar en `https://app.odontosaludlv.com` el escaneo OCR con la nueva `Content-Security-Policy`.
4. **Nota local:** El registro de prueba `PRE-DEMO-ABONO` (`pac-demo-deudor`) existe **solo en D1 local** (no en producción) y puede eliminarse cuando ya no se necesite para pruebas.
5. **Fase 3 (Facturación Legal SENIAT):** en espera de documentación oficial de la Imprenta Digital.
