# HANDOFF — OdontoSaludLV 4.0

```yaml
estado_sesion: libre          # libre | en_curso
entorno_activo: ninguno       # ryzen7 | ryzen5 | nube | ninguno
rama_activa: main
ultimo_commit: 1466a43
actualizado_utc: 2026-12-28T19:52Z
```

- **Fecha de cierre:** 2026-12-28
- **Equipo de origen:** `RYZEN7` (Laptop Windows)
- **Rama activa:** `main` (sincronizada con `origin/main` en `https://github.com/SIGMAPROVZLA/OdontoSaludLV4.0.git`)
- **Worker en producción:** `odontosalud-api` versión **`4a42321f-fddd-4701-b6fc-1dd2e8bdd655`** (`https://odontosalud-api.raymondsigmapro.workers.dev`)
- **Frontend en producción:** `https://app.odontosaludlv.com` (`https://ed499d74.odontosalud-app.pages.dev`)

---

## 1. Qué Quedó Completado y Verificado Hoy (2026-12-28)

### A. Cobranza Xpress: Conciliación por Cédula, OCR Automático e Higienistas/Asistentes
- **Consulta de saldo deudor por cédula (`src/server/index.ts`, `src/services/api.ts`):**
  - `GET /api/pacientes/cedula/:cedula` (autenticado) ahora consulta `presupuestos` activos con saldo pendiente y devuelve `saldoDeudorTotalUsd` y `presupuestosPendientes` (manteniendo máscara sin datos financieros en consultas públicas).
  - En `BillingView.tsx`, `#cobro-cedula` consulta automáticamente por cédula (debounce + `onBlur`), autocompleta el nombre y muestra el **Saldo Pendiente (USD + Bs BCV)** alineado en 2 filas junto a la cédula.
  - Al registrar **Pago Total** o **Amortización** de una deuda detectada en Xpress, se enruta a `POST /api/presupuestos/cobro` para rebajar atómicamente el presupuesto existente en D1; se dejó solo el botón `Cobro Nuevo Aparte` para registrar un tratamiento independiente.
  - Corregido `POST /api/cobros/xpress` para devolver `tipoPago: tipoPagoFinal` (`'abono'` o `'completo'`).
- **OCR compacto integrado con saldos (`src/utils/bankOcrScanner.ts`, `BillingView.tsx`):**
  - Añadido `parseLocalizedAmount` en `bankOcrScanner.ts` para montos en formato venezolano (`1.250,50`) y punto decimal (`1250.50`) + pruebas en `src/utils/bankOcrScanner.test.ts`.
  - Botón compacto con ícono de cámara/imagen (`add_a_photo`) en la misma fila de **Tipo de Cobro** (`Pago Completo` / `Abono Parcial`); el OCR autocompleta `montoUsd`, `referencia`, `metodo` y clasifica Pago Total vs. Amortización en ambos órdenes (Cédula → OCR y OCR → Cédula).
- **Asistente / Higienista en Cobro Xpress (`src/server/index.ts`, `src/types/clinical.ts`, `BillingView.tsx`):**
  - Selector compacto de **Asistente / Higienista (Métricas)** con el mismo estilo que *Odontólogo Responsable* (contrae a tarjeta única tras seleccionar).
  - Persistido `higienista_id` e `higienista_nombre` en `presupuestos` y `pagos` (`ensureControlDataTables` + endpoints de cobro y consulta).

### B. Reorganización de Vista Cobros y "Pacientes con abonos y deudas"
- Carrusel **Pacientes en Espera de Cobro (1 Toque)** movido justo debajo de la grilla de pestañas.
- Tarjeta renombrada a **Pacientes con abonos y deudas** con KPI de cantidad de pacientes + **gráfico circular SVG (Donut)** de Deuda vs. Pagado, filas compactas (`fecha`, `nombre`, `cédula`, `monto pendiente`, `Ver detalles`) y **ventana flotante** con historial completo, botón **Enviar WhatsApp** con recordatorio amable de cobranza + descarga PNG, **Compartir PNG** y **Abonar / Liquidar**.
- Verificada también la ventana flotante de **Cierre Total / Parcial** ya operativa en producción.

### C. Verificación y Despliegue a Producción
- `npx tsc --noEmit`: `0` errores
- `npx vitest run`: **6/6 archivos • 45/45 pruebas aprobadas**
- `npm run build`: **115 módulos compilados en 9.46s**
- `npx wrangler deploy`: Worker `odontosalud-api` v`4a42321f-fddd-4701-b6fc-1dd2e8bdd655`
- `npx wrangler pages deploy dist --project-name=odontosalud-app`: desplegado en `app.odontosaludlv.com`

---

## 2. Exacto Paso 1 Para el Próximo Turno
1. Ejecutar `git status -sb` y `git pull --rebase origin main`.
2. **Higiene de seguridad recomendada:** revocar o bajar a solo lectura el token temporal `CF_WORKERS_API_TOKEN` en Cloudflare Dashboard (y rotar `TELEGRAM_BOT_TOKEN` vía `@BotFather → /revoke` si aplica).
3. **Pendientes del backlog:**
   - **Métricas de Higienistas/Asistentes en Data / Dashboard:** explotar `higienista_id` / `higienista_nombre` recién guardados en `presupuestos` y `pagos` para reportes de productividad.
   - **Fase 3B (WhatsApp Cloud API):** al cargar credenciales Meta Business, migrar `acquireWhatsAppBurstLock` de KV a **Durable Object** por teléfono.
   - **Fase 3 (Facturación Legal SENIAT):** en espera de documentación oficial de la Imprenta Digital.
   - Revisar rotación de claves de los 7 usuarios activos desde **Admin** y estado de `usr-7`.
