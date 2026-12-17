// Asistente de reportes de Lexyn: avisa por WhatsApp al equipo (cfg.reportes.destinatarios).
// Tono: muy profesional, atento y amable; trato de usted.
// Ojo: WhatsApp solo deja escribir libremente dentro de las 24 h siguientes al último mensaje de
// cada destinatario. El resumen de la mañana pide un "recibido" para mantener abierto el canal.
import * as ghl from './ghl.js';

const HORA = 60 * 60 * 1000;
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const LUGAR = { showroom: 'asesoría personalizada en el showroom', virtual: 'asesoría por videollamada' };

function hora12(hhmm) {
  let [h, m] = hhmm.split(':').map(Number);
  const suf = h >= 12 ? 'p. m.' : 'a. m.';
  h = h % 12 || 12;
  return `${h}:${String(m).padStart(2, '0')} ${suf}`;
}

// "2026-12-12 13:00" -> "sábado 12 de diciembre, 1:00 p. m."
export function fechaBonita(cuando) {
  const [d, h] = cuando.split(' ');
  const f = new Date(`${d}T12:00:00Z`);
  return `${DIAS[f.getUTCDay()]} ${f.getUTCDate()} de ${MESES[f.getUTCMonth()]}, ${hora12(h)}`;
}

function partesLocales(cfg, ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: cfg.zona_horaria, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { dia: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour === '24' ? '00' : p.hour}:${p.minute}` };
}

// Lo que escribió el cliente, en corto, para que la asesora sepa qué busca.
export function loQueBusca(lista, max = 4) {
  const textos = lista.filter((m) => m.quien === 'persona' && m.texto).map((m) => m.texto.replace(/\s+/g, ' ').trim());
  return textos.slice(-max).map((t) => `"${t.length > 140 ? t.slice(0, 137) + '…' : t}"`).join(' · ') || 'sin detalles por escrito';
}

async function enviar(env, cfg, token, texto) {
  const r = cfg.reportes;
  if (!r || !r.activo || !r.destinatarios?.length) return;
  for (const contactId of r.destinatarios) {
    try {
      await ghl.enviar(token, contactId, texto, 'WhatsApp');
    } catch (e) {
      try { await env.DB.prepare('INSERT INTO eventos (fecha, clienta, nivel, texto) VALUES (?, ?, ?, ?)').bind(Date.now(), cfg.id, 'error', `reporte por WhatsApp a ${contactId}: ${e.message}`.slice(0, 1000)).run(); } catch { /* nada */ }
    }
  }
}

export async function avisarCita(env, cfg, token, { nombre, agenda, lista }) {
  const texto = [
    'Nueva cita agendada por Camila',
    '',
    `Cliente: ${agenda.nombre}${nombre && nombre !== agenda.nombre ? ` (Instagram: ${nombre})` : ''}`,
    `Cita: ${LUGAR[agenda.tipo] || agenda.tipo}`,
    `Fecha: ${fechaBonita(agenda.cuando)}`,
    `WhatsApp del cliente: ${agenda.whatsapp}`,
    `Lo que busca: ${loQueBusca(lista)}`,
    '',
    'Le agradezco asignar una asesora y pedirle que le escriba al cliente antes de la cita, como se le prometió. Muchas gracias.',
  ].join('\n');
  await enviar(env, cfg, token, texto);
}

export async function avisarHumano(env, cfg, token, { nombre, motivo, lista, camilaSigue = false }) {
  const texto = [
    'Un cliente necesita la atención de una persona del equipo',
    '',
    `Cliente: ${nombre || 'sin nombre'} (Instagram)`,
    `Motivo: ${motivo}`,
    `Lo último que escribió: ${loQueBusca(lista, 3)}`,
    '',
    camilaSigue
      ? 'El cliente se quedó sin respuesta. Le agradezco que alguien del equipo le escriba hoy desde Instagram. Muchas gracias.'
      : 'Camila ya no le responderá en ese chat. Le agradezco que alguien del equipo le escriba hoy desde Instagram. Muchas gracias.',
  ].join('\n');
  await enviar(env, cfg, token, texto);
}

export async function avisarProblema(env, cfg, token, detalle) {
  // Como máximo un aviso de problema cada 3 horas.
  const ultimo = await env.DB.prepare("SELECT MAX(fecha) f FROM eventos WHERE clienta = ? AND nivel = 'reporte' AND texto LIKE 'problema:%'").bind(cfg.id).first();
  if (ultimo && ultimo.f && Date.now() - ultimo.f < 3 * HORA) return;
  await env.DB.prepare('INSERT INTO eventos (fecha, clienta, nivel, texto) VALUES (?, ?, ?, ?)').bind(Date.now(), cfg.id, 'reporte', `problema: ${detalle}`.slice(0, 1000)).run();
  const texto = [
    'Aviso importante sobre Camila',
    '',
    detalle,
    '',
    'Ya quedó registrado para revisión. Mientras se resuelve, le sugiero revisar los mensajes de Instagram para que ningún cliente se quede sin respuesta. Le mantendré informado.',
  ].join('\n');
  await enviar(env, cfg, token, texto);
}

// Resumen de la mañana: una vez al día, a partir de cfg.reportes.resumen_hora (hora de Bogotá).
export async function resumenDiario(env, cfg, token, ahora) {
  const r = cfg.reportes;
  if (!r || !r.activo) return;
  const { dia, hora } = partesLocales(cfg, ahora);
  if (hora < (r.resumen_hora || '08:00') || hora > '11:00') return;
  const ya = await env.DB.prepare("SELECT 1 FROM eventos WHERE clienta = ? AND nivel = 'reporte' AND texto = ?").bind(cfg.id, `resumen ${dia}`).first();
  if (ya) return;
  await env.DB.prepare('INSERT INTO eventos (fecha, clienta, nivel, texto) VALUES (?, ?, ?, ?)').bind(Date.now(), cfg.id, 'reporte', `resumen ${dia}`).run();

  const desde = ahora - 24 * HORA;
  const est = await env.DB.prepare(`SELECT COUNT(DISTINCT conv_id) chats,
      SUM(estado IN ('enviado','agendado') AND entrante_id NOT LIKE '%:seg%') respuestas,
      SUM(estado = 'enviado' AND entrante_id LIKE '%:seg%') seguimientos,
      SUM(estado = 'agendado') citas, SUM(estado = 'humano') personas,
      SUM(estado = 'error' AND revision LIKE '%3 intentos%') sin_respuesta
    FROM trabajos WHERE clienta = ? AND modo = 'vivo' AND creado > ?`).bind(cfg.id, desde).first();
  const { results: nuevas } = await env.DB.prepare("SELECT marca FROM trabajos WHERE clienta = ? AND estado = 'agendado' AND creado > ?").bind(cfg.id, desde).all();

  // Citas de hoy en los calendarios de la agenda.
  const inicio = Date.parse(`${dia}T00:00:00-05:00`);
  const hoy = [];
  for (const [tipo, cal] of Object.entries(cfg.agenda?.calendarios || {})) {
    try {
      for (const ev of await ghl.eventosCalendario(token, cfg.ghl_location_id, cal.id, inicio, inicio + 24 * HORA)) {
        if (ev.appointmentStatus === 'cancelled') continue;
        hoy.push(`- ${hora12(ev.startTime.slice(11, 16))}: ${ev.title.split('·').pop().trim()} (${LUGAR[tipo] || tipo})`);
      }
    } catch { /* si falla, el resumen sale sin esta parte */ }
  }
  hoy.sort();

  const n = (x) => Number(x || 0);
  const lineas = [
    'Buenos días. Este es el resumen de Camila en Instagram de las últimas 24 horas:',
    '',
    `- Clientes atendidos: ${n(est.chats)}`,
    `- Respuestas enviadas: ${n(est.respuestas)} y seguimientos: ${n(est.seguimientos)}`,
    `- Citas agendadas: ${n(est.citas)}`,
    `- Clientes pasados a una persona del equipo: ${n(est.personas)}`,
  ];
  if (n(est.sin_respuesta)) lineas.push(`- Clientes que Camila no logró responder: ${n(est.sin_respuesta)}. Conviene revisarlos en Instagram.`);
  if (nuevas.length) {
    lineas.push('', 'Citas agendadas ayer:');
    for (const x of nuevas) {
      const c = (x.marca || '').replace(/^AGENDAR:\s*/i, '').split('|').map((s) => s.trim());
      if (c.length === 4) lineas.push(`- ${c[2]}: ${LUGAR[c[0]] || c[0]}, ${fechaBonita(c[1])}. WhatsApp ${c[3]}`);
    }
  }
  lineas.push('', hoy.length ? 'Citas para hoy:' : 'Para hoy no hay citas agendadas.', ...hoy);
  lineas.push('', 'Le agradezco confirmar con un "recibido" para mantener activo este canal y seguir enviándole los reportes. Que tenga un excelente día.');
  await enviar(env, cfg, token, lineas.join('\n'));
}
