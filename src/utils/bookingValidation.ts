export type CedulaTipo = 'V' | 'E' | 'J' | 'G' | 'P';

export interface NuevoPacienteValidationInput {
  cedulaTipo: CedulaTipo;
  cedulaNumero: string;
  nombres: string;
  sexo: string;
  fechaNacimiento: string;
  telefono: string;
  email: string;
}

export interface NuevoPacienteValidationResult {
  isValid: boolean;
  firstError: string | null;
  errors: {
    cedula?: string;
    nombres?: string;
    sexo?: string;
    fechaNacimiento?: string;
    telefono?: string;
    email?: string;
  };
}

const NAME_ALLOWED_RE = /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ'\s.-]+$/;
const PHONE_ALLOWED_RE = /^[0-9+\-\s()]+$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Valida formato y completitud del registro inicial de paciente nuevo en #reserva.
 */
export function validateNuevoPacienteForm(
  input: NuevoPacienteValidationInput,
  todayIso: string = new Date().toISOString().slice(0, 10)
): NuevoPacienteValidationResult {
  const errors: NuevoPacienteValidationResult['errors'] = {};

  const rawCed = (input.cedulaNumero || '').trim();
  if (input.cedulaTipo === 'P') {
    const cleanPassport = rawCed.replace(/[^A-Za-z0-9]/g, '');
    if (cleanPassport.length < 5 || cleanPassport.length > 14) {
      errors.cedula = 'Ingresa un pasaporte válido (5 a 14 caracteres alfanuméricos).';
    }
  } else {
    const digitsCed = rawCed.replace(/\D/g, '');
    if (!/^\d{6,9}$/.test(digitsCed) || /[A-Za-z]/.test(rawCed)) {
      errors.cedula = 'Ingresa una cédula válida (6 a 9 dígitos numéricos).';
    }
  }

  const cleanNombres = (input.nombres || '').trim().replace(/\s+/g, ' ');
  const nameWords = cleanNombres.split(' ').filter((w) => w.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g, '').length >= 2);
  if (!cleanNombres || !NAME_ALLOWED_RE.test(cleanNombres) || nameWords.length < 2) {
    errors.nombres = 'Ingresa nombre y apellido completos (solo letras, mínimo 2 palabras).';
  }

  if (!['Femenino', 'Masculino', 'Otro'].includes((input.sexo || '').trim())) {
    errors.sexo = 'Selecciona el sexo del paciente.';
  }

  const dob = (input.fechaNacimiento || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
    errors.fechaNacimiento = 'Ingresa tu fecha de nacimiento completa.';
  } else {
    const [y, m, d] = dob.split('-').map(Number);
    const parsed = new Date(Date.UTC(y, m - 1, d));
    const isRealDate =
      parsed.getUTCFullYear() === y &&
      parsed.getUTCMonth() === m - 1 &&
      parsed.getUTCDate() === d;
    if (!isRealDate || y < 1905 || dob > todayIso) {
      errors.fechaNacimiento = 'La fecha de nacimiento debe ser real y no futura (año >= 1905).';
    }
  }

  const cleanTel = (input.telefono || '').trim();
  const telDigits = cleanTel.replace(/\D/g, '');
  if (!cleanTel || !PHONE_ALLOWED_RE.test(cleanTel) || telDigits.length < 10 || telDigits.length > 15) {
    errors.telefono = 'Ingresa un WhatsApp válido (10 a 15 dígitos, ej. +58 412-0000000).';
  }

  const cleanEmail = (input.email || '').trim();
  if (cleanEmail && !EMAIL_RE.test(cleanEmail)) {
    errors.email = 'El formato del correo electrónico no es válido.';
  }

  const firstError =
    errors.cedula ||
    errors.nombres ||
    errors.sexo ||
    errors.fechaNacimiento ||
    errors.telefono ||
    errors.email ||
    null;

  return {
    isValid: !firstError,
    firstError,
    errors,
  };
}
