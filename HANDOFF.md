# HANDOFF — OdontoSaludLV 4.0

- **Fecha de cierre:** 2026-12-12
- **Equipo de origen:** `RYZEN-9600X`
- **Rama activa:** `main` (sincronizada con `origin/main` en `https://github.com/SIGMAPROVZLA/OdontoSaludLV4.0.git`)

---

## 1. Objetivo Actual y Qué Quedó Completado/Verificado

### A. Portal de Citas `#reserva` (`BookingFlow.tsx`, `publicPortalUrl.ts`)
- **Estandarización de verificación e historial (`#reserva`):**
  - La ventana de validación de identidad muestra la misma tarjeta protegida (*Identidad Protegida*) tanto en local como en producción (`citas.odontosaludlv.com`), sin diferencias por JWT local.
  - La ventana de confirmación final usa el modal flotante **`Resumen de tu Reserva`** (`showSummaryModal`) de producción en ambos entornos.
- **Cédula, foto por paciente y lectura completa (`BookingFlow.tsx`, `src/server/index.ts`):**
  - Selector de tipo de cédula (`V-`, `E-`, `J-`, `G-`) centrado y justificado (`w-16 text-center [text-align-last:center]`).
  - Foto de perfil vinculada al paciente (`pacientes.avatar_url` en D1), opcional y editable en Paso 5, sin bloquear avances ni borrar datos en consultas anónimas (`masked: true` conserva `avatarUrl`, `sexo`, `fechaNacimiento`, `condicionMedicaId`).
- **Fechas/horas disponibles reales y Semáforo Guía de Afluencia:**
  - `isSlotOccupied` bloquea horas pasadas del día actual (`America/Caracas` + 15 min) y avanza automáticamente al primer día/semana futuro con cupos libres.
  - Eliminada la simulación `[5, 3, 7, 2, 6, 4]` en `getSemana6Dias()` y `getDiasDelMes()`: calendario semanal/mensual y **Guía de Afluencia** (en **2 columnas**: conteo real a la izquierda y leyenda semáforo **Verde/Ámbar/Rojo** a la derecha) usan 100% citas reales de D1.
- **Enlaces locales vs producción (`publicPortalUrl.ts`, `DashboardView.tsx`, `DesktopTopBar.tsx`):**
  - `Nueva Cita` / `+ Cita Nueva` ya no preseleccionan sede (`?src=app`) y usan `window.location.origin` en local (`http://localhost:3000/#reserva?src=app`) y `https://citas.odontosaludlv.com/#reserva?src=app` en producción.

### B. Vista `#Data` — Foto de Perfil de Pacientes (`ControlDataView.tsx`, `src/server/index.ts`)
- Agregado campo de subida/edición/preview de **Foto de Perfil del Paciente** en `#Data` (`compressImage`) conectado a `pacientes.avatar_url` en `POST /api/control-data/pacientes` y `POST /api/public/pacientes/autoregistro`.
- D1 local (`.wrangler/state/v3/d1`) sincronizado 1:1 con `odontosalud-db` remoto.

### C. Verificación Local y Despliegues Cloudflare
- `npx tsc --noEmit`: `0` errores.
- `npx vitest run`: **28/28** pruebas aprobadas.
- `npm run build`: `108` módulos compilados (`2.24s`).
- Desplegados en Cloudflare: `odontosalud-api` (`a2539081`), `odontosalud-app`, `odontosalud-citas`.

---

## 2. Exacto Paso 1 Para el Próximo Turno
1. Ejecutar `git status -sb` y `git pull --rebase origin main`.
2. Verificar en vivo en `https://citas.odontosaludlv.com/#reserva` el modal flotante **`Resumen de tu Reserva`** y en `https://app.odontosaludlv.com/#Data` la carga/edición de fotos de perfil de pacientes.
