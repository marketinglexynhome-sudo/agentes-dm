// Agenda de Lexyn. Claude no agenda: escribe la marca [AGENDAR: tipo | AAAA-MM-DD HH:MM | Nombre | WhatsApp]
// y el vigilante revisa que el horario siga libre, crea la cita en GHL y solo entonces envía la confirmación.
import * as ghl from './ghl.js';

const DIA = 24 * 60 * 60 * 1000;
const NOMBRES_DIA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

// Solo horas dentro del horario del showroom (config "agenda.horario"), aunque el calendario del CRM ofrezca otras.
function dentroDelHorario(ag, nombreDia, hhmm) {
  const rango = ag.horario && ag.horario[nombreDia];
  if (!ag.horario) return true;
  return !!rango && hhmm >= rango[0] && hhmm <= rango[1];
}

// Texto con los horarios libres que se le pasa a Claude junto al chat.
export async function textoHorarios(token, cfg, ahora) {
  const ag = cfg.agenda;
  const partes = ['HORARIOS LIBRES (hora de Bogotá). Solo puedes ofrecer estas horas:'];
  for (const [tipo, cal] of Object.entries(ag.calendarios)) {
    const dias = await ghl.horariosLibres(token, cal.id, ahora, ahora + ag.dias * DIA, cfg.zona_horaria);
    partes.push(`${tipo} (${cal.nombre}, ${cal.minutos} min):`);
    const lineas = Object.entries(dias).sort().map(([dia, slots]) => {
      // En punto primero, para no llenar el prompt de medias horas.
      const nombreDia = NOMBRES_DIA[new Date(`${dia}T12:00:00Z`).getUTCDay()];
      let horas = slots.map((s) => s.slice(11, 16)).filter((h) => dentroDelHorario(ag, nombreDia, h));
      const enPunto = horas.filter((h) => h.endsWith(':00'));
      if (enPunto.length) horas = enPunto;
      horas = horas.slice(0, ag.max_horas_por_dia);
      if (!horas.length) return null;
      return `- ${nombreDia} ${dia}: ${horas.join(', ')}`;
    }).filter(Boolean);
    partes.push(lineas.length ? lineas.join('\n') : '- no hay horarios libres en los próximos días');
  }
  return partes.join('\n');
}

// Lee la marca. Devuelve null si no hay; { error } si está mal escrita.
export function leerMarca(marca, cfg) {
  if (!marca || !/^AGENDAR\s*:/i.test(marca)) return null;
  const campos = marca.replace(/^AGENDAR\s*:/i, '').split('|').map((x) => x.trim());
  if (campos.length !== 4) return { error: 'la marca AGENDAR no tiene 4 campos' };
  const [tipo, cuando, nombre, whatsapp] = campos;
  const cal = cfg.agenda && cfg.agenda.calendarios[tipo.toLowerCase()];
  if (!cal) return { error: `tipo de cita desconocido: ${tipo}` };
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(cuando)) return { error: `fecha mal escrita: ${cuando}` };
  if (nombre.length < 2) return { error: 'falta el nombre' };
  const digitos = whatsapp.replace(/[^\d]/g, '');
  if (digitos.length < 7 || digitos.length > 15) return { error: `WhatsApp mal escrito: ${whatsapp}` };
  return { tipo: tipo.toLowerCase(), cal, cuando, nombre, whatsapp: digitos };
}

function telefono(digitos) {
  if (digitos.length === 10 && digitos.startsWith('3')) return `+57${digitos}`; // celular colombiano
  return `+${digitos}`;
}

function sumarMinutos(iso, minutos) {
  const offset = iso.slice(19); // "-05:00"
  const signo = offset.startsWith('-') ? -1 : 1;
  const [hh, mm] = offset.slice(1).split(':').map(Number);
  const local = new Date(Date.parse(iso) + minutos * 60000 + signo * (hh * 60 + mm) * 60000);
  return local.toISOString().slice(0, 19) + offset;
}

// Crea la cita. Lanza un error con un motivo legible si no se puede.
export async function agendar(token, cfg, contactId, a, ahora) {
  const dia = a.cuando.slice(0, 10);
  const dias = await ghl.horariosLibres(token, a.cal.id, ahora, ahora + (cfg.agenda.dias + 1) * DIA, cfg.zona_horaria);
  const inicio = (dias[dia] || []).find((s) => s.slice(0, 16) === `${dia}T${a.cuando.slice(11)}`);
  if (!inicio) throw new Error(`el horario ${a.cuando} (${a.tipo}) ya no está libre`);
  const nombreDia = NOMBRES_DIA[new Date(`${dia}T12:00:00Z`).getUTCDay()];
  if (!dentroDelHorario(cfg.agenda, nombreDia, a.cuando.slice(11))) throw new Error(`el horario ${a.cuando} está fuera del horario del showroom`);
  const partes = a.nombre.split(/\s+/);
  try {
    await ghl.actualizarContacto(token, contactId, { firstName: partes[0], lastName: partes.slice(1).join(' ') || undefined, phone: telefono(a.whatsapp) });
  } catch (e) {
    // Puede chocar con otro contacto que ya tiene ese teléfono: la cita se crea igual y el dato queda en la nota.
  }
  const cita = await ghl.crearCita(token, {
    calendarId: a.cal.id, locationId: cfg.ghl_location_id, contactId,
    startTime: inicio, endTime: sumarMinutos(inicio, a.cal.minutos),
    title: `${a.cal.nombre} · ${a.nombre}`,
  });
  await ghl.agregarEtiquetas(token, contactId, [a.cal.etiqueta, 'origen:instagram']);
  await ghl.crearNota(token, contactId,
    `Cita agendada por Camila (Instagram): ${a.cal.nombre}, ${a.cuando} (hora de Bogotá).\nNombre: ${a.nombre}\nWhatsApp: ${a.whatsapp}\nLa asesora le escribe por WhatsApp antes de la cita.`);
  return cita;
}
