# HANDOFF — OdontoSaludLV 4.0

- **Fecha de cierre:** 2026-12-10
- **Equipo de origen:** `DESKTOP-9EVGGH2` (consolidado desde sesión activa)
- **Rama activa:** `main` (sincronizada con `origin/main` en `https://github.com/SIGMAPROVZLA/OdontoSaludLV4.0.git`)

---

## 1. Qué Quedó Completado y Verificado en esta Sesión

### A. Landing Pública (`odontosaludlavictoria.com`) & SEO / PageSpeed
- **Mapa Google Business con Pin (`src/utils/publicPortalUrl.ts`, `src/components/landing/LandingView.tsx`):**
  - Shortlinks de `#Data` (`8UWpxQeaDif2vGGu5` y `nD8Q8uNAg2dx946s5`) resueltos a su `cid=` exacto de Google Business (`6186258510291259307` y `15520429294063616540`), con carga diferida bajo demanda (*"Cargar Mapa Interactivo"*) para evitar ~4 MB en el render inicial.
- **Horarios de Odontólogas y Contraste WCAG AA (`LandingView.tsx`, `src/hooks/useOdontologos.ts`):**
  - Sincronizados con D1 (`no-store`), mostrando días completos (`LUN`–`SÁB`), rango horario real por turno/sede, contraste corregido (`text-slate-600`, `bg-emerald-700`) y eliminada URL 404 de Unsplash.
- **SEO, Bot Fight Mode y Descubrimiento Agéntico:**
  - Publicados `public/robots.txt`, `public/sitemap.xml`, `public/llms.txt`, `public/.well-known/ard.json` (`entries`), `public/_headers` (`Cache-Control` inmutable) y JSON-LD `Dentist` en `index.html`.
  - Fuentes de Google cargadas de forma asíncrona (`media="print" onload`) y `LandingView` importado de forma directa en `src/App.tsx` (manteniendo `lazy()` en módulos clínicos privados).
  - `Bot Fight Mode` activado en Cloudflare para `odontosaludlavictoria.com` (igual que `odontosaludlv.com`).
- **Telemetría Ligera sin PII (`POST /api/public/metrics`, `GET /api/superadmin/metrics`, `SuperAdminView.tsx`):**
  - Mide `LCP` y `CLS` nativos, clasifica tráfico (`human`, `verified_bot`, `automated_bot`) en KV (7 días) y los muestra en `#superadmin`.

### B. Portal de Citas `#reserva` (`citas.odontosaludlv.com`)
- Sincronización sin caché obsoleta (`Cache-Control: no-store` en `/api/public/reserva-catalogo` y `/api/config/sedes`).
- Tarjeta resumen completa de cita generada en Canvas cliente y exportable en **PNG** y **PDF** ([`src/utils/pdfFromJpeg.ts`](src/utils/pdfFromJpeg.ts)) con botones de **Compartir por WhatsApp (Imagen + PDF)**.
- Auditoría D1 remota confirmada: `pacientes` (4) y `citas` (4) con `foreign_keys = 1`, `0` huérfanas, `0` slots duplicados.

### C. Subdominio Clínico `app.odontosaludlv.com` & Seguridad Login
- Activado Cloudflare Pages `odontosalud-app` con dominio `app.odontosaludlv.com`, DNS CNAME, Service Binding `API` y Worker Route `app.odontosaludlv.com/api/*`.
- `<meta name="robots" content="noindex, nofollow">` dinámico en `app.odontosaludlv.com` y vistas privadas; enlace `Portal Clínico (App)` (`rel="nofollow"`) en footer de landing.
- **Hardening de Login (`LoginView.tsx`, `src/server/index.ts`):**
  - Revocado Acceso Rápido y directorio público `/api/auth/profiles` (ahora requiere JWT `superadmin`/`directora_clinica` → `401` anónimo).
  - Geocerca Venezuela (`cf-ipcountry === 'VE'` en producción), bloqueo KV tras 5 intentos fallidos (15 min), anti-enumeración y cabeceras HTTP seguras.
  - Retiradas todas las pistas visuales de seguridad y longitud de PIN en `LoginView.tsx`.
- **Pantalla de Carga (`src/App.tsx`):** `ViewFallback` actualizado con logo OdontoSalud y progreso `%`.

- **Landing (`LandingView.tsx`, `SedeContext.tsx`) & Precarga de Odontóloga (`BookingFlow.tsx`):**
  - Sincronizados los cambios en vivo de D1 remoto (`staff_odontologos` con fotos/horarios y `configuraciones_sedes` con URLs de redes) hacia D1 local.
  - Botones del hero actualizados a **`Agendar Cita Online`** (sin ciudad) y **`Chatea con nosotros`**.
  - Footer actualizado con **Instagram**, **Facebook** y **TikTok**, y retirado el enlace de Google Maps del pie de página.
  - Botones **`Agendar Cita`** de cada odontóloga ahora pasan `?doc=<id>` y `BookingFlow.tsx` precarga automáticamente a esa odontóloga en `#reserva`.
- **Verificación Local Observada:** `tsc` (`0`), `vitest` (`28/28`), `vite build` (`105` módulos en `9.16s`).
- **Despliegues Cloudflare:** `odontosalud-landing` (`ca1299c3`), `odontosalud-citas` (`12ff4224`), `odontosalud-app` (`odontosalud-app`), `odontosalud-api`.

---

## 2. Exacto Paso 1 Para el Próximo Turno
1. Ejecutar `git status -sb` y `git pull --rebase origin main`.
2. Iniciar sesión en `https://app.odontosaludlv.com/#login` (en D1 remoto `usr-1` sigue con `V-14.376.191` / `1911` y `usr-6` con `V-15.880.001` / `2026` hasta actualizarlos en SuperAdmin) y guardar las fotos/horarios definitivos en `#Data` para persistirlos en D1 remoto.
