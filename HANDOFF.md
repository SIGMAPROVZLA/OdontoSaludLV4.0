# HANDOFF — OdontoSaludLV 4.0

- **Fecha de cierre:** 2026-12-11
- **Equipo de origen:** `RYZEN-9600X`
- **Rama activa:** `main` (sincronizada con `origin/main` en `https://github.com/SIGMAPROVZLA/OdontoSaludLV4.0.git`)

---

## 1. Objetivo Actual y Qué Quedó Completado/Verificado

### A. Rendimiento, Deduplicación API y Estabilidad (`#Data`, `#Agenda`, `#Inicio`)
- **Deduplicación en vuelo + caché corta en memoria (`src/services/api.ts`):**
  - `ApiClient.getControlData` (TTL `10s`) y `ApiClient.getDashboardPulse` (TTL `5s`) ahora coalescen llamadas simultáneas en una sola petición HTTP e invalidan caché automáticamente en mutaciones (`crearCita`, `eliminarCita`, `guardar*`/`eliminar*`, `registrarCobroXpress`).
  - Reducción verificada en producción (`app.odontosaludlv.com`): `/api/control-data` pasó de `11` llamadas a `1` y `/api/dashboard/pulse` de `3` a `1`.
- **Corrección de bucle infinito en `#Data` (`src/components/data/ControlDataView.tsx`):**
  - Etiquetado de `odontosalud_data_updated` con `source: 'control-data'` para evitar auto-re-disparos en `handleDataUpdated` que congelaban/cerraban la vista.
- **Botón `Nueva Cita` y orden de `Agenda` (`DashboardView.tsx`, `DesktopTopBar.tsx`, `AgendaView.tsx`, `App.tsx`):**
  - Botones `Nueva Cita` / `+ Cita Nueva` apuntan directamente a `https://citas.odontosaludlv.com/#reserva?sede=...&src=app`.
  - `#reserva` en `app.odontosaludlv.com` redirige automáticamente a `citas.odontosaludlv.com`.
  - `AgendaView.tsx` ordena citas por fecha descendente (próximas/recientes arriba) y hora ascendente dentro del mismo día.

### B. Portal de Citas `#reserva` (`citas.odontosaludlv.com`)
- **Redirección al cerrar (`BookingFlow.tsx`, `publicPortalUrl.ts`):** Al cerrar el comprobante QR envía a la landing (`https://odontosaludlv.com` o `#landing`).
- **Overlay glassmorphic con muelita infantil animada (`ToothLoadingOverlay.tsx`, `index.css`):** Latencia fija mínima de `2000 ms` al confirmar cita y al pulsar `Guardar` en el comprobante.
- **Marquesina pie de página:** Redes sociales dinámicas (`Instagram`, `Facebook`, `TikTok`, `WhatsApp`) según sede activa.

### C. Punto de Venta (`Cobro en Recepción`) + `Cobranza Xpress` + OCR (`BillingView.tsx`, `src/server/index.ts`)
- Renombrado a **`Cobros en Recepción`** / **`Registrar Cobro en Recepción`**.
- **Switch Verde/Rojo (`Cobranza Xpress: ACTIVO / APAGADO`):** Despliega registro rápido (`Nombre y Apellido`, `Nro. de Cédula`, `Tratamiento`) con captura silenciosa de fecha/hora ISO, autocompletado de referencia/monto USD/método desde OCR (2 capas) y endpoint atómico **`POST /api/cobros/xpress`** (`env.DB.batch([...])` + sellado SHA-256 + anti-duplicados + badge `Xpress`).

### D. Triaje / Matriz Horaria y Confirmación Semi-Automática (`ClinicalScheduleMatrix.tsx`, `AppointmentCoordinationView.tsx`, `ConfirmarCitaPublicView.tsx`)
- **Grilla responsiva:** `table-fixed` y `overflow-x-hidden` sin recorte horizontal en móvil; botones con `flex-wrap`.
- **Objetos Flotantes • Cola por Ubicar:** Grilla responsiva (`grid-cols-1 sm:grid-cols-2 lg:grid-cols-3`), filtros **`Hoy` | `Mañana` | `Semana` | `Todas`**, badge de **sede** y color por estado (**Verde** Citado, **Azul** WhatsApp Env., **Ámbar** Por Confirmar, **Rojo** Urgencia).
- **Persistencia real al ubicar en horario:** `handleAsignarCitaAHora` sincroniza `fechaIso`/`fechaTexto` con el filtro activo, persiste `fechaCita` en D1 y evita recargas en carrera.
- **Confirmación por enlace `#confirmar` + Notificación (`POST /api/public/confirmar-cita`, `TasaCambioContext.tsx`):** WhatsApp envía `https://app.odontosaludlv.com/#confirmar?id=...&p=...`; al confirmar, pasa la cita a `confirmada` en D1, registra auditoría y notifica en la campanita del perfil (`odontosalud_cita_confirmada`).

### E. Higiene de Datos Semilla y Despliegues
- Eliminados registros semilla ficticios de `AppointmentCoordinationView.tsx`, `api.ts` y de **D1 local y remoto (`odontosalud-db`)** (`pac-carlos`, `pac-patricia`, `pac-marcos`, `cita-1..3`, `pre-carlos-01`, `pre-patricia-01`).
- **Verificación Local:** `npx tsc --noEmit` (`0`), `npx vitest run` (**28/28**), `npm run build` (`107` módulos en `2.00s`).
- **Despliegues Cloudflare:** `odontosalud-api` (`e96b1e05`), `odontosalud-app` (`07731479`), `odontosalud-citas` (`059ac13d`).

---

## 2. Exacto Paso 1 Para el Próximo Turno
1. Ejecutar `git status -sb` y `git pull --rebase origin main`.
2. Probar en vivo en `https://app.odontosaludlv.com`:
   - **Triaje:** Ubicación de Objetos Flotantes (filtros `Hoy`/`Mañana`/`Semana`), envío de enlace `#confirmar` por WhatsApp y recepción de notificación en la campanita al confirmar.
   - **Cobros en Recepción:** Activar switch verde `Cobranza Xpress` y validar un cobro rápido con OCR de comprobante.
3. Si todo está conforme tras las pruebas en vivo, continuar con el siguiente hito funcional.
