// Llamadas a la API de GoHighLevel (LeadConnector) con la llave de cada subcuenta.

const BASE = 'https://services.leadconnectorhq.com';

async function llamar(token, metodo, ruta, { query, cuerpo, version = '2021-04-15' } = {}) {
  const url = new URL(BASE + ruta);
  if (query) for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) url.searchParams.set(k, v);
  const r = await fetch(url, {
    method: metodo,
    headers: {
      Authorization: `Bearer ${token}`,
      Version: version,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': 'agentes-dm/1.0',
    },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const texto = await r.text();
  let datos;
  try { datos = texto ? JSON.parse(texto) : {}; } catch { datos = { crudo: texto.slice(0, 300) }; }
  if (!r.ok) {
    const e = new Error(`GHL ${metodo} ${ruta} respondió ${r.status}: ${JSON.stringify(datos).slice(0, 300)}`);
    e.status = r.status;
    throw e;
  }
  return datos;
}

export async function conversacionesRecientes(token, locationId, limite = 40) {
  const d = await llamar(token, 'GET', '/conversations/search', {
    query: { locationId, limit: limite, sortBy: 'last_message_date', sort: 'desc' },
  });
  return d.conversations || [];
}

export async function mensajes(token, convId, tipo, limite = 60) {
  const d = await llamar(token, 'GET', `/conversations/${convId}/messages`, { query: { limit: limite, type: tipo } });
  const lista = (d.messages && d.messages.messages) || [];
  return lista.sort((a, b) => Date.parse(a.dateAdded) - Date.parse(b.dateAdded));
}

export async function contacto(token, contactId) {
  const d = await llamar(token, 'GET', `/contacts/${contactId}`, { version: '2021-07-28' });
  return d.contact || {};
}

// tipo: 'IG' (Instagram) o 'WhatsApp'.
export async function enviar(token, contactId, texto, tipo = 'IG', adjuntos = []) {
  const cuerpo = { type: tipo, contactId };
  if (texto) cuerpo.message = texto;
  if (adjuntos.length) cuerpo.attachments = adjuntos;
  return llamar(token, 'POST', '/conversations/messages', { cuerpo });
}

// Citas del contacto. GHL las da en la hora de la subcuenta ("2026-12-03 16:00:00"), sin zona.
export async function citas(token, contactId) {
  const d = await llamar(token, 'GET', `/contacts/${contactId}/appointments`, { version: '2021-07-28' });
  return d.events || [];
}

export async function zonaHoraria(token, locationId) {
  const d = await llamar(token, 'GET', `/locations/${locationId}`, { version: '2021-07-28' });
  return (d.location || d).timezone || 'UTC';
}

export async function agregarEtiquetas(token, contactId, etiquetas) {
  if (!etiquetas.length) return;
  return llamar(token, 'POST', `/contacts/${contactId}/tags`, { cuerpo: { tags: etiquetas }, version: '2021-07-28' });
}

// ---- Agenda (Lexyn): horarios libres, crear la cita y dejar los datos en el contacto.

// Horarios libres de un calendario, en la zona pedida: { "2026-12-04": ["2026-12-04T10:00:00-05:00", …] }
export async function horariosLibres(token, calendarioId, desdeMs, hastaMs, zona) {
  const d = await llamar(token, 'GET', `/calendars/${calendarioId}/free-slots`, {
    query: { startDate: desdeMs, endDate: hastaMs, timezone: zona },
  });
  const dias = {};
  for (const [dia, v] of Object.entries(d)) if (/^\d{4}-\d{2}-\d{2}$/.test(dia) && v && Array.isArray(v.slots)) dias[dia] = v.slots;
  return dias;
}

export async function crearCita(token, { calendarId, locationId, contactId, startTime, endTime, title }) {
  return llamar(token, 'POST', '/calendars/events/appointments', {
    cuerpo: { calendarId, locationId, contactId, startTime, endTime, title, appointmentStatus: 'confirmed', toNotify: false },
  });
}

export async function actualizarContacto(token, contactId, campos) {
  return llamar(token, 'PUT', `/contacts/${contactId}`, { cuerpo: campos, version: '2021-07-28' });
}

export async function crearNota(token, contactId, texto) {
  return llamar(token, 'POST', `/contacts/${contactId}/notes`, { cuerpo: { body: texto }, version: '2021-07-28' });
}

// Citas de un calendario entre dos momentos (ms).
export async function eventosCalendario(token, locationId, calendarId, desdeMs, hastaMs) {
  const d = await llamar(token, 'GET', '/calendars/events', { query: { locationId, calendarId, startTime: desdeMs, endTime: hastaMs } });
  return d.events || [];
}
