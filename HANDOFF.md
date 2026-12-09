# HANDOFF — OdontoSaludLV 4.0

- **Fecha de cierre:** 2026-12-09
- **Equipo de origen:** `RYZEN7`
- **Rama activa:** `main` (sincronizada con `origin/main` en `https://github.com/SIGMAPROVZLA/OdontoSaludLV4.0.git`)
- **Último commit de código previo al handoff:** `a70b84d`

---

## 1. Qué Quedó Completado y Verificado en Producción

### A. Landing Page v2 (`src/components/landing/LandingView.tsx`)
- Rediseño institucional sin tasa BCV, sin menciones a Rx/RVG y sin enlace público `Acceso Clínico`.
- Tarjetas de tratamientos desplegables (acordeón) conectadas en vivo con `#Data` (`catalogo_tratamientos`).
- Tarjetas y horarios semanales animados de odontólogos sincronizados con `#Data` (`staff_odontologos`) y firma R2.
- Direcciones y mapas Google Maps dinámicos conectados con `#Data` (`configuraciones_sedes`) en `resolveGoogleMapsExternalUrl` y `resolveGoogleMapsEmbedUrl`.

### B. Portal de Citas `#reserva` (`src/components/booking/BookingFlow.tsx`)
- Corregido bucle infinito cada `700 ms` en la validación automática por cédula (`useEffect`), dejando registro fluido de pacientes nuevos directamente desde `#reserva` hacia D1 (incluyendo correo y manejo limpio de errores).
- QR 100% SVG local (`QrCodeSvg.tsx`), enmascaramiento de PII para consultas sin JWT, rate limit en KV y protección invisible anti-bot.

### C. Consistencia de WhatsApp, Sedes y `#Data` (Último ajuste `a70b84d`)
- **`SedeContext.tsx` (`SEDES_DEFAULT`):** Alineadas direcciones, enlaces de Google Maps y WhatsApp oficial `@OdontoSalud_LV` (`+58 412-8365687`) en ambas sedes (La Victoria y Colonia Tovar).
- **`BookingFlow.tsx`:** Reemplazadas las lecturas estáticas de `SEDES_DISPONIBLES` por `sedesDisponibles` en vivo desde `useSede()` mediante `getSedeInfo`.
- **`PortalReservaAdminCard.tsx`:** Plantillas de difusión WhatsApp sincronizadas en vivo con `#Data` (`nombre`, `direccion`, `whatsapp`), manteniendo `https://citas.odontosaludlv.com/#reserva?...&src=wa` por defecto y mostrando alerta visual si se activa `Modo Pruebas LAN`.
- **`LandingView.tsx`:** Botón WhatsApp actualizado para solicitar orientación directa o disponibilidad en la sede seleccionada (`+58 412-8365687`) sin contradecir el botón principal **Agendar Cita Online**.

### D. Infraestructura Activa en Cloudflare (Desplegada y Verificada)
- **Worker API (`odontosalud-api`):** `https://odontosalud-api.raymondsigmapro.workers.dev` (D1 `odontosalud-db` `72646ac9-76fb-49bc-a14a-ec31d60630dc`, KV `CACHE` `57264b1ca24e454c93967b0bb9c3e384`, R2 `odontosalud-radiografias`, `[ai]` y `JWT_SECRET`).
- **Cloudflare Pages:**
  - `odontosalud-landing`: `https://930cc7c7.odontosalud-landing.pages.dev` (`https://odontosaludlavictoria.com` respondió `HTTP 200`; `odontosaludlv.com` redirige actualmente a `odontosaludlavictoria.com`).
  - `odontosalud-citas`: `https://b3dfffa9.odontosalud-citas.pages.dev` (`https://citas.odontosaludlv.com` respondió `HTTP 200`).
- **Pendiente diferido por decisión del usuario:** Publicar `app.odontosaludlv.com` para el sistema clínico interno (`Dashboard`, `Ficha`, `Agenda`, `Cobros`, `Data`, `SuperAdmin`) cuando se autorice.

### Verificación Local Observada (`a70b84d`)
- `npm run lint` (`tsc --noEmit`): exit `0`
- `npm test` (`vitest run`): **2/2 archivos, 22/22 pruebas aprobadas**
- `npm run build` (`tsc && vite build`): exit `0` (103 módulos en `9.54s`)

---

## 2. Ajustes Requeridos en la **PC Potente** al Retomar

1. **Git y Código (Automático con `"Inicio de sesión trabajo"`):**
   - Al decir `"Inicio de sesión trabajo"`, el agente aplica automáticamente `pull.rebase=true`, `rebase.autoStash=true`, `fetch.prune=true`, `push.autoSetupRemote=true`, ejecuta `git fetch origin` y `git pull --rebase origin main`, y corre `npm install` si cambió `package-lock.json`.
   - Para evitar bloqueos de terminal al hacer `git push` agéntico en Windows, asegurarse en PC Potente de tener GitHub CLI autenticado (`winget install --id GitHub.cli -e` → `gh auth login -h github.com -p https -w` → `gh auth setup-git`) si aún no se ha ejecutado ahí.
2. **Skills, Reglas y Plugins Antigravity (`agy-config-sync`):**
   - Ejecutar en PC Potente para bajar las skills/reglas actualizadas (incluyendo el plugin `cloudflare` recién actualizado):
     ```powershell
     & "$env:USERPROFILE\.gemini\config\sync-kit\sync-agy-config.ps1" -Action Sync
     ```
3. **Secretos Locales y Sesión Cloudflare (NO se suben a GitHub):**
   - Verificar que exista `C:\Dev\SIGMA\OdontoSaludLV4.0\.dev.vars` en PC Potente con `JWT_SECRET` si se va a ejecutar `npm run dev:server` (`wrangler dev --local`). Si falta, copiarlo por vía segura desde `RYZEN7` (no por Git).
   - Para desplegar a Cloudflare Pages/Workers desde la PC Potente, verificar sesión con `npx wrangler whoami` (si no está activa, ejecutar `npx wrangler login` en el perfil principal de Google con `raymondsigmapro@gmail.com`).

---

## 3. Exacto Paso 1 Para el Próximo Turno (PC Potente)

1. Decir `"Inicio de sesión trabajo"` en el workspace `C:\Dev\SIGMA\OdontoSaludLV4.0` para sincronizar repositorio, leer este `HANDOFF.md` y actualizar `agy-config-sync`.
2. Verificar `.dev.vars`, `gh auth status` y `npx wrangler whoami` en la PC Potente antes de editar o desplegar.
3. Si se decide habilitar el acceso clínico en producción, planificar y desplegar el subdominio `app.odontosaludlv.com` y revisar estado de DNS/certificado de `odontosaludlv.com` vs `odontosaludlavictoria.com`.
