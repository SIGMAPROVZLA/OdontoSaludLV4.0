import React, { useEffect, useRef, useState } from 'react';
import { useSede } from '../../context/SedeContext';
import { ApiClient } from '../../services/api';

interface VictoriaMessage {
  id: string;
  sender: 'ai' | 'user';
  text: string;
  timestamp: string;
  badge?: string;
}

export const VictoriaAssistantModal: React.FC = () => {
  const { sedeActiva } = useSede();
  const [isOpen, setIsOpen] = useState(false);
  const [inputText, setInputText] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const [quickQuestions, setQuickQuestions] = useState<string[]>([
    '¿Qué incluye la evaluación?',
    '¿Qué hacer en caso de dolor agudo?',
    '¿Cuáles son los métodos de pago?',
    'Ubicación exacta de la sede',
  ]);

  useEffect(() => {
    const handleOpenEvent = () => setIsOpen(true);
    window.addEventListener('open-victoria-assistant', handleOpenEvent);
    return () => window.removeEventListener('open-victoria-assistant', handleOpenEvent);
  }, []);

  const [messages, setMessages] = useState<VictoriaMessage[]>([
    {
      id: '1',
      sender: 'ai',
      text: `¡Hola! Soy VictorIA, tu asistente clínica de OdontoSalud para ${sedeActiva.nombre}. Puedo orientarte sobre dolor agudo, tarifas a tasa BCV del día, métodos de pago o cómo reservar tu cita.`,
      timestamp: 'Ahora',
      badge: 'VictorIA Edge',
    },
  ]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isTyping, isOpen]);

  const handleSend = async (textToSend?: string) => {
    const text = (textToSend ?? inputText).trim();
    if (!text || isTyping) return;

    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const userMsg: VictoriaMessage = {
      id: String(Date.now()),
      sender: 'user',
      text,
      timestamp: nowTime,
    };

    const nextHistory = [...messages, userMsg].slice(-6).map((m) => ({
      sender: m.sender,
      text: m.text,
    }));

    setMessages((prev) => [...prev, userMsg]);
    if (!textToSend) setInputText('');
    setIsTyping(true);

    try {
      const res = await ApiClient.enviarMensajeVictoria({
        message: text,
        sedeId: sedeActiva.id,
        history: nextHistory,
      });

      const badgeLabel =
        res.level === 'nivel_1_workers_ai'
          ? 'Workers AI'
          : res.level === 'nivel_0_d1'
          ? 'D1 en vivo'
          : res.level === 'nivel_2_fallback_externo'
          ? 'IA Respaldo'
          : 'VictorIA';

      const replyText =
        res.success && res.reply
          ? res.reply
          : res.error ||
            `Con gusto te atendemos en ${sedeActiva.nombre}. También puedes escribirnos directo por WhatsApp al ${sedeActiva.telefono}.`;

      setMessages((prev) => [
        ...prev,
        {
          id: String(Date.now() + 1),
          sender: 'ai',
          text: replyText,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          badge: badgeLabel,
        },
      ]);

      if (Array.isArray(res.quickActions) && res.quickActions.length > 0) {
        setQuickQuestions(res.quickActions);
      }
    } finally {
      setIsTyping(false);
    }
  };

  return (
    <>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 bg-dental-deep-navy/70 backdrop-blur-sm flex flex-col justify-end sm:justify-center items-center p-0 sm:p-4"
          onClick={() => setIsOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-surface-clean-white w-full max-w-lg rounded-t-3xl sm:rounded-2xl p-4 shadow-2xl flex flex-col gap-3 max-h-[85dvh] h-[540px] animate-in slide-in-from-bottom duration-250"
          >
            {/* Header del Chat */}
            <div className="flex items-center justify-between pb-2.5 border-b border-border-subtle shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-fuchsia-600 to-primary text-white flex items-center justify-center shadow-sm">
                  <span className="material-symbols-outlined text-[22px]">smart_toy</span>
                </div>
                <div>
                  <h4 className="font-display font-bold text-sm text-dental-deep-navy">
                    VictorIA • Asistente Dental Edge
                  </h4>
                  <p className="text-[11px] text-status-success flex items-center gap-1 font-semibold">
                    <span className="w-1.5 h-1.5 rounded-full bg-status-success animate-pulse" />
                    Conectada a D1 • {sedeActiva.nombre}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="w-8 h-8 rounded-full bg-surface-container flex items-center justify-center text-secondary hover:text-dental-deep-navy transition-colors cursor-pointer"
                aria-label="Cerrar VictorIA"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            {/* Historial de Mensajes */}
            <div ref={scrollRef} className="flex-1 overflow-y-auto space-y-3 pr-1 py-1">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col ${m.sender === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[85%] p-3 rounded-2xl text-xs leading-relaxed whitespace-pre-line ${
                      m.sender === 'user'
                        ? 'bg-primary text-surface-clean-white rounded-br-none shadow-sm'
                        : 'bg-surface-subtle-ice text-dental-deep-navy border border-border-subtle rounded-bl-none'
                    }`}
                  >
                    {m.text}
                  </div>
                  <div className="flex items-center gap-1.5 mt-0.5 px-1">
                    <span className="text-[10px] text-secondary">{m.timestamp}</span>
                    {m.badge && (
                      <span className="text-[9px] font-bold px-1.5 py-0.2 rounded-full bg-fuchsia-50 text-fuchsia-700 border border-fuchsia-200">
                        {m.badge}
                      </span>
                    )}
                  </div>
                </div>
              ))}

              {isTyping && (
                <div className="flex items-center gap-1.5 p-3 rounded-2xl bg-surface-subtle-ice w-20">
                  <span className="w-2 h-2 rounded-full bg-primary animate-bounce" />
                  <span className="w-2 h-2 rounded-full bg-primary animate-bounce [animation-delay:0.15s]" />
                  <span className="w-2 h-2 rounded-full bg-primary animate-bounce [animation-delay:0.3s]" />
                </div>
              )}
            </div>

            {/* Chips de Preguntas Frecuentes */}
            <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar shrink-0">
              {quickQuestions.map((q, idx) => (
                <button
                  key={idx}
                  type="button"
                  disabled={isTyping}
                  onClick={() => handleSend(q)}
                  className="shrink-0 text-left text-[11px] bg-surface-subtle-ice hover:bg-surface-container border border-border-subtle px-2.5 py-1.5 rounded-lg text-primary font-semibold transition-all active:scale-95 cursor-pointer"
                >
                  {q}
                </button>
              ))}
            </div>

            {/* Input de Mensaje */}
            <div className="flex items-center gap-2 pt-1 border-t border-border-subtle shrink-0">
              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSend()}
                placeholder="Escribe tu consulta dental aquí..."
                className="flex-1 h-11 px-3.5 rounded-xl bg-surface-subtle-ice text-dental-deep-navy text-xs border border-border-subtle focus:outline-none focus:ring-2 focus:ring-primary"
              />
              <button
                type="button"
                disabled={isTyping}
                onClick={() => handleSend()}
                className="w-11 h-11 rounded-xl bg-primary text-surface-clean-white flex items-center justify-center shadow-md active:scale-95 transition-transform cursor-pointer disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-[18px]">send</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
