# Arquitectura Integral Cloudflare Edge — OdontoSaludLV 4.0 & Guía de Estudio de VictorIA

**Organización:** Venezolana de Proyectos SIGMA C.A. / OdontoSalud La Victoria & Colonia Tovar  
**Versión:** 4.0 (Fases 1, 2 y 3A activas en producción — actualizado 2026-12-26)  
**Estándar:** Edge Zero-Server 100% Cloudflare Native  
**Último despliegue verificado:** `odontosalud-api` versión `98433212-7c23-4aba-ad41-251d9080693a` (`42/42` pruebas, `tsc 0` errores, `build OK`)

---

## 1. Diagrama General de la Arquitectura (Edge Zero-Server)

Toda la plataforma corre en la red global de Cloudflare, sin servidores propios, sin Docker y sin bases de datos externas. Cada pieza cumple una función específica:

```mermaid
flowchart TB
  subgraph CLI["Usuarios y Canales"]
    WEB["Web / Móvil Clínico\napp.odontosaludlv.com"]
    CITAS["Portal Público de Citas\ncitas.odontosaludlv.com"]
    TG["Telegram SuperAdmin\n@OdontoSaludLV_bot (ACTIVO)"]
    WA["WhatsApp Cloud API\nPacientes 24/7 (Fase 3B)"]
  end

  subgraph EDGE["Cloudflare Edge (odontosalud-api • Hono + TypeScript)"]
    API["Worker API & Webhooks\nodontosalud-api.raymondsigmapro.workers.dev"]
    VCORE["Motor IA Desacoplado\nsrc/server/victoriaCore.ts"]
    VMSG["Mensajería Nativa\nsrc/server/victoriaMessaging.ts"]
  end

  subgraph DATA["Almacenamiento Nativo Cloudflare"]
    D1[("D1 SQLite\nodontosalud-db\nDatos clínicos, caja,\nidempotencia y cuotas")]
    KV[("KV Namespace\nCACHE\nSesiones, tasa BCV,\ncaché 6h y config viva")]
    R2[("R2 Object Storage\nodontosalud-radiografias\nRx e imágenes SHA-256")]
    AI["Workers AI\nenv.AI (10k Neurons/día gratis)\n+ Fallback Gemini/Groq opcional"]
  end

  WEB --> API
  CITAS --> API
  TG -- "POST /api/webhooks/telegram\n(Secret Token)" --> API
  WA -. "POST /api/webhooks/whatsapp\n(Pendiente creds Meta)" .-> API

  API --> VCORE
  API --> VMSG
  VMSG --> VCORE

  API --> D1
  API --> KV
  API --> R2
  VCORE --> AI
  VCORE --> D1
  VCORE --> KV
  VMSG --> D1
```

### ¿Qué hace cada capa en palabras simples?
- **Frontend (`Cloudflare Pages`):** La interfaz táctil y de escritorio donde doctores, recepción y administración trabajan (`React + Vite + Tailwind`).
- **Backend (`Cloudflare Worker odontosalud-api`):** El “cerebro” que recibe peticiones, valida permisos (JWT + roles), protege los webhooks y responde en milisegundos.
- **D1 (`SQLite distribuido`):** La bóveda oficial y exacta de pacientes, citas, odontograma, pagos, egresos, cierres diarios y ahora también los **contadores atómicos e idempotencia** de VictorIA (`migración 0004`).
- **KV (`CACHE`):** Memoria ultrarrápida para revocación de sesiones, configuración viva de VictorIA (`victoria_runtime_config`), caché de informes ejecutivos (6h) y respaldo de contingencia.
- **R2 (`Almacén de archivos`):** Guarda radiografías e imágenes con sellado forense `SHA-256` y sin costo de descarga (`$0 egress`).
- **Workers AI (`env.AI`):** Inteligencia artificial ejecutada dentro de Cloudflare, con **10,000 Neurons/día gratuitos** y anonimización estricta (**Cero PII**: nunca se envían nombres, cédulas ni teléfonos de pacientes al modelo).

---

## 2. Cómo Piensa VictorIA (Enrutador Híbrido de 3 Niveles + Respaldo)

VictorIA está diseñada para **responder rápido, ahorrar cuota de IA y nunca quedarse muda**, incluso si se agotan los Neurons gratuitos o falla un proveedor externo:

```mermaid
flowchart TD
  IN["Pregunta de Paciente o Solicitud de Informe"] --> N0{"¿Nivel 0: Regla o Dato D1?\n(urgencias, precios, sede,\nhorarios, pagos, handoff)"}
  N0 -- "Sí" --> R0["Respuesta inmediata Nivel 0\n0 Neurons • 0 costo • Exacta"]
  N0 -- "No" --> Q{"¿Cuota diaria atómica\nen D1 disponible?\n(victoria_daily_quotas)"}
  Q -- "No" --> R3["Nivel 3: Respaldo Determinista\nBasado en reglas y datos D1"]
  Q -- "Sí" --> N1{"¿Workers AI (env.AI)\ndisponible?"}
  N1 -- "Sí" --> R1["Nivel 1: Workers AI\nLlama 3.1 8B (chat)\n/ modelo ejecutivo (informes)"]
  N1 -- "Error / sin binding" --> N2{"¿GEMINI_API_KEY o\nGROQ_API_KEY activos?"}
  N2 -- "Sí" --> R2["Nivel 2: Fallback externo gratuito\n(Gemini Flash-Lite / Groq)"]
  N2 -- "No / fallo" --> R3
```

---

## 3. Flujo Seguro de Telegram (Fase 3A — Activo en Producción)

```mermaid
sequenceDiagram
  actor Admin as SuperAdmin (ID: 427381702)
  participant TG as Telegram Bot (@OdontoSaludLV_bot)
  participant API as Worker odontosalud-api
  participant D1 as D1 (odontosalud-db)
  participant AI as VictorIA Core

  Admin->>TG: Envía /resumen, /deudores o /analisis
  TG->>API: POST /api/webhooks/telegram + x-telegram-bot-api-secret-token
  API->>API: Validación timing-safe del secret token (401 si no coincide)
  API-->>TG: 200 OK inmediato (evita tormentas de reintentos)
  Note over API,AI: Ejecución en segundo plano (ctx.waitUntil)
  API->>D1: INSERT OR IGNORE victoria_tg_updates (update_id)
  alt update_id duplicado
    D1-->>API: changes = 0 (se descarta en silencio)
  else primer intento
    D1-->>API: changes = 1 (procesamiento único)
    API->>API: Verifica whitelist TELEGRAM_ALLOWED_CHAT_IDS
    API->>AI: Carga métricas D1 y genera respuesta/dictamen
    AI-->>API: HTML formateado (sin PII en LLM)
    API->>TG: sendMessage (con logs estructurados sin token ni ID completo)
    TG-->>Admin: Respuesta en el chat
  end
```

---

## 4. Informe de Características y Funcionalidades Disponibles de VictorIA

### A. Inteligencia Ejecutiva y Analítica (Vista `Data`)
- **12 KPIs automáticos de efectividad** y **Score Global de Salud (0–100)** calculados 100% desde D1 (`src/utils/clinicReportEngine.ts`).
- **Dictamen Ejecutivo VictorIA** (`ClinicExecutiveReportCard.tsx`): resume ingresos, egresos, margen neto, cartera por cobrar, tasa de *no-show* y genera un **plan accionable de 7 días** por responsable.
- **Anonimización 0-PII garantizada:** antes de consultar cualquier modelo IA, se extraen únicamente cifras agregadas (verificado por prueba unitaria automatizada).
- **Caché inteligente de 6 horas en KV** y **exportación a PDF ejecutivo imprimible** en el cliente (`clinicReportPdf.ts`, XSS-safe).

### B. Asistente Conversacional y Atención (Web / Telegram / WhatsApp)
- **Resolución instantánea Nivel 0 (0 Neurons):** responde preguntas frecuentes de urgencias con dolor, tarifas, ubicación de sedes (La Victoria y Colonia Tovar), métodos de pago, horarios y derivación a recepción humana (`requiresHuman: true`).
- **Conversación natural con IA (Nivel 1–2):** responde consultas libres en español con contexto real de tasa BCV, sede y equipo odontológico, **sin recetar medicamentos ni inventar horarios**.
- **Canal Telegram Gerencial (`@OdontoSaludLV_bot` — ACTIVO):**
  - `/ayuda` o `/start` — menú de comandos
  - `/resumen` o `/hoy` — balance ejecutivo del día (Ambas Sedes)
  - `/semana` — KPIs y balance de los últimos 7 días
  - `/mes` — informe ejecutivo de los últimos 30 días
  - `/deudores` — top de saldos pendientes activos en D1
  - `/analisis` — dictamen redactado por VictorIA con plan de 7 días
  - **Consultas libres** — atendidas por el chat de VictorIA
  - **Alertas automáticas de cierre de caja** (`notifyTelegramCierreCaja`) hacia los IDs autorizados
- **Canal WhatsApp Cloud API (Fase 3B — listo en código):** webhook de verificación y recepción con HMAC-SHA256 opcional y lock anti-ráfaga de 15s (pendiente de credenciales Meta).

### C. Tablero de Control SuperAdmin (Vista `Admin`)
- **Interruptores en vivo** (`VictoriaControlPanel.tsx`): encender/apagar VictorIA de forma global o por canal (Web Chat, Analista, Telegram, WhatsApp) sin redesplegar.
- **Control de presupuesto IA:** ajuste en caliente de topes diarios (`maxDailyChatAi`, `maxDailyReportAi`).
- **Monitoreo operativo:** Ping de latencia en vivo, porcentaje de autoservicio, ahorro de Nivel 0, consumo estimado de Neurons y trazas no-PHI por canal.

### D. Blindaje de Seguridad, Concurrencia y Observabilidad
- **Idempotencia atómica en D1** (`victoria_tg_updates`, migración `0004`) para impedir respuestas duplicadas ante reintentos concurrentes de Telegram.
- **Cuotas diarias atómicas en D1** (`victoria_daily_quotas`, migración `0004`) con `WHERE count < límite` para evitar sobrecupo bajo concurrencia.
- **Validación en tiempo constante** del `TELEGRAM_WEBHOOK_SECRET` y **whitelist estricta** de `chat_id` (`TELEGRAM_ALLOWED_CHAT_IDS`).
- **Logs JSON estructurados sin PII** ni tokens en `sendTelegramMessage`, `logVictoriaChannelEvent` y `POST /api/webhooks/telegram`.
- **Protección contra colisión:** `TELEGRAM_BOT_TOKEN` fue retirado del Worker legado `victoriapro-v8-engine`.

---

## 5. Módulos Desacoplados (Mapa de Archivos)

| Archivo | Responsabilidad |
| :--- | :--- |
| `src/utils/clinicReportEngine.ts` | Motor puro de los 12 KPIs, Score 0–100 y diagnóstico determinista |
| `src/utils/clinicReportPdf.ts` | Generador de PDF ejecutivo imprimible en cliente (XSS-safe) |
| `src/components/data/ClinicExecutiveReportCard.tsx` | Tarjeta destacada en `Data` con termómetro, conteo `0 → valor` y dictamen VictorIA |
| `src/server/victoriaCore.ts` | Motor IA (0-PII, cuota atómica D1, Workers AI, fallback Gemini/Groq, config viva KV) |
| `src/server/victoriaMessaging.ts` | Telegram Bot API + WhatsApp Cloud API (idempotencia D1, alertas y logs seguros) |
| `src/components/superadmin/VictoriaControlPanel.tsx` | Tablero de Control en la vista `Admin` |
| `migrations/0004_victoria_idempotency_and_quotas.sql` | Tablas `victoria_tg_updates` y `victoria_daily_quotas` |

---

## 6. Secretos de Producción (Solo Nombres — Cero Valores en Git)

### A. Telegram Bot (`@OdontoSaludLV_bot`) — **Activo en `odontosalud-api` (2026-12-26)**
- `JWT_SECRET`
- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_WEBHOOK_SECRET` (`x-telegram-bot-api-secret-token`)
- `TELEGRAM_ALLOWED_CHAT_IDS` (ej. `427381702`)

Verificación en vivo:
- Sin cabecera secreta → `HTTP 401`
- Con cabecera válida → `HTTP 200 OK`
- `getWebhookInfo` → `url: https://odontosalud-api.raymondsigmapro.workers.dev/api/webhooks/telegram`, `pending_update_count: 0`, `allowed_updates: ["message"]`

> **Worker legado `victoriapro-v8-engine`:** `TELEGRAM_BOT_TOKEN` **eliminado** el `2026-12-26` (`Remaining: GEMINI_API_KEY, JWT_SECRET`).

### B. Meta WhatsApp Cloud API (Fase 3B — opcional)
```powershell
npx wrangler secret put WHATSAPP_ACCESS_TOKEN
npx wrangler secret put WHATSAPP_PHONE_NUMBER_ID
npx wrangler secret put WHATSAPP_VERIFY_TOKEN
npx wrangler secret put WHATSAPP_APP_SECRET

# Respaldo LLM externo gratuito (opcional)
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put GROQ_API_KEY
```

---

## 7. Desacoplamiento Futuro e Impacto Presupuestario

- **Modelo A (Misma cuenta Cloudflare, ej. `victoria.odontosaludlv.com`):**
  - Se extrae `victoriaCore.ts` + `victoriaMessaging.ts` a un Worker dedicado con Custom Domain y **Service Binding** hacia `odontosalud-api`.
  - **Costo adicional:** **`$0/mes`**.
- **Modelo B (Cuenta Cloudflare separada / SaaS Marca Blanca, ej. `victoria.sigmaprovzla.com`):**
  - Worker multi-tenant con D1 propio (`tenants`) y autenticación HMAC + widget embebible `<victoria-chat />`.
  - **Costo:** **`~$10.44/año`** dominio nuevo; arranca en **`$0/mes`** (`100k req/día` + `10k Neurons/día` + `5 GB D1`). Al escalar: **`$5/mes`** Workers Paid + `$0.011 / 1,000 Neurons` excedentes.

---

## 8. Matriz de Operatividad y Riesgos de Concurrencia / Colisión (2026-12-26)

| Componente / Flujo | Tipo de riesgo | Estado | Mitigación aplicada / siguiente paso |
| :--- | :--- | :--- | :--- |
| **`claimTelegramUpdateId`** (`victoriaMessaging.ts`) | Carrera / duplicado en reintentos | **Mitigado (D1 activo)** | `INSERT OR IGNORE` en `victoria_tg_updates` (`0004` aplicada, smoke test `1 → 0`), limpieza `>7d` y fallback KV. |
| **`consumeVictoriaDailyQuota`** (`victoriaCore.ts`) | Desvío de cuota diaria | **Mitigado (D1 activo)** | `INSERT ... ON CONFLICT DO UPDATE ... WHERE count < ?3 RETURNING count` en `victoria_daily_quotas` (`0004` aplicada) + fallback KV. |
| **`acquireWhatsAppBurstLock`** (`victoriaMessaging.ts`) | Pérdida / doble respuesta | **Medio** *(Fase 3B)* | Al activar WhatsApp a escala, migrar a **Durable Object** por teléfono. |
| **`saveVictoriaRuntimeConfig`** (`victoriaCore.ts`) | *Last-write-wins* | **Bajo** | Pocos administradores simultáneos; aceptable. |
| **Webhook único de Telegram** (`@OdontoSaludLV_bot`) | Colisión entre Workers | **Mitigado** | Migrado a `odontosalud-api` y `TELEGRAM_BOT_TOKEN` eliminado de `victoriapro-v8-engine`. |
| **Ejecución en `ctx.waitUntil()`** (`index.ts`) | Fallo silencioso | **Mitigado** | Logging JSON estructurado sin PII/tokens en `sendTelegramMessage`, `logVictoriaChannelEvent` y webhook Telegram. |
| **D1 transaccional (`pagos`, `cierres_diarios`, `citas`, `egresos`)** | Doble cobro / colisión | **Bajo** *(blindado)* | `env.DB.batch([...])` + índices `UNIQUE` cubiertos por pruebas automatizadas. |
| **Higiene de secretos temporales** | Exposición operativa | **Bajo** | Bajar o revocar `CF_WORKERS_API_TOKEN` al cerrar ventana; rotar `TELEGRAM_BOT_TOKEN` cuando se planifique. |
