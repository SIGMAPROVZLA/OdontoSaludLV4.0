import type { InformeCompletoPayload, VictoriaPersonaTone } from '../types/clinical';
import {
  clearVictoriaSessionMemory,
  generateVictoriaExecutiveAnalysis,
  handleVictoriaPatientChat,
  type VictoriaAiEnv,
  type VictoriaChatReply,
  type VictoriaClinicContext,
} from './victoriaCore';

export interface VictoriaMessagingEnv extends VictoriaAiEnv {
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  TELEGRAM_ALLOWED_CHAT_IDS?: string;
  WHATSAPP_ACCESS_TOKEN?: string;
  WHATSAPP_PHONE_NUMBER_ID?: string;
  WHATSAPP_VERIFY_TOKEN?: string;
  WHATSAPP_APP_SECRET?: string;
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Envío ligero a Telegram Bot API vía fetch() nativo (cero SDKs pesados)
 */
export async function sendTelegramMessage(
  botToken: string | undefined,
  chatId: string | number,
  text: string
): Promise<boolean> {
  if (!botToken || !chatId || !text.trim()) return false;
  const chatIdStr = String(chatId);
  const chatIdMasked = chatIdStr.length > 4 ? `***${chatIdStr.slice(-4)}` : '***';
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatIdStr,
        text: text.slice(0, 4000),
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
    });
    if (!res.ok) {
      console.error(
        JSON.stringify({
          event: 'tg_send_failed',
          status: res.status,
          chatIdMasked,
        })
      );
    }
    return res.ok;
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'tg_send_exception',
        chatIdMasked,
        error: err instanceof Error ? err.message : String(err),
      })
    );
    return false;
  }
}

/**
 * Envío ligero a Meta WhatsApp Cloud API vía fetch() nativo (cero SDKs pesados)
 */
export async function sendWhatsAppTextMessage(params: {
  accessToken?: string;
  phoneNumberId?: string;
  to: string;
  text: string;
}): Promise<boolean> {
  if (!params.accessToken || !params.phoneNumberId || !params.to || !params.text.trim()) return false;
  try {
    const res = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(params.phoneNumberId)}/messages`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.accessToken}`,
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: params.to.replace(/[^0-9]/g, ''),
          type: 'text',
          text: {
            preview_url: false,
            body: params.text.slice(0, 4096),
          },
        }),
      }
    );
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Verificación opcional de firma HMAC-SHA256 de Meta (X-Hub-Signature-256)
 */
export async function verifyMetaWebhookSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  appSecret: string | undefined
): Promise<boolean> {
  if (!appSecret) return true; // si no se configuró app secret, no bloquea en pruebas iniciales
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) return false;
  try {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw',
      enc.encode(appSecret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const sig = await crypto.subtle.sign('HMAC', key, enc.encode(rawBody));
    const hex = Array.from(new Uint8Array(sig))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return timingSafeStringEqual(`sha256=${hex}`, signatureHeader);
  } catch {
    return false;
  }
}

export function isTelegramChatAllowed(chatId: string | number, allowedListRaw?: string): boolean {
  const allowed = (allowedListRaw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowed.length === 0) return false;
  return allowed.includes(String(chatId));
}

/**
 * Idempotencia de Telegram por update_id.
 * Prioriza Cloudflare D1 (INSERT OR IGNORE + meta.changes) para atomicidad real
 * entre POPs; mantiene KV como fallback si no hay DB disponible.
 */
export async function claimTelegramUpdateId(
  cache: KVNamespace | undefined,
  updateId: number | string,
  db?: D1Database
): Promise<boolean> {
  if (db) {
    try {
      const res = await db
        .prepare(`INSERT OR IGNORE INTO victoria_tg_updates (update_id) VALUES (?1)`)
        .bind(Number(updateId))
        .run();
      const changes = res?.meta?.changes ?? 0;
      if (changes === 1 && Math.random() < 0.05) {
        await db
          .prepare(`DELETE FROM victoria_tg_updates WHERE created_at < datetime('now', '-7 days')`)
          .run();
      }
      return changes === 1;
    } catch (err) {
      console.error(
        JSON.stringify({
          event: 'tg_idempotency_d1_error',
          updateId: Number(updateId) || String(updateId),
          error: err instanceof Error ? err.message : String(err),
        })
      );
    }
  }

  if (!cache) return true;
  const key = `tg:upd:${updateId}`;
  try {
    const existing = await cache.get(key);
    if (existing) return false;
    await cache.put(key, '1', { expirationTtl: 86400 });
    return true;
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'tg_idempotency_kv_error',
        updateId: Number(updateId) || String(updateId),
        error: err instanceof Error ? err.message : String(err),
      })
    );
    return true;
  }
}

/**
 * Lock anti-ráfaga de 15s en KV para WhatsApp (regla whatsapp-hono-expert)
 * Si el usuario manda múltiples mensajes seguidos, acumula en buffer KV.
 */
export async function acquireWhatsAppBurstLock(
  cache: KVNamespace | undefined,
  phone: string,
  text: string
): Promise<{ acquired: boolean; combinedText: string }> {
  const cleanPhone = phone.replace(/[^0-9]/g, '');
  if (!cache || !cleanPhone) {
    return { acquired: true, combinedText: text };
  }
  const lockKey = `lock:chat:whatsapp:${cleanPhone}`;
  const bufKey = `buf:chat:whatsapp:${cleanPhone}`;
  try {
    const isLocked = await cache.get(lockKey);
    if (isLocked) {
      const prev = (await cache.get(bufKey)) || '';
      const merged = prev ? `${prev}\n${text}` : text;
      await cache.put(bufKey, merged.slice(0, 1200), { expirationTtl: 60 });
      return { acquired: false, combinedText: merged };
    }
    await cache.put(lockKey, '1', { expirationTtl: 15 });
    const buffered = (await cache.get(bufKey)) || '';
    if (buffered) {
      await cache.delete(bufKey);
      return { acquired: true, combinedText: `${buffered}\n${text}`.slice(0, 1200) };
    }
    return { acquired: true, combinedText: text };
  } catch {
    return { acquired: true, combinedText: text };
  }
}

function escapeTgHtml(v: string): string {
  return String(v || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function formatTelegramExecutiveSummary(report: InformeCompletoPayload): string {
  const fin = report.resumenFinanciero;
  return [
    `📊 <b>ODONTOSALUD • RESUMEN EJECUTIVO</b>`,
    `🏥 ${escapeTgHtml(report.meta.sedeLabel)}`,
    `📅 ${escapeTgHtml(report.meta.desde)} al ${escapeTgHtml(report.meta.hasta)} • BCV: <b>${report.meta.tasaBcv.toFixed(2)} Bs/$</b>`,
    `🎯 Score Salud: <b>${report.scoreGlobal.puntaje}/100</b> (${escapeTgHtml(report.scoreGlobal.etiqueta)})`,
    ``,
    `💰 Ingresos: <b>$${fin.ingresosUsd.toFixed(2)} USD</b>`,
    `🧾 Egresos: <b>-$${fin.egresosUsd.toFixed(2)} USD</b>`,
    `📈 Balance Neto: <b>$${fin.balanceNetoUsd.toFixed(2)} USD</b> (Margen ${fin.margenNetoPct.toFixed(1)}%)`,
    `💳 Por Cobrar: <b>$${report.carteraDeudores.totalPorCobrarUsd.toFixed(2)} USD</b> (${report.carteraDeudores.cantidadDeudores} pac.)`,
    `🦷 Citas: ${report.embudoAgenda.completadas} completadas / ${report.embudoAgenda.total} total (No-Show ${report.embudoAgenda.tasaNoShowPct.toFixed(1)}%)`,
    ``,
    `📍 LV: $${fin.porSede.victoria.ingresosUsd.toFixed(2)} | Tovar: $${fin.porSede.tovar.ingresosUsd.toFixed(2)}`,
  ].join('\n');
}

export function formatTelegramDebtorsSummary(report: InformeCompletoPayload): string {
  const top = report.carteraDeudores.topDeudores.slice(0, 8);
  if (top.length === 0) {
    return `✅ <b>Cartera al día</b>\nNo hay pacientes con saldo pendiente activo en D1.`;
  }
  const lines = top.map(
    (d, i) =>
      `${i + 1}. <b>${escapeTgHtml(d.pacienteNombre)}</b> — <b>$${d.saldoPendienteUsd.toFixed(2)}</b> (${escapeTgHtml(d.procedimiento)}, ${d.sedeId === 'tovar' ? 'Tovar' : 'LV'})`
  );
  return [
    `💳 <b>CARTERA POR COBRAR ($${report.carteraDeudores.totalPorCobrarUsd.toFixed(2)} USD)</b>`,
    ...lines,
  ].join('\n');
}

export async function handleTelegramCommand(params: {
  env: VictoriaMessagingEnv;
  text: string;
  hoyVeIso: string;
  loadReport: (periodo: 'hoy' | 'semana' | 'mes') => Promise<InformeCompletoPayload>;
  clinicContext: VictoriaClinicContext;
  sessionId?: string;
  maxDailyChat?: number;
  customGuidelines?: string;
  botName?: string;
  personaTone?: VictoriaPersonaTone;
  onChatReply?: (reply: VictoriaChatReply) => void;
}): Promise<string> {
  const clean = params.text.trim();
  const cmd = clean.toLowerCase().split(/\s+/)[0];

  if (cmd === '/start' || cmd === '/ayuda' || cmd === '/help') {
    return [
      `🤖 <b>${escapeTgHtml(params.botName || 'VictorIA')} • Copiloto Gerencial OdontoSalud</b>`,
      `Comandos disponibles:`,
      `• /resumen — Cifras de hoy (Ambas Sedes)`,
      `• /semana — Balance y KPIs últimos 7 días`,
      `• /mes — Informe ejecutivo últimos 30 días`,
      `• /deudores — Top saldos pendientes activos`,
      `• /analisis — Dictamen financiero-operativo redactado por VictorIA`,
      `• /nueva — Reiniciar memoria de la conversación`,
      `También puedes escribir cualquier consulta libre.`,
    ].join('\n');
  }

  if (cmd === '/nueva' || cmd === '/reset') {
    await clearVictoriaSessionMemory(params.env.CACHE, 'telegram', params.sessionId);
    return `🔄 Memoria reiniciada. Empecemos una nueva conversación en OdontoSalud.`;
  }

  if (cmd === '/resumen' || cmd === '/hoy') {
    const rep = await params.loadReport('hoy');
    return formatTelegramExecutiveSummary(rep);
  }

  if (cmd === '/semana') {
    const rep = await params.loadReport('semana');
    return formatTelegramExecutiveSummary(rep);
  }

  if (cmd === '/mes') {
    const rep = await params.loadReport('mes');
    return formatTelegramExecutiveSummary(rep);
  }

  if (cmd === '/deudores') {
    const rep = await params.loadReport('mes');
    return formatTelegramDebtorsSummary(rep);
  }

  if (cmd === '/analisis') {
    const rep = await params.loadReport('semana');
    const ai = await generateVictoriaExecutiveAnalysis({
      env: params.env,
      report: rep,
      hoyVeIso: params.hoyVeIso,
    });
    const d = ai.diagnostico;
    const ajustes = d.ajustes7Dias
      .map((a, i) => `${i + 1}. ${escapeTgHtml(a.accion)} <i>(${escapeTgHtml(a.responsable)})</i>`)
      .join('\n');
    return [
      `✨ <b>DICTAMEN VICTOR-IA (${d.fuente === 'victoria_ai' ? 'Edge AI' : 'Motor D1'})</b>`,
      escapeTgHtml(d.resumenEjecutivo),
      ``,
      `<b>Plan de 7 días:</b>`,
      ajustes,
    ].join('\n');
  }

  const chatReply = await handleVictoriaPatientChat({
    env: params.env,
    message: clean,
    hoyVeIso: params.hoyVeIso,
    context: params.clinicContext,
    sessionId: params.sessionId,
    canal: 'telegram',
    maxDailyChat: params.maxDailyChat,
    customGuidelines: params.customGuidelines,
    botName: params.botName,
    personaTone: params.personaTone,
  });
  params.onChatReply?.(chatReply);
  return escapeTgHtml(chatReply.reply);
}

/**
 * Push automático opcional a Telegram SuperAdmin cuando se registra un Cierre de Caja
 */
export async function notifyTelegramCierreCaja(
  env: VictoriaMessagingEnv,
  payload: {
    id: string;
    sedeLabel: string;
    fecha: string;
    turno: string;
    totalUsd: number;
    totalBs: number;
    tasaBcv: number;
    cerradoPor: string;
  }
): Promise<void> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_ALLOWED_CHAT_IDS) return;
  const chatIds = env.TELEGRAM_ALLOWED_CHAT_IDS.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (chatIds.length === 0) return;

  const msg = [
    `🔒 <b>CIERRE DE CAJA AUDITADO D1</b>`,
    `🏥 ${escapeTgHtml(payload.sedeLabel)} • ${escapeTgHtml(payload.turno)}`,
    `📅 ${escapeTgHtml(payload.fecha)} • Ref: <code>${escapeTgHtml(payload.id)}</code>`,
    `💰 Total: <b>$${payload.totalUsd.toFixed(2)} USD</b> (Bs. ${payload.totalBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`,
    `💱 BCV: ${payload.tasaBcv.toFixed(2)} Bs/$ • Cajero: ${escapeTgHtml(payload.cerradoPor)}`,
  ].join('\n');

  await Promise.all(chatIds.map((id) => sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, id, msg)));
}
