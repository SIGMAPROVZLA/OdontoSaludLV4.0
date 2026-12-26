import type {
  InformeCompletoPayload,
  InformeDiagnosticoEjecutivo,
  VictoriaRuntimeConfig,
} from '../types/clinical';

export const DEFAULT_VICTORIA_RUNTIME_CONFIG: VictoriaRuntimeConfig = {
  enabled: true,
  webChatEnabled: true,
  analystEnabled: true,
  telegramEnabled: true,
  whatsappEnabled: true,
  maxDailyChatAi: 250,
  maxDailyReportAi: 40,
};

export const VICTORIA_CONFIG_KV_KEY = 'victoria_runtime_config';

export async function getVictoriaRuntimeConfig(cache?: KVNamespace): Promise<VictoriaRuntimeConfig> {
  if (!cache) return { ...DEFAULT_VICTORIA_RUNTIME_CONFIG };
  try {
    const raw = await cache.get(VICTORIA_CONFIG_KV_KEY);
    if (!raw) return { ...DEFAULT_VICTORIA_RUNTIME_CONFIG };
    const parsed = JSON.parse(raw) as Partial<VictoriaRuntimeConfig>;
    return {
      enabled: parsed.enabled !== undefined ? Boolean(parsed.enabled) : true,
      webChatEnabled: parsed.webChatEnabled !== undefined ? Boolean(parsed.webChatEnabled) : true,
      analystEnabled: parsed.analystEnabled !== undefined ? Boolean(parsed.analystEnabled) : true,
      telegramEnabled: parsed.telegramEnabled !== undefined ? Boolean(parsed.telegramEnabled) : true,
      whatsappEnabled: parsed.whatsappEnabled !== undefined ? Boolean(parsed.whatsappEnabled) : true,
      maxDailyChatAi:
        typeof parsed.maxDailyChatAi === 'number' && parsed.maxDailyChatAi >= 10 && parsed.maxDailyChatAi <= 5000
          ? Math.round(parsed.maxDailyChatAi)
          : 250,
      maxDailyReportAi:
        typeof parsed.maxDailyReportAi === 'number' && parsed.maxDailyReportAi >= 5 && parsed.maxDailyReportAi <= 500
          ? Math.round(parsed.maxDailyReportAi)
          : 40,
      updatedAt: parsed.updatedAt,
      updatedBy: parsed.updatedBy,
    };
  } catch {
    return { ...DEFAULT_VICTORIA_RUNTIME_CONFIG };
  }
}

export async function saveVictoriaRuntimeConfig(
  cache: KVNamespace | undefined,
  next: Partial<VictoriaRuntimeConfig>,
  updatedBy: string
): Promise<VictoriaRuntimeConfig> {
  const current = await getVictoriaRuntimeConfig(cache);
  const merged: VictoriaRuntimeConfig = {
    enabled: next.enabled !== undefined ? Boolean(next.enabled) : current.enabled,
    webChatEnabled: next.webChatEnabled !== undefined ? Boolean(next.webChatEnabled) : current.webChatEnabled,
    analystEnabled: next.analystEnabled !== undefined ? Boolean(next.analystEnabled) : current.analystEnabled,
    telegramEnabled: next.telegramEnabled !== undefined ? Boolean(next.telegramEnabled) : current.telegramEnabled,
    whatsappEnabled: next.whatsappEnabled !== undefined ? Boolean(next.whatsappEnabled) : current.whatsappEnabled,
    maxDailyChatAi:
      typeof next.maxDailyChatAi === 'number' && Number.isFinite(next.maxDailyChatAi)
        ? Math.max(10, Math.min(5000, Math.round(next.maxDailyChatAi)))
        : current.maxDailyChatAi,
    maxDailyReportAi:
      typeof next.maxDailyReportAi === 'number' && Number.isFinite(next.maxDailyReportAi)
        ? Math.max(5, Math.min(500, Math.round(next.maxDailyReportAi)))
        : current.maxDailyReportAi,
    updatedAt: new Date().toISOString(),
    updatedBy,
  };
  if (cache) {
    try {
      await cache.put(VICTORIA_CONFIG_KV_KEY, JSON.stringify(merged));
    } catch {}
  }
  return merged;
}

export interface VictoriaAiEnv {
  AI?: { run: (model: string, input: Record<string, unknown>) => Promise<any> };
  CACHE?: KVNamespace;
  DB?: D1Database;
  GEMINI_API_KEY?: string;
  GROQ_API_KEY?: string;
}

export interface VictoriaClinicContext {
  sedeNombre: string;
  sedeDireccion: string;
  sedeTelefono: string;
  tasaBcv: number;
  odontologosNombres: string[];
  tratamientosDestacados: Array<{ nombre: string; costoUsd: number }>;
}

export interface VictoriaChatReply {
  reply: string;
  intent: 'urgencia' | 'tarifas' | 'ubicacion' | 'pagos' | 'horarios' | 'reserva' | 'general';
  level: 'nivel_0_d1' | 'nivel_1_workers_ai' | 'nivel_2_fallback_externo' | 'nivel_3_determinista';
  modelUsed: string;
  requiresHuman: boolean;
  quickActions?: string[];
}

export interface AnonymizedReportMetrics {
  sedeLabel: string;
  periodo: string;
  desde: string;
  hasta: string;
  tasaBcv: number;
  scoreGlobal: number;
  estadoGlobal: string;
  subscores: InformeCompletoPayload['scoreGlobal']['subscores'];
  ingresosUsd: number;
  ingresosPrevUsd: number;
  egresosUsd: number;
  egresosFijosUsd: number;
  egresosVariablesUsd: number;
  honorariosGeneradosUsd: number;
  balanceNetoUsd: number;
  margenNetoPct: number;
  totalPorCobrarUsd: number;
  cantidadDeudores: number;
  presupuestosEnEsperaUsd: number;
  citasTotal: number;
  citasCompletadas: number;
  citasCanceladas: number;
  tasaNoShowPct: number;
  cierresCount: number;
  egresosDiscrepanciaCount: number;
  porSede: InformeCompletoPayload['resumenFinanciero']['porSede'];
  kpisResumen: Array<{ id: string; titulo: string; valor: string; estado: string; meta: string }>;
}

/**
 * Extrae exclusivamente métricas numéricas agregadas (CERO PII de pacientes)
 * para enviar de forma segura a Cloudflare Workers AI o proveedores de respaldo.
 */
export function buildAnonymizedMetricsForAi(report: InformeCompletoPayload): AnonymizedReportMetrics {
  const fin = report.resumenFinanciero;
  return {
    sedeLabel: report.meta.sedeLabel,
    periodo: report.meta.periodo,
    desde: report.meta.desde,
    hasta: report.meta.hasta,
    tasaBcv: report.meta.tasaBcv,
    scoreGlobal: report.scoreGlobal.puntaje,
    estadoGlobal: report.scoreGlobal.etiqueta,
    subscores: report.scoreGlobal.subscores,
    ingresosUsd: fin.ingresosUsd,
    ingresosPrevUsd: fin.ingresosPrevUsd,
    egresosUsd: fin.egresosUsd,
    egresosFijosUsd: fin.egresosFijosUsd,
    egresosVariablesUsd: fin.egresosVariablesUsd,
    honorariosGeneradosUsd: fin.honorariosGeneradosUsd,
    balanceNetoUsd: fin.balanceNetoUsd,
    margenNetoPct: fin.margenNetoPct,
    totalPorCobrarUsd: report.carteraDeudores.totalPorCobrarUsd,
    cantidadDeudores: report.carteraDeudores.cantidadDeudores,
    presupuestosEnEsperaUsd: report.carteraDeudores.presupuestosEnEsperaUsd,
    citasTotal: report.embudoAgenda.total,
    citasCompletadas: report.embudoAgenda.completadas,
    citasCanceladas: report.embudoAgenda.canceladas,
    tasaNoShowPct: report.embudoAgenda.tasaNoShowPct,
    cierresCount: fin.cierresCount,
    egresosDiscrepanciaCount: report.alertasOperativas.egresosDiscrepanciaCount,
    porSede: fin.porSede,
    kpisResumen: report.kpis.map((k) => ({
      id: k.id,
      titulo: k.titulo,
      valor: k.valorFormateado,
      estado: k.estado,
      meta: k.metaTexto,
    })),
  };
}

/**
 * Consumo atómico de cuota diaria de VictorIA.
 * Prioriza Cloudflare D1 (INSERT ... ON CONFLICT DO UPDATE ... WHERE count < maxDaily)
 * para eliminar condiciones de carrera bajo concurrencia; usa KV como fallback.
 */
export async function consumeVictoriaDailyQuota(
  cache: KVNamespace | undefined,
  bucket: string,
  hoyVeIso: string,
  maxDaily: number,
  db?: D1Database
): Promise<{ allowed: boolean; count: number }> {
  if (db) {
    try {
      const limit = Math.max(0, Math.floor(maxDaily));
      if (limit <= 0) return { allowed: false, count: 0 };
      const row = await db
        .prepare(
          `INSERT INTO victoria_daily_quotas (bucket, fecha_ve, count, updated_at)
           VALUES (?1, ?2, 1, datetime('now'))
           ON CONFLICT(bucket, fecha_ve) DO UPDATE
             SET count = count + 1, updated_at = datetime('now')
           WHERE count < ?3
           RETURNING count`
        )
        .bind(bucket, hoyVeIso, limit)
        .first<{ count: number }>();
      if (row && typeof row.count === 'number') {
        return { allowed: true, count: row.count };
      }
      return { allowed: false, count: limit };
    } catch (err) {
      console.error(
        JSON.stringify({
          event: 'victoria_quota_d1_error',
          bucket,
          error: err instanceof Error ? err.message : String(err),
        })
      );
    }
  }

  if (!cache) return { allowed: true, count: 0 };
  try {
    const key = `victoria_quota:${bucket}:${hoyVeIso}`;
    const raw = await cache.get(key);
    const current = raw ? parseInt(raw, 10) || 0 : 0;
    if (current >= maxDaily) return { allowed: false, count: current };
    await cache.put(key, String(current + 1), { expirationTtl: 86400 });
    return { allowed: true, count: current + 1 };
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'victoria_quota_kv_error',
        bucket,
        error: err instanceof Error ? err.message : String(err),
      })
    );
    return { allowed: true, count: 0 };
  }
}

function parseStrictJsonObject(raw: string): Record<string, any> | null {
  try {
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return null;
    return JSON.parse(match[0]);
  } catch {
    return null;
  }
}

async function callOptionalExternalTextLlm(
  env: VictoriaAiEnv,
  systemPrompt: string,
  userPrompt: string,
  maxTokens: number
): Promise<{ text: string; model: string } | null> {
  // Respaldo 1: Google Gemini Flash-Lite vía fetch nativo (si hay clave configurada)
  if (env.GEMINI_API_KEY) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: { maxOutputTokens: maxTokens, temperature: 0.3 },
          }),
        }
      );
      if (res.ok) {
        const json: any = await res.json();
        const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text && String(text).trim()) {
          return { text: String(text).trim(), model: 'gemini-2.5-flash-lite' };
        }
      }
    } catch {}
  }

  // Respaldo 2: Groq API gratuita vía fetch nativo (si hay clave configurada)
  if (env.GROQ_API_KEY) {
    try {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.GROQ_API_KEY}`,
        },
        body: JSON.stringify({
          model: 'llama-3.1-8b-instant',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          max_tokens: maxTokens,
          temperature: 0.3,
        }),
      });
      if (res.ok) {
        const json: any = await res.json();
        const text = json?.choices?.[0]?.message?.content;
        if (text && String(text).trim()) {
          return { text: String(text).trim(), model: 'groq/llama-3.1-8b-instant' };
        }
      }
    } catch {}
  }

  return null;
}

/**
 * Redacta análisis gerencial financiero y operativo con VictorIA (Workers AI + Caché KV 6h + Fallback)
 */
export async function generateVictoriaExecutiveAnalysis(params: {
  env: VictoriaAiEnv;
  report: InformeCompletoPayload;
  hoyVeIso: string;
  forceRefresh?: boolean;
  maxDailyReports?: number;
}): Promise<{
  diagnostico: InformeDiagnosticoEjecutivo;
  cached: boolean;
  quotaExceeded?: boolean;
}> {
  const { env, report, hoyVeIso, forceRefresh } = params;
  const maxDaily = params.maxDailyReports ?? 40;
  const metrics = buildAnonymizedMetricsForAi(report);
  const metricsFingerprint = `${metrics.ingresosUsd}_${metrics.egresosUsd}_${metrics.balanceNetoUsd}_${metrics.totalPorCobrarUsd}_${metrics.citasTotal}_${metrics.scoreGlobal}`;
  const cacheKey = `victoria_analisis:${report.meta.sede}:${report.meta.desde}:${report.meta.hasta}:${metricsFingerprint}`;

  if (!forceRefresh && env.CACHE) {
    try {
      const cachedRaw = await env.CACHE.get(cacheKey);
      if (cachedRaw) {
        const parsed = JSON.parse(cachedRaw) as InformeDiagnosticoEjecutivo;
        if (parsed?.resumenEjecutivo) {
          return { diagnostico: parsed, cached: true };
        }
      }
    } catch {}
  }

  const quota = await consumeVictoriaDailyQuota(env.CACHE, 'informes', hoyVeIso, maxDaily, env.DB);
  if (!quota.allowed) {
    return {
      diagnostico: {
        ...report.diagnosticoBase,
        fuente: 'determinista',
        modelo: 'motor-determinista-d1 (cuota diaria protegida)',
        generadoEn: new Date().toISOString(),
      },
      cached: false,
      quotaExceeded: true,
    };
  }

  const systemPrompt = `Eres VictorIA, analista financiera y operativa senior de OdontoSalud La Victoria & Colonia Tovar (clínica odontológica en Venezuela).
Redacta en español profesional, conciso y accionable un diagnóstico basado EXCLUSIVAMENTE en los datos agregados suministrados (no inventes cifras).
Devuelve ÚNICAMENTE un JSON válido con esta estructura exacta:
{
  "resumenEjecutivo": "3 a 4 líneas claras evaluando desempeño financiero, margen, ocupación y comparación de sedes",
  "alertasClave": ["alerta 1 con cifra exacta", "alerta 2 con cifra exacta"],
  "oportunidadesIngreso": ["oportunidad 1 cuantificada", "oportunidad 2 práctica"],
  "ajustes7Dias": [
    {"accion": "acción concreta 1", "responsable": "Recepción & Caja", "impacto": "Liquidez inmediata"},
    {"accion": "acción concreta 2", "responsable": "Administración", "impacto": "Control fiscal"},
    {"accion": "acción concreta 3", "responsable": "Dirección Clínica", "impacto": "Productividad sillón"}
  ]
}`;

  const userPrompt = `Métricas agregadas del consultorio (sin PII):\n${JSON.stringify(metrics)}`;

  let rawText = '';
  let modelUsed = '';

  // Intento 1: Cloudflare Workers AI (Llama 3.3 70B FP8 Fast -> fallback Llama 3.1 8B)
  if (env.AI && typeof env.AI.run === 'function') {
    const models = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct'];
    for (const model of models) {
      try {
        const res = await env.AI.run(model, {
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          max_tokens: 550,
          temperature: 0.25,
        });
        const candidate = String(res?.response || res?.result?.response || '').trim();
        if (candidate && candidate.includes('{')) {
          rawText = candidate;
          modelUsed = model;
          break;
        }
      } catch {
        // continúa al modelo siguiente o fallback
      }
    }
  }

  // Intento 2: Respaldo externo gratuito (Gemini Flash-Lite / Groq) si está configurado
  if (!rawText) {
    const ext = await callOptionalExternalTextLlm(env, systemPrompt, userPrompt, 550);
    if (ext) {
      rawText = ext.text;
      modelUsed = ext.model;
    }
  }

  const parsed = rawText ? parseStrictJsonObject(rawText) : null;
  if (parsed && typeof parsed.resumenEjecutivo === 'string' && parsed.resumenEjecutivo.trim().length > 20) {
    const alertasClave = Array.isArray(parsed.alertasClave)
      ? parsed.alertasClave.map((s: any) => String(s).trim()).filter(Boolean).slice(0, 4)
      : report.diagnosticoBase.alertasClave;
    const oportunidadesIngreso = Array.isArray(parsed.oportunidadesIngreso)
      ? parsed.oportunidadesIngreso.map((s: any) => String(s).trim()).filter(Boolean).slice(0, 4)
      : report.diagnosticoBase.oportunidadesIngreso;
    const ajustes7Dias = Array.isArray(parsed.ajustes7Dias)
      ? parsed.ajustes7Dias
          .filter((a: any) => a && a.accion)
          .slice(0, 3)
          .map((a: any) => ({
            accion: String(a.accion).trim(),
            responsable: String(a.responsable || 'Dirección Clínica').trim(),
            impacto: String(a.impacto || 'Mejora operativa').trim(),
          }))
      : report.diagnosticoBase.ajustes7Dias;

    const diagnostico: InformeDiagnosticoEjecutivo = {
      fuente: 'victoria_ai',
      modelo: modelUsed,
      generadoEn: new Date().toISOString(),
      resumenEjecutivo: parsed.resumenEjecutivo.trim(),
      alertasClave: alertasClave.length > 0 ? alertasClave : report.diagnosticoBase.alertasClave,
      oportunidadesIngreso:
        oportunidadesIngreso.length > 0 ? oportunidadesIngreso : report.diagnosticoBase.oportunidadesIngreso,
      ajustes7Dias: ajustes7Dias.length > 0 ? ajustes7Dias : report.diagnosticoBase.ajustes7Dias,
    };

    if (env.CACHE) {
      try {
        await env.CACHE.put(cacheKey, JSON.stringify(diagnostico), { expirationTtl: 6 * 3600 });
      } catch {}
    }

    return { diagnostico, cached: false };
  }

  // Respaldo final determinista garantizado (0-costo, ideal también en wrangler --local sin AI remoto)
  return {
    diagnostico: {
      ...report.diagnosticoBase,
      fuente: 'determinista',
      modelo: 'motor-analitico-d1 (respaldo local)',
      generadoEn: new Date().toISOString(),
    },
    cached: false,
  };
}

/**
 * Enrutador Híbrido Nivel 0 (0 Neurons) -> Nivel 1 (Workers AI 8B) -> Fallback
 * Reutilizable desde Web Chat, Telegram y WhatsApp (Fase 3) sin acoplar lógica a un solo canal.
 */
export async function handleVictoriaPatientChat(params: {
  env: VictoriaAiEnv;
  message: string;
  history?: Array<{ sender: 'user' | 'ai'; text: string }>;
  context: VictoriaClinicContext;
  hoyVeIso: string;
  maxDailyChat?: number;
}): Promise<VictoriaChatReply> {
  const { env, context, hoyVeIso } = params;
  const cleanMsg = String(params.message || '').trim().slice(0, 500);
  const lower = cleanMsg.toLowerCase();

  // NIVEL 0 (0 Neurons — instantáneo y 100% preciso con datos vivos de D1)
  if (/(dolor|urgencia|inflama|sangr|hinch|absceso|emergencia|fractur)/i.test(lower)) {
    return {
      reply: `⚠️ Si presentas dolor agudo, inflamación o sangrado, te recomendamos atención prioritaria en ${context.sedeNombre}. Evita automedicarte o colocar aspirina sobre la encía; aplica frío local externo 10 minutos y reserva hoy mismo en modalidad "Urgencia / Dolor" o escríbenos directo al ${context.sedeTelefono}.`,
      intent: 'urgencia',
      level: 'nivel_0_d1',
      modelUsed: 'reglas-d1-urgencias',
      requiresHuman: true,
      quickActions: ['¿Cómo reservo una cita?', 'Ubicación exacta de la sede'],
    };
  }

  if (/(ubica|direcci[oó]n|d[oó]nde est[aá]n|c[oó]mo llegar)/i.test(lower)) {
    return {
      reply: `📍 Nuestra sede ${context.sedeNombre} está ubicada en: ${context.sedeDireccion}. Teléfono / WhatsApp de recepción: ${context.sedeTelefono}.`,
      intent: 'ubicacion',
      level: 'nivel_0_d1',
      modelUsed: 'reglas-d1-sedes',
      requiresHuman: false,
      quickActions: ['¿Cuáles son los métodos de pago?', 'Precios y tasa BCV hoy'],
    };
  }

  if (/(pago|m[eé]todo|bcv|tasa|bol[ií]var|binance|efectivo|transferencia|pago m[oó]vil)/i.test(lower)) {
    return {
      reply: `💳 Aceptamos Pago Móvil, Efectivo USD, Efectivo Bs., Punto de Venta, Transferencia y Binance Pay. Los pagos en bolívares se calculan a la tasa oficial BCV vigente hoy (${context.tasaBcv.toFixed(2)} Bs/$) sin recargos adicionales. También ofrecemos opción de abono parcial en tratamientos integrales.`,
      intent: 'pagos',
      level: 'nivel_0_d1',
      modelUsed: 'reglas-d1-bcv',
      requiresHuman: false,
      quickActions: ['¿Qué incluye la evaluación?', 'Precios referenciales'],
    };
  }

  if (/(precio|costo|arancel|cu[aá]nto cuesta|tarifa|evaluaci[oó]n|incluye)/i.test(lower)) {
    const topTrats = context.tratamientosDestacados.slice(0, 4);
    const listStr =
      topTrats.length > 0
        ? topTrats
            .map((t) => `• ${t.nombre}: $${t.costoUsd.toFixed(2)} USD (≈ ${(t.costoUsd * context.tasaBcv).toLocaleString('es-VE', { maximumFractionDigits: 0 })} Bs.)`)
            .join('\n')
        : '• Evaluación Integral + Odontograma FDI + RVG: $25 USD\n• Profilaxis Ultrasónica: $35 USD\n• Restauración en Resina: desde $40 USD';

    return {
      reply: `🦷 Referenciales vigentes en ${context.sedeNombre} (BCV ${context.tasaBcv.toFixed(2)} Bs/$):\n${listStr}\n\nEl presupuesto definitivo se confirma en consulta según diagnóstico clínico.`,
      intent: 'tarifas',
      level: 'nivel_0_d1',
      modelUsed: 'reglas-d1-catalogo',
      requiresHuman: false,
      quickActions: ['¿Cómo reservo una cita?', '¿Cuáles son los métodos de pago?'],
    };
  }

  if (/(humano|recepci[oó]n|reclamo|queja|hablar con|asesor|persona)/i.test(lower)) {
    return {
      reply: `👩‍💼 Con gusto te conecto con nuestro equipo humano en recepción de ${context.sedeNombre}. Puedes comunicarte directo por WhatsApp o llamada al ${context.sedeTelefono} y te atenderemos de inmediato.`,
      intent: 'reserva',
      level: 'nivel_0_d1',
      modelUsed: 'reglas-d1-handoff',
      requiresHuman: true,
      quickActions: ['Ubicación exacta de la sede'],
    };
  }

  // NIVEL 1: Cloudflare Workers AI (Llama 3.1 8B) para consultas libres
  const quota = await consumeVictoriaDailyQuota(env.CACHE, 'chat', hoyVeIso, params.maxDailyChat ?? 250, env.DB);
  const systemPrompt = `Eres VictorIA, asistente virtual amable y profesional de OdontoSalud (${context.sedeNombre}, Aragua, Venezuela).
Datos reales de la clínica:
- Dirección: ${context.sedeDireccion}
- Teléfono/WhatsApp: ${context.sedeTelefono}
- Tasa oficial BCV hoy: ${context.tasaBcv.toFixed(2)} Bs/$
- Staff disponible: ${context.odontologosNombres.slice(0, 5).join(', ') || 'Equipo Odontológico OdontoSalud'}
Reglas estrictas:
1. Responde en español, máximo 3-4 frases claras y empáticas.
2. NUNCA recetes medicamentos, antibióticos ni emitas diagnósticos médicos definitivos.
3. NUNCA inventes horarios exactos ni solicites datos sensibles innecesarios; invita a agendar por el portal de citas o WhatsApp ${context.sedeTelefono}.`;

  const recentHistory = (params.history || []).slice(-4).map((m) => ({
    role: m.sender === 'user' ? 'user' : 'assistant',
    content: String(m.text || '').slice(0, 260),
  }));

  if (quota.allowed && env.AI && typeof env.AI.run === 'function') {
    try {
      const res = await env.AI.run('@cf/meta/llama-3.1-8b-instruct', {
        messages: [
          { role: 'system', content: systemPrompt },
          ...recentHistory,
          { role: 'user', content: cleanMsg },
        ],
        max_tokens: 190,
        temperature: 0.35,
      });
      const text = String(res?.response || res?.result?.response || '').trim();
      if (text) {
        return {
          reply: text,
          intent: 'general',
          level: 'nivel_1_workers_ai',
          modelUsed: '@cf/meta/llama-3.1-8b-instruct',
          requiresHuman: false,
        };
      }
    } catch {}
  }

  // NIVEL 2: Fallback gratuito externo si existe clave
  if (quota.allowed) {
    const ext = await callOptionalExternalTextLlm(env, systemPrompt, cleanMsg, 190);
    if (ext) {
      return {
        reply: ext.text,
        intent: 'general',
        level: 'nivel_2_fallback_externo',
        modelUsed: ext.model,
        requiresHuman: false,
      };
    }
  }

  // NIVEL 3: Respaldo determinista siempre operativo
  return {
    reply: `Con gusto puedo orientarte sobre tratamientos, aranceles a tasa BCV (${context.tasaBcv.toFixed(2)} Bs/$) y citas en ${context.sedeNombre} con ${context.odontologosNombres[0] || 'nuestro equipo odontológico'}. Para atención personalizada inmediata también puedes escribirnos al ${context.sedeTelefono}.`,
    intent: 'general',
    level: 'nivel_3_determinista',
    modelUsed: 'respaldo-determinista-d1',
    requiresHuman: false,
    quickActions: ['¿Qué incluye la evaluación?', '¿Cuáles son los métodos de pago?', 'Ubicación exacta de la sede'],
  };
}
