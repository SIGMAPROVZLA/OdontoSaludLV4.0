# HANDOFF — OdontoSaludLV 4.0

- **Fecha:** 2026-12-09 (Cierre Bloque Productividad + Ficha/Higienistas + Blindaje `#reserva`)
- **Equipo de origen:** `RYZEN7`
- **Rama activa:** `main` (sincronizada con `origin/main` en `https://github.com/SIGMAPROVZLA/OdontoSaludLV4.0.git`)

---

## 1. Objetivo Actual & Qué Quedó Completado/Verificado

Se consolidaron los bloques previos **Fase 0 + Bloques A, B y C + OCR de 2 Capas** y además los módulos recién verificados:

- **Rediseño "Resumen de Productividad" (`OdontologaPerformanceCard.tsx` + `PulsoPerformanceMotionDial.tsx`):**
  - Tarjetas clínicas visuales compactas con métricas bimonetarias superpuestas (USD / Bs BCV) para Facturación, Honorarios y Dividendos Netos.
- **Ficha Clínica & Data Higienistas (`OdontogramView.tsx`, `ControlDataView.tsx`, `src/types/clinical.ts`, `src/server/index.ts`):**
  - Opción `"Sin Asistente"` en tarjeta Higienista; botón desacoplado `"Guardar Consulta"` que lanza ventana flotante `"Conclusión de Consulta"` con `"Modificar Consulta"` y `"Confirmar Consulta"`.
  - Formulario de Higienistas en Data con `"Todos los Odontólogos"`, `"Todos los Boxes"` (`0`) y campo `email` persistido en D1.
- **Blindaje del Portal Público `#reserva` (`App.tsx`, `BookingFlow.tsx`, `PortalReservaAdminCard.tsx`, `src/server/index.ts`):**
  - Generación **QR 100% SVG local** (`src/utils/qrSvg.ts`, `src/components/common/QrCodeSvg.tsx`), eliminando fuga de PII clínica hacia `api.qrserver.com`.
  - Enmascaramiento automático de PII en `GET /api/pacientes/cedula/:cedula` para consultas sin JWT (`masked: true`), inmutabilidad de fichas existentes para anónimos, rate limits KV en `GET`/`POST` públicos, tope de 3 citas pendientes y validación invisible anti-bot (honeypot `_hpWebsite` + `_formStartedAt` sin CAPTCHA).
  - Aislamiento completo de navegación en `#reserva` (oculta `DesktopSidebar`, desmonta `VictoriaAssistantModal`, evita retorno al Login en salida anónima) y atajos URL (`?sede=`, `?trat=`, `?src=`).
  - Subdominio canónico configurado en `src/utils/publicPortalUrl.ts` (`https://citas.odontosaludlv.com`) + proxy Pages Functions listo (`functions/api/[[path]].ts`) y CORS actualizado para `odontosaludlv.com` y `*.odontosaludlv.com`.

### Verificación Observada
- `npm run lint` (`tsc --noEmit`): exit `0`
- `npm test` (`vitest run`): **2/2 archivos, 22/22 pruebas aprobadas**
- `npm run build` (`tsc && vite build`): exit `0` (102 módulos en `9.23s`)

---

## 2. Archivos Clave Modificados / Nuevos

- `src/server/index.ts`, `src/services/api.ts`, `src/types/clinical.ts`, `functions/api/[[path]].ts`
- `src/utils/qrSvg.ts`, `src/utils/publicPortalUrl.ts`, `src/components/common/QrCodeSvg.tsx`
- `src/App.tsx`, `src/components/booking/BookingFlow.tsx`, `src/components/dashboard/*`, `src/components/odontogram/OdontogramView.tsx`, `src/components/data/ControlDataView.tsx`
- `tests/core-utils-and-api.test.ts`, `tests/phase0-security-and-finance.test.ts`

---

## 3. Notas Operativas del Entorno (Para el Agente en el Próximo Turno)

1. La sincronización Git (`git fetch`, `git pull --rebase origin main`, ajustes `--local` de rebase/autostash y `npm install` ante cambios en `package-lock.json`) **la ejecuta automáticamente el agente** al recibir `"Inicio de sesión trabajo"` (`turno-trabajo/SKILL.md`), sin requerir pasos manuales del usuario.
2. `npm run dev:server` ejecuta `wrangler dev src/server/index.ts --port 8787 --local`: en desarrollo local sin token remoto, Capa 2 retorna `AI_UNAVAILABLE` limpiamente y Capa 1 sigue operando en el navegador.

---

## 4. Continuidad Funcional Sugerida (En Curso)

1. **Separación de Subdominios & Landing Page v2 (`LandingView.tsx`):**
   - `odontosaludlv.com`: Landing Page pública conectada en vivo con `#Data` (tarjetas desplegables de tratamientos con tarifas de `catalogo_tratamientos`, odontólogos con foto de `#Data` y matriz animada de horarios), sin BCV ni Rx/RVG.
   - `citas.odontosaludlv.com/#reserva`: Portal público de reservas de pacientes.
   - `app.odontosaludlv.com/#login`: Aplicación clínica interna y acceso del personal.
2. **Despliegue Cloudflare Planificado (Listo para Ejecución):**
   - Actualizar `wrangler.toml` (`DB: 72646ac9-76fb-49bc-a14a-ec31d60630dc`, `CACHE: 57264b1ca24e454c93967b0bb9c3e384`), crear R2 `odontosalud-radiografias`, desplegar `odontosalud-api` + migraciones D1 y publicar Pages en `odontosaludlv.com`, `citas.odontosaludlv.com` y `app.odontosaludlv.com`.
