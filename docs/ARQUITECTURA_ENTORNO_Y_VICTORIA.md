# Arquitectura Integral Cloudflare Edge — OdontoSaludLV 4.0 & Desacoplamiento de VictorIA

**Organización:** Venezolana de Proyectos SIGMA C.A. / OdontoSalud La Victoria & Colonia Tovar  
**Versión:** 4.0 (Fases 1, 2 y 3 implementadas)  
**Estándar:** Edge Zero-Server 100% Cloudflare Native

---

## 1. Visión General del Entorno

- **Frontend:** React + Vite + Tailwind CSS alojado en Cloudflare Pages (`app.odontosaludlv.com`).
- **Backend API & Webhooks:** Cloudflare Worker (`odontosalud-api`, framework Hono + TypeScript estricto) en `src/server/index.ts`.
- **Persistencia Relacional:** Cloudflare D1 (`odontosalud-db`) con consultas parametrizadas, transacciones en lote (`env.DB.batch`) y Time Travel de 7 días.
- **Estado Rápido & Seguridad:** Cloudflare KV (`CACHE`) para revocación JWT, rate-limiting, cuotas diarias de IA, caché de informes (6h), idempotencia Telegram (`update_id`) y lock anti-ráfaga WhatsApp (`15s`).
- **Multimedia:** Cloudflare R2 (`odontosalud-radiografias`) con `$0` egress y sellado forense `SHA-256`.
- **Inteligencia Artificial:** Cloudflare Workers AI (`env.AI`, 10,000 Neurons/día gratuitos) con enrutador híbrido 3 niveles y respaldo determinista 0-costo.

## 2. Módulos Desacoplados (Fases 1–3)

- `src/utils/clinicReportEngine.ts`: Motor puro de los 12 KPIs de efectividad, Score 0–100 y diagnóstico determinista.
- `src/utils/clinicReportPdf.ts`: Generador de PDF ejecutivo imprimible en cliente (XSS-safe).
- `src/components/data/ClinicExecutiveReportCard.tsx`: Tarjeta destacada en `Data` con termómetro multicolor, conteo `0 → valor`, pestañas dock responsivas y dictamen VictorIA.
- `src/server/victoriaCore.ts`: Motor IA de VictorIA (anonimización 0-PII, Workers AI 70B/8B, caché KV, fallback opcional Gemini/Groq, respaldo determinista y configuración viva `victoria_runtime_config`).
- `src/server/victoriaMessaging.ts`: Integración nativa vía `fetch()` con Telegram Bot API y Meta WhatsApp Cloud API (`ctx.waitUntil()`, locks KV y alertas de cierres diarios).
- `src/components/superadmin/VictoriaControlPanel.tsx`: Tablero de Control en la vista `Admin` para encender/apagar VictorIA globalmente o por canal, ajustar topes diarios KV, ejecutar Ping de latencia en vivo y monitorear efectividad (`% Autoservicio`, `% Ahorro Nivel 0`, consumo estimado de Neurons y trazas no-PHI).

## 3. Secretos de Producción para Fase 3

```powershell
# Telegram Bot (SuperAdmin & Staff — $0 ilimitado)
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
npx wrangler secret put TELEGRAM_ALLOWED_CHAT_IDS

# Meta WhatsApp Cloud API (Pacientes 24/7 — opcional)
npx wrangler secret put WHATSAPP_ACCESS_TOKEN
npx wrangler secret put WHATSAPP_PHONE_NUMBER_ID
npx wrangler secret put WHATSAPP_VERIFY_TOKEN
npx wrangler secret put WHATSAPP_APP_SECRET

# Respaldo LLM externo gratuito (opcional)
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put GROQ_API_KEY
```

## 4. Desacoplamiento de VictorIA en Otro Dominio e Impacto Presupuestario

- **Modelo A (Misma cuenta Cloudflare, ej. `victoria.odontosaludlv.com`):**
  - Se extrae `victoriaCore.ts` + `victoriaMessaging.ts` a un Worker dedicado con Custom Domain y **Service Binding** hacia `odontosalud-api`.
  - **Impacto en presupuesto:** **`$0/mes` adicionales** (Custom Domain DNS y Service Bindings son gratuitos; comparte la cuota Free de la cuenta o el mismo plan Paid de `$5/mes`).
- **Modelo B (Cuenta Cloudflare separada / SaaS Marca Blanca, ej. `victoria.sigmaprovzla.com`):**
  - Worker multi-tenant con D1 propio (`tenants`) y autenticación HMAC hacia las clínicas conectadas + widget embebible `<victoria-chat />`.
  - **Impacto en presupuesto:** **`~$10.44/año`** solo por el dominio nuevo; la nueva cuenta arranca en **`$0/mes`** con cuota independiente (`100k req/día` + `10k Neurons/día` + `5 GB D1`). Al escalar comercialmente: **`$5/mes`** Workers Paid + `$0.011 / 1,000 Neurons` excedentes (cada cliente paga sus tarifas directas de Meta WhatsApp en su propia cuenta Business).
