import React, { useState } from 'react';
import { ApiClient } from '../../services/api';
import { buildLandingReturnHref } from '../../utils/publicPortalUrl';

export const ConfirmarCitaPublicView: React.FC = () => {
  const params = (() => {
    if (typeof window === 'undefined') return { id: '', cedula: '' };
    const hashQuery = window.location.hash.includes('?') ? window.location.hash.split('?')[1] : '';
    const hp = new URLSearchParams(hashQuery);
    const sp = new URLSearchParams(window.location.search);
    return {
      id: (hp.get('id') || sp.get('id') || '').trim(),
      cedula: (hp.get('p') || sp.get('p') || '').trim(),
    };
  })();

  const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [message, setMessage] = useState<string>('');
  const [detalle, setDetalle] = useState<{
    pacienteNombre?: string;
    doctorNombre?: string;
    fechaCita?: string;
    horaInicio?: string;
    sedeId?: string;
  } | null>(null);

  const handleConfirmar = async () => {
    if (!params.id || !params.cedula) {
      setStatus('error');
      setMessage('El enlace de confirmación no contiene los datos completos de la cita.');
      return;
    }

    setStatus('loading');
    const res = await ApiClient.confirmarCitaPorEnlace(params.id, params.cedula);
    if (!res.success) {
      setStatus('error');
      setMessage(res.error || 'No se pudo confirmar tu cita. Verifica con recepción.');
      return;
    }

    setDetalle(res.cita || null);
    setStatus('success');
    setMessage('Tu asistencia ha sido confirmada. El odontólogo y recepción ya fueron notificados.');

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('odontosalud_cita_confirmada', {
          detail: {
            citaId: params.id,
            pacienteNombre: res.cita?.pacienteNombre || 'Paciente',
            doctorNombre: res.cita?.doctorNombre || 'Odontólogo',
            fechaCita: res.cita?.fechaCita || '',
            horaInicio: res.cita?.horaInicio || '',
            sedeId: res.cita?.sedeId || 'victoria',
          },
        })
      );
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-teal-50 via-white to-emerald-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-3xl border border-white/80 bg-white/85 backdrop-blur-xl shadow-2xl p-6 sm:p-8 text-center space-y-5">
        <img
          src="/brand/logo-odontosalud-vertical.png"
          alt="OdontoSalud La Victoria"
          className="h-16 w-auto mx-auto object-contain"
        />

        {status === 'success' ? (
          <div className="space-y-4">
            <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
              <span className="material-symbols-outlined text-[36px]">check_circle</span>
            </div>
            <h1 className="font-display font-black text-xl text-emerald-950">
              ¡Cita Confirmada (Paciente Citado)!
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed">{message}</p>
            {detalle && (
              <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3.5 text-left text-xs space-y-1">
                <p><strong>Paciente:</strong> {detalle.pacienteNombre}</p>
                <p><strong>Odontólogo:</strong> {detalle.doctorNombre}</p>
                <p><strong>Fecha y Hora:</strong> {detalle.fechaCita} • {detalle.horaInicio}</p>
                <p><strong>Sede:</strong> {detalle.sedeId === 'tovar' ? 'Colonia Tovar' : 'La Victoria'}</p>
              </div>
            )}
            <a
              href={buildLandingReturnHref()}
              className="inline-flex items-center justify-center gap-2 w-full py-3 px-4 rounded-2xl bg-dental-deep-navy hover:bg-primary text-white text-xs font-bold transition-all"
            >
              <span>Ir al Portal OdontoSalud</span>
              <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
            </a>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center mx-auto">
              <span className="material-symbols-outlined text-[30px]">event_available</span>
            </div>
            <h1 className="font-display font-black text-xl text-dental-deep-navy">
              Confirmación de Cita OdontoSalud
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed">
              Pulsa el botón verde para confirmar tu asistencia de forma inmediata y notificar a tu odontólogo.
            </p>
            {params.cedula && (
              <div className="inline-block px-3 py-1 rounded-full bg-slate-100 text-slate-700 text-[11px] font-mono font-bold">
                Documento: {params.cedula}
              </div>
            )}
            {status === 'error' && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
                {message}
              </div>
            )}
            <button
              type="button"
              onClick={handleConfirmar}
              disabled={status === 'loading'}
              className="w-full py-3.5 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm shadow-lg active:scale-95 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-[20px]">verified</span>
              <span>
                {status === 'loading' ? 'Confirmando asistencia...' : 'Confirmar Mi Cita (Pasar a Citado)'}
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
