# Informe Detallado — VictorIA (Copiloto Gerencial y Asistente Clínica)
**Proyecto:** OdontoSaludLV 4.0 — Venezolana de Proyectos SIGMA C.A.  
**Sedes:** La Victoria (Principal) y Colonia Tovar (Sucursal)  
**Fecha de emisión:** 2026-12-26  
**Estado operativo:** **Fases 1, 2 y 3A activas en producción** (`odontosalud-api` v`98433212-7c23-4aba-ad41-251d9080693a`)

---

## 1. Resumen Ejecutivo

**VictorIA** es el motor de inteligencia artificial y automatización operativa integrado nativamente en OdontoSaludLV 4.0 sobre **Cloudflare Edge (Zero-Server)**. Su objetivo es:
1. **Acelerar la toma de decisiones gerenciales** convirtiendo datos reales de Cloudflare D1 en KPIs, alertas financieras y planes accionables de 7 días.
2. **Atender consultas frecuentes 24/7 con costo `$0`**, derivando urgencias y casos sensibles al equipo humano de recepción.
3. **Proteger la privacidad clínica al 100% (Cero PII):** ningún nombre, cédula o teléfono de paciente se envía a modelos de lenguaje externos o internos.

---

## 2. Arquitectura Funcional de VictorIA

```mermaid
flowchart LR
  D1[("Cloudflare D1\n(Datos reales)")] --> ENG["Motor KPIs\nclinicReportEngine.ts"]
  ENG --> CORE["VictorIA Core\nvictoriaCore.ts\n(0-PII + 3 Niveles)"]
  CORE --> UI["Vista Data\n(PDF + Termómetro)"]
  CORE --> ADM["Panel Admin\n(Control en vivo)"]
  CORE --> MSG["VictorIA Messaging\nvictoriaMessaging.ts"]
  MSG --> TG["Telegram Bot\n@OdontoSaludLV_bot\n(ACTIVO)"]
  MSG -.-> WA["WhatsApp Cloud API\n(Fase 3B)"]
```

---

## 3. Catálogo Completo de Capacidades Actuales

### A. Inteligencia Gerencial y Financiera (Vista `Data`)
- **Motor determinista de 12 KPIs** (`src/utils/clinicReportEngine.ts`): ingresos, egresos fijos/variables, balance neto, margen neto, honorarios generados, cartera por cobrar, presupuestos en espera, embudo de citas, tasa de *no-show*, cierres auditados y alertas de discrepancias.
- **Score Global de Salud Clínica (0–100):** calificación ponderada con sub-puntajes y etiqueta de estado.
- **Dictamen Ejecutivo VictorIA:** redacta en español un diagnóstico estructurado a partir de **métricas numéricas agregadas (0-PII)** con:
  - Resumen ejecutivo
  - Alertas clave
  - Oportunidades de ingreso inmediato
  - **Plan de 7 días** con acción, responsable e impacto esperado
- **Caché de 6 horas en KV** para evitar regeneraciones redundantes y ahorrar cuota diaria.
- **Exportación a PDF imprimible en el cliente** (`src/utils/clinicReportPdf.ts`), segura contra XSS.

### B. Enrutador Conversacional Híbrido (Ahorro Inteligente de Costos)
| Nivel | Motor | Cuándo se activa | Costo / Neurons |
| :--- | :--- | :--- | :--- |
| **Nivel 0** | Reglas + D1 | Urgencias con dolor, precios/tarifas, ubicación, horarios, métodos de pago, solicitud de humano | **0 Neurons** (`$0`) |
| **Nivel 1** | Cloudflare Workers AI (`@cf/meta/llama-3.1-8b-instruct`) | Consultas libres cuando hay cuota diaria disponible | Incluido en **10,000 Neurons/día gratis** |
| **Nivel 2** | Fallback opcional (`Gemini 2.5 Flash-Lite` / `Groq Llama 3.1 8B`) | Si Workers AI falla y existen `GEMINI_API_KEY` o `GROQ_API_KEY` | Plan gratuito externo (opcional) |
| **Nivel 3** | Respaldo determinista | Si se agota la cuota diaria o fallan los modelos | **0 Neurons** (`$0`) |

**Reglas éticas y de seguridad integradas en el prompt:**
- Responde en español conciso (3–4 frases).
- **Prohibido** recetar medicamentos, antibióticos o emitir diagnósticos médicos definitivos.
- **Prohibido** inventar horarios exactos o solicitar datos clínicos sensibles innecesarios.
- Utiliza la **tasa BCV oficial viva**, sedes reales y equipo odontológico registrado en D1.

### C. Canal Telegram Gerencial (`@OdontoSaludLV_bot` — ACTIVO)
Conectado en producción a `https://odontosalud-api.raymondsigmapro.workers.dev/api/webhooks/telegram`:
- **Comandos disponibles:**
  - `/start` o `/ayuda` — muestra el menú de comandos.
  - `/resumen` o `/hoy` — balance ejecutivo del día (La Victoria + Colonia Tovar + BCV + Score).
  - `/semana` — KPIs y balance de los últimos 7 días.
  - `/mes` — informe ejecutivo de los últimos 30 días.
  - `/deudores` — top 8 pacientes con saldo pendiente activo en D1.
  - `/analisis` — dictamen redactado por VictorIA con plan de 7 días.
  - **Texto libre** — respondido por el motor conversacional de VictorIA.
- **Alertas automáticas de caja:** `notifyTelegramCierreCaja()` envía notificación inmediata a los IDs autorizados al auditarse un cierre diario.
- **Seguridad del canal:**
  - Firma obligatoria `x-telegram-bot-api-secret-token` comparada en *tiempo constante*.
  - Whitelist estricta `TELEGRAM_ALLOWED_CHAT_IDS` (actualmente: `427381702`).
  - **Sin riesgo de colisión:** `TELEGRAM_BOT_TOKEN` fue retirado del Worker legado `victoriapro-v8-engine`.

### D. Canal WhatsApp Cloud API (Fase 3B — Listo en código)
- Endpoints de verificación y recepción preparados en `src/server/index.ts`.
- Verificación opcional de firma HMAC-SHA256 (`X-Hub-Signature-256`).
- Lock anti-ráfaga de 15 segundos para agrupar mensajes consecutivos antes de responder.
- Pendiente únicamente de credenciales Meta Business (`WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`).

### E. Tablero de Control SuperAdmin (Vista `Admin`)
Desde `src/components/superadmin/VictoriaControlPanel.tsx`, la administración puede:
- **Encender/apagar VictorIA** globalmente o por canal (Web Chat, Analista, Telegram, WhatsApp) en caliente.
- **Ajustar topes diarios de IA** (`maxDailyChatAi` y `maxDailyReportAi`) sin redesplegar.
- **Ejecutar Ping de latencia en vivo** para comprobar salud del servicio.
- **Monitorear métricas de efectividad:** conversaciones por canal (`web` / `telegram` / `whatsapp`), `% Autoservicio`, `% Ahorro Nivel 0`, consumo estimado de Neurons y trazas no-PHI.

---

## 4. Endurecimiento de Concurrencia, Seguridad y Observabilidad (2026-12-26)

| Mejora aplicada | Implementación | Estado |
| :--- | :--- | :--- |
| **Idempotencia atómica de Telegram** | Tabla D1 `victoria_tg_updates` (`INSERT OR IGNORE`, `migración 0004`) + limpieza automática `> 7 días` + fallback seguro a KV | **Activo en producción** (smoke test `1 → 0`) |
| **Cuotas diarias atómicas de IA** | Tabla D1 `victoria_daily_quotas` (`INSERT ... ON CONFLICT DO UPDATE ... WHERE count < límite RETURNING count`) + fallback KV | **Activo en producción** |
| **Observabilidad sin PII en `waitUntil()`** | Logs JSON estructurados en `sendTelegramMessage` (token oculto y `chat_id` enmascarado `***1702`), `logVictoriaChannelEvent` y `POST /api/webhooks/telegram` | **Activo en producción** |
| **Eliminación de colisión de webhook** | `TELEGRAM_BOT_TOKEN` eliminado de `victoriapro-v8-engine` | **Verificado** |
| **Pruebas automatizadas** | `npx tsc --noEmit` (`0` errores), `npx vitest run` (**42/42** aprobadas), `npm run build` (`115` módulos) | **Aprobado** |

---

## 5. Roadmap Recomendado (Próximos Pasos)

1. **Higiene operativa inmediata:** bajar o revocar el token temporal `CF_WORKERS_API_TOKEN` en Cloudflare Dashboard si ya no se realizarán cambios desde este entorno.
2. **Autorización de equipo en Telegram (opcional):** agregar el `chat_id` de la doctora u otros socios separado por coma en `TELEGRAM_ALLOWED_CHAT_IDS`.
3. **Rotación planificada del token Telegram (opcional):** ejecutar `/revoke` en `@BotFather` cuando sea conveniente y actualizar `TELEGRAM_BOT_TOKEN` en `odontosalud-api`.
4. **Activación de WhatsApp (Fase 3B):** al obtener credenciales de Meta Cloud API, migrar el lock anti-ráfaga de KV a un **Cloudflare Durable Object** por teléfono antes de escalar tráfico masivo.
5. **Desacoplamiento SaaS (futuro):** si se desea comercializar VictorIA para otras clínicas, seguir el Modelo B documentado en `ARQUITECTURA_ENTORNO_Y_VICTORIA.md`.
