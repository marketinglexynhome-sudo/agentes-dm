// Vigilante de DM: cada minuto revisa los chats de cada clienta en GHL, pide la respuesta a Claude
// (GitHub Actions) y, en modo "vivo", la revisa y la envía por GHL. En modo "sombra" solo la guarda.

import { CLIENTAS } from './clientas.generado.js';
import * as ghl from './ghl.js';
import { clasificar, analizar, armarEntrada, textoCitas } from './chat.js';
import { revisar, montosDelChat } from './revisar.js';
import { paginaSombra } from './pagina.js';
import { textoHorarios, agendar } from './agenda.js';
import { avisarCita, avisarHumano, avisarProblema, resumenDiario } from './reportes.js';

const MIN = 60 * 1000;
const HORA = 60 * MIN;
const MAX_CHATS_POR_VUELTA = 20;
// Cloudflare gratis permite 50 consultas por vuelta: cada chat que genera respuesta usa unas 6.
const MAX_TRABAJOS_POR_VUELTA = 5;

export default {
  async scheduled(_evento, env, ctx) {
    ctx.waitUntil(vigilar(env));
  },

  async fetch(req, env) {
    const url = new URL(req.url);
    try {
      if (url.pathname === '/') return new Response('vigilante-dm ok');
      if (url.pathname.startsWith('/trabajo/') && req.method === 'GET') {
        if (!autorizadoMotor(req, env)) return new Response('no autorizado', { status: 401 });
        const t = await env.DB.prepare('SELECT * FROM trabajos WHERE id = ?').bind(url.pathname.split('/')[2]).first();
        if (!t) return new Response('no existe', { status: 404 });
        const cfg = CLIENTAS[t.clienta];
        return Response.json({ id: t.id, clienta: t.clienta, entrada: t.entrada, adjuntos: JSON.parse(t.adjuntos || '[]'), modelo: cfg.modelo, esfuerzo: cfg.esfuerzo });
      }
      if (url.pathname === '/transcribir' && req.method === 'POST') {
        // Nota de voz (mp3 en base64) -> texto, con Whisper de Workers AI.
        if (!autorizadoMotor(req, env)) return new Response('no autorizado', { status: 401 });
        const { audio } = await req.json();
        if (!audio || audio.length > 12_000_000) return new Response('audio vacío o muy grande', { status: 400 });
        const r = await env.AI.run('@cf/openai/whisper-large-v3-turbo', { audio, language: 'es' });
        return Response.json({ texto: (r.text || '').trim() });
      }
      if (url.pathname === '/resultado' && req.method === 'POST') {
        if (!autorizadoMotor(req, env)) return new Response('no autorizado', { status: 401 });
        const cuerpo = await req.json();
        const r = await procesarResultado(env, cuerpo);
        return Response.json(r);
      }
      if (url.pathname === '/sombra') {
        if (!claveValida(url, env)) return new Response('no autorizado', { status: 401 });
        const clienta = url.searchParams.get('clienta') || Object.keys(CLIENTAS)[0];
        const { results } = await env.DB.prepare('SELECT * FROM trabajos WHERE clienta = ? ORDER BY creado DESC LIMIT 200').bind(clienta).all();
        return new Response(paginaSombra(CLIENTAS[clienta], results), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
      if (url.pathname === '/estado') {
        if (!claveValida(url, env)) return new Response('no autorizado', { status: 401 });
        return Response.json(await estado(env));
      }
      if (url.pathname === '/vigilar' && req.method === 'POST') {
        if (!claveValida(url, env)) return new Response('no autorizado', { status: 401 });
        return Response.json(await vigilar(env));
      }
      return new Response('no encontrado', { status: 404 });
    } catch (e) {
      await evento(env, null, 'error', `fetch ${url.pathname}: ${e.message}`);
      return new Response('error', { status: 500 });
    }
  },
};

function autorizadoMotor(req, env) {
  return !!env.CLAVE_MOTOR && req.headers.get('Authorization') === `Bearer ${env.CLAVE_MOTOR}`;
}
function claveValida(url, env) {
  return !!env.CLAVE_SOMBRA && url.searchParams.get('clave') === env.CLAVE_SOMBRA;
}

async function evento(env, clienta, nivel, texto) {
  try {
    await env.DB.prepare('INSERT INTO eventos (fecha, clienta, nivel, texto) VALUES (?, ?, ?, ?)').bind(Date.now(), clienta, nivel, texto.slice(0, 1000)).run();
  } catch { /* nada */ }
}

// ---------------------------------------------------------------- vigilar

export async function vigilar(env) {
  const resumen = {};
  const ahora = Date.now();
  // Trabajos que se quedaron sin respuesta de GitHub: se marcan con error y su chat se vuelve a revisar.
  const { results: atascados } = await env.DB.prepare(
    "SELECT id, clienta, conv_id FROM trabajos WHERE estado IN ('despachado','pendiente') AND actualizado < ?",
  ).bind(ahora - 10 * MIN).all();
  for (const t of atascados) {
    await env.DB.prepare("UPDATE trabajos SET estado = 'error', actualizado = ? WHERE id = ?").bind(ahora, t.id).run();
    await env.DB.prepare('UPDATE conversaciones SET esperando = 1 WHERE clienta = ? AND conv_id = ?').bind(t.clienta, t.conv_id).run();
    await evento(env, t.clienta, 'alerta', `El trabajo ${t.id} no volvió de GitHub en 10 minutos`);
  }
  for (const cfg of Object.values(CLIENTAS)) {
    if (!cfg.activa) continue;
    const token = env[cfg.secreto_ghl];
    if (token && cfg.reportes) {
      try {
        const { results: recientes } = await env.DB.prepare("SELECT COUNT(*) n FROM eventos WHERE clienta = ? AND texto LIKE '%no volvió de GitHub%' AND fecha > ?").bind(cfg.id, ahora - 30 * MIN).all();
        if (recientes[0] && recientes[0].n >= 3) {
          await avisarProblema(env, cfg, token, `En la última media hora, ${recientes[0].n} respuestas de Camila no se completaron a tiempo. Es posible que algunos clientes de Instagram estén esperando respuesta.`);
        }
        await resumenDiario(env, cfg, token, ahora);
      } catch (e) {
        await evento(env, cfg.id, 'error', `reportes: ${e.message}`);
      }
    }
    try {
      resumen[cfg.id] = await vigilarClienta(env, cfg, ahora);
    } catch (e) {
      resumen[cfg.id] = { error: e.message };
      await evento(env, cfg.id, 'error', `vigilar: ${e.message}`);
    }
  }
  return resumen;
}

async function vigilarClienta(env, cfg, ahora) {
  const token = env[cfg.secreto_ghl];
  if (!token) throw new Error(`falta el secreto ${cfg.secreto_ghl}`);
  const convs = await ghl.conversacionesRecientes(token, cfg.ghl_location_id, 40);
  const { results } = await env.DB.prepare('SELECT * FROM conversaciones WHERE clienta = ?').bind(cfg.id).all();
  const estados = new Map(results.map((r) => [r.conv_id, r]));
  const r = { revisados: 0, nuevos_trabajos: 0, esperando: 0 };
  const vuelta = { trabajos: 0, horarios: null };
  for (const c of convs) {
    if (r.revisados >= MAX_CHATS_POR_VUELTA || vuelta.trabajos >= MAX_TRABAJOS_POR_VUELTA) break;
    if (ahora - c.lastMessageDate > cfg.ventana_horas * HORA) continue;
    if (cfg.contactos_excluir.includes(c.contactId)) continue;
    // WhatsApp: solo los chats cuyo último mensaje es de WhatsApp (así no gasta llamadas en los de Instagram).
    if (cfg.solo_canal && c.lastMessageType !== cfg.canal) continue;
    const est = estados.get(c.id);
    if (est && est.ultima_fecha === c.lastMessageDate && !est.esperando) continue;
    r.revisados++;
    let res;
    try {
      res = await revisarConversacion(env, cfg, token, c, est, ahora, vuelta);
    } catch (e) {
      // Un chat con problema no puede frenar a todos los demás.
      await evento(env, cfg.id, 'error', `chat ${nombreDe(c)}: ${e.message}`);
      const reintentar = /subrequests/i.test(e.message) ? 1 : 0; // límite de Cloudflare: se revisa en la próxima vuelta
      await env.DB.prepare(
        `INSERT INTO conversaciones (clienta, conv_id, contact_id, nombre, ultima_fecha, esperando, actualizado) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (clienta, conv_id) DO UPDATE SET ultima_fecha = excluded.ultima_fecha, esperando = excluded.esperando, actualizado = excluded.actualizado`,
      ).bind(cfg.id, c.id, c.contactId, nombreDe(c), c.lastMessageDate, reintentar, ahora).run();
      if (reintentar) break;
      continue;
    }
    if (res === 'trabajo') { r.nuevos_trabajos++; vuelta.trabajos++; }
    if (res === 'esperando') r.esperando++;
  }
  return r;
}

// Los mensajes del cliente a partir del texto que se le pasó a Claude (para los avisos).
function listaDesdeEntrada(entrada) {
  return (entrada || '').split('\n').filter((l) => l.includes('] Persona: ')).map((l) => ({ quien: 'persona', texto: l.split('] Persona: ')[1] }));
}

// Modo de un chat: el de la clienta, salvo los contactos de prueba en "vivo_contactos", que van en vivo.
function modoDe(cfg, contactId) {
  return cfg.modo === 'vivo' || (cfg.vivo_contactos || []).includes(contactId) ? 'vivo' : 'sombra';
}

function nombreDe(c) {
  return c.fullName || c.contactName || c.id;
}

const MARCA_FOTO = '[foto enviada] ';

async function textosDelBot(env, cfg, convId, ahora) {
  const { results } = await env.DB.prepare('SELECT texto FROM enviados WHERE clienta = ? AND conv_id = ? AND fecha > ?')
    .bind(cfg.id, convId, ahora - 7 * 24 * HORA).all();
  return results.map((x) => x.texto).filter((x) => !x.startsWith(MARCA_FOTO));
}

async function fotosDelBot(env, cfg, convId, ahora) {
  const { results } = await env.DB.prepare('SELECT fecha FROM enviados WHERE clienta = ? AND conv_id = ? AND fecha > ? AND texto LIKE ?')
    .bind(cfg.id, convId, ahora - 7 * 24 * HORA, MARCA_FOTO + '%').all();
  return results.map((x) => x.fecha);
}

async function revisarConversacion(env, cfg, token, c, est, ahora, vuelta = { trabajos: 0, horarios: null }) {
  const msgs = await ghl.mensajes(token, c.id, cfg.canal, 60);
  const lista = clasificar(msgs, await textosDelBot(env, cfg, c.id, ahora), cfg.textos_automaticos, await fotosDelBot(env, cfg, c.id, ahora));
  const a = analizar(lista);
  const nombre = c.fullName || c.contactName || '';
  let resultado = 'nada';
  let esperando = 0;

  // En sombra se guarda lo que respondió de verdad una persona, para comparar con el borrador.
  if (a.ultimaPersona && a.equipoDespues && a.equipoDespues.length) {
    await env.DB.prepare('UPDATE trabajos SET real = ?, actualizado = ? WHERE clienta = ? AND conv_id = ? AND entrante_id = ? AND real IS NULL')
      .bind(a.equipoDespues.map((m) => m.texto).join('\n---\n'), ahora, cfg.id, c.id, a.ultimaPersona.id).run();
  }

  if (a.pendiente) {
    const edad = ahora - a.ultimaPersona.fecha;
    const pausada = modoDe(cfg, c.contactId) === 'vivo' && est && est.pausada_hasta > ahora;
    const humanoActivo = modoDe(cfg, c.contactId) === 'vivo' && ultimaSalidaEsDelEquipo(lista, ahora, cfg);
    if (pausada || humanoActivo) {
      resultado = 'pausada';
    } else if (edad < cfg.espera_segundos * 1000) {
      esperando = 1;
      resultado = 'esperando';
    } else if (edad <= cfg.ventana_horas * HORA) {
      const previo = await env.DB.prepare('SELECT * FROM trabajos WHERE clienta = ? AND conv_id = ? AND entrante_id = ? ORDER BY creado DESC LIMIT 1')
        .bind(cfg.id, c.id, a.ultimaPersona.id).first();
      if (previo && previo.estado === 'error' && previo.intentos >= 3 && !previo.revision?.includes('sin respuesta tras 3 intentos')) {
        await env.DB.prepare('UPDATE trabajos SET revision = ? WHERE id = ?').bind(JSON.stringify(['sin respuesta tras 3 intentos']), previo.id).run();
        await evento(env, cfg.id, 'alerta', `${nombre || c.id}: Camila no pudo responder tras 3 intentos. Hay que contestarle a mano.`);
        if (cfg.reportes) await avisarHumano(env, cfg, token, { nombre, motivo: 'Camila no logró responderle (falla técnica)', lista, camilaSigue: true });
      }
      if (!previo || (previo.estado === 'error' && previo.intentos < 3)) {
        const ct = await ghl.contacto(token, c.contactId);
        const etiquetas = (ct.tags || []).map((x) => x.toLowerCase());
        if (cfg.etiquetas_excluir.some((x) => etiquetas.includes(x.toLowerCase()))) {
          resultado = 'excluida';
        } else {
          let citas = cfg.incluir_citas ? await citasDe(token, cfg, c.contactId, ahora) : null;
          if (cfg.agenda) {
            citas = [citas, await horariosDeLaVuelta(token, cfg, ahora, vuelta)].filter(Boolean).join('\n\n');
          }
          await crearTrabajo(env, cfg, c, nombre, lista, a.ultimaPersona, ahora, previo ? previo.intentos + 1 : 1, citas);
          resultado = 'trabajo';
        }
      }
    }
  } else if (cfg.seguimientos && a.ultimaPersona && modoDe(cfg, c.contactId) === 'vivo' && lista.length && lista[lista.length - 1].quien === 'bot') {
    resultado = await seguimiento(env, cfg, token, c, est, lista, a, nombre, ahora, vuelta);
    if (resultado === 'esperando_seguimiento') esperando = 1;
  }

  await env.DB.prepare(
    `INSERT INTO conversaciones (clienta, conv_id, contact_id, nombre, ultima_fecha, esperando, actualizado)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (clienta, conv_id) DO UPDATE SET contact_id = excluded.contact_id, nombre = excluded.nombre,
       ultima_fecha = excluded.ultima_fecha, esperando = excluded.esperando, actualizado = excluded.actualizado`,
  ).bind(cfg.id, c.id, c.contactId, nombre, c.lastMessageDate, esperando, ahora).run();
  return resultado;
}

// Los horarios libres se consultan una sola vez por vuelta del vigilante.
async function horariosDeLaVuelta(token, cfg, ahora, vuelta) {
  if (vuelta.horarios === null) {
    try { vuelta.horarios = await textoHorarios(token, cfg, ahora); } catch {
      vuelta.horarios = 'HORARIOS LIBRES: no se pudieron consultar. No ofrezcas horas: dile que la asesora le confirma el horario por WhatsApp.';
    }
  }
  return vuelta.horarios;
}

// ---------------------------------------------------------------- seguimiento
// Si la persona no responde el último mensaje de Camila, Camila retoma: a los cfg.seguimientos.minutos
// (por ejemplo [15, 120]) contados desde su último mensaje, solo en cfg.seguimientos.horario y dentro
// de la ventana de Instagram. El trabajo usa entrante_id "<id del mensaje de la persona>:seg<n>".
function horaLocal(cfg, ms) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: cfg.zona_horaria, hour: '2-digit', minute: '2-digit', hour12: false });
  return f.format(new Date(ms)); // "14:05"
}

async function seguimiento(env, cfg, token, c, est, lista, a, nombre, ahora, vuelta) {
  const plan = cfg.seguimientos.minutos || [];
  const { results } = await env.DB.prepare('SELECT entrante_id FROM trabajos WHERE clienta = ? AND conv_id = ? AND entrante_id LIKE ?')
    .bind(cfg.id, c.id, `${a.ultimaPersona.id}:seg%`).all();
  const hechos = new Set(results.map((r) => r.entrante_id.split(':seg')[1])).size;
  if (hechos >= plan.length) return 'sin_mas_seguimientos';
  const limite = a.ultimaPersona.fecha + cfg.ventana_horas * HORA - 10 * MIN;
  if (ahora > limite) return 'fuera_de_ventana';
  if (est && est.pausada_hasta > ahora) return 'pausada';
  const ultimoBot = lista[lista.length - 1];
  if (ahora - ultimoBot.fecha < plan[hechos] * MIN) return 'esperando_seguimiento';
  const [desde, hasta] = cfg.seguimientos.horario || ['00:00', '23:59'];
  const hora = horaLocal(cfg, ahora);
  if (hora < desde || hora > hasta) return 'esperando_seguimiento';
  const ct = await ghl.contacto(token, c.contactId);
  const etiquetas = (ct.tags || []).map((x) => x.toLowerCase());
  if (cfg.etiquetas_excluir.some((x) => etiquetas.includes(x.toLowerCase()))) return 'excluida';
  const minutos = Math.round((ahora - ultimoBot.fecha) / MIN);
  let nota = `SEGUIMIENTO ${hechos + 1}: la persona no ha respondido tu último mensaje (hace ${minutos} minutos). Sigue las reglas de SEGUIMIENTO.`;
  if (cfg.agenda) {
    nota += '\n\n' + await horariosDeLaVuelta(token, cfg, ahora, vuelta);
  }
  const citas = cfg.incluir_citas ? await citasDe(token, cfg, c.contactId, ahora) : null;
  const entrante = { id: `${a.ultimaPersona.id}:seg${hechos}`, fecha: a.ultimaPersona.fecha };
  await crearTrabajo(env, cfg, c, nombre, lista, entrante, ahora, 1, [nota, citas].filter(Boolean).join('\n\n'));
  return 'trabajo';
}

// Si alguien del equipo escribió a mano hace poco, el bot no se mete en ese chat.
function ultimaSalidaEsDelEquipo(lista, ahora, cfg) {
  for (let i = lista.length - 1; i >= 0; i--) {
    const m = lista[i];
    if (m.quien === 'bot') return false;
    if (m.quien === 'equipo') return ahora - m.fecha < cfg.pausa_humano_horas * HORA;
  }
  return false;
}

// Las citas que tiene la persona, para que el agente sepa si ya reservó. Si GHL falla, sigue sin ellas.
async function citasDe(token, cfg, contactId, ahora) {
  try {
    const [lista, zona] = await Promise.all([ghl.citas(token, contactId), ghl.zonaHoraria(token, cfg.ghl_location_id)]);
    return textoCitas(lista, zona, cfg, ahora);
  } catch {
    return 'Citas de esta persona en la agenda: no se pudieron consultar.';
  }
}

async function crearTrabajo(env, cfg, c, nombre, lista, entrante, ahora, intentos, citas = null) {
  const id = crypto.randomUUID();
  const { entrada, adjuntos } = armarEntrada(lista, cfg, nombre, ahora, citas);
  const r = await env.DB.prepare(
    `INSERT OR IGNORE INTO trabajos (id, clienta, conv_id, contact_id, nombre, modo, estado, intentos, entrante_id, entrante_fecha, entrada, adjuntos, creado, actualizado)
     VALUES (?, ?, ?, ?, ?, ?, 'pendiente', ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, cfg.id, c.id, c.contactId, nombre, modoDe(cfg, c.contactId), intentos, entrante.id, entrante.fecha, entrada, JSON.stringify(adjuntos), ahora, ahora).run();
  if (!r.meta.changes) return null; // otra vuelta ya lo pidió
  await despachar(env, cfg, id);
  return id;
}

async function despachar(env, cfg, id) {
  if (!env.GITHUB_TOKEN) return; // modo local: el redactor se corre a mano
  const r = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/redactar.yml/dispatches`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'agentes-dm',
    },
    body: JSON.stringify({ ref: 'main', inputs: { trabajo_id: id, clienta: cfg.id, secreto_claude: cfg.secreto_claude } }),
  });
  const estadoNuevo = r.status === 204 ? 'despachado' : 'error';
  await env.DB.prepare('UPDATE trabajos SET estado = ?, actualizado = ? WHERE id = ?').bind(estadoNuevo, Date.now(), id).run();
  if (estadoNuevo === 'error') await evento(env, cfg.id, 'error', `GitHub no aceptó el trabajo ${id}: ${r.status} ${(await r.text()).slice(0, 200)}`);
}

// ---------------------------------------------------------------- resultado de Claude

export async function procesarResultado(env, cuerpo) {
  const ahora = Date.now();
  const t = await env.DB.prepare('SELECT * FROM trabajos WHERE id = ?').bind(cuerpo.trabajo_id).first();
  if (!t) return { ok: false, motivo: 'no existe el trabajo' };
  if (!['pendiente', 'despachado', 'error'].includes(t.estado)) return { ok: false, motivo: `el trabajo ya está en ${t.estado}` };
  const cfg = CLIENTAS[t.clienta];
  const guardar = (campos) => {
    const claves = Object.keys(campos);
    return env.DB.prepare(`UPDATE trabajos SET ${claves.map((k) => `${k} = ?`).join(', ')}, actualizado = ? WHERE id = ?`)
      .bind(...claves.map((k) => campos[k]), ahora, t.id).run();
  };

  if (cuerpo.error) {
    await guardar({ estado: 'error', revision: JSON.stringify([cuerpo.error]) });
    await evento(env, t.clienta, 'error', `Claude falló en ${t.id}: ${cuerpo.error}`);
    return { ok: false, estado: 'error' };
  }

  const rev = revisar(cuerpo.borrador, cfg, montosDelChat(t.entrada));
  const base = { borrador: cuerpo.borrador, mensajes: JSON.stringify(rev.mensajes), marca: rev.marca, revision: JSON.stringify(rev.problemas), costo: cuerpo.costo ?? null };
  if (rev.problemas.length) {
    if ((t.intentos || 1) < 2) {
      // Un reintento: la próxima vuelta del vigilante le vuelve a pedir la respuesta a Claude.
      await guardar({ ...base, estado: 'error' });
      await env.DB.prepare('UPDATE conversaciones SET esperando = 1 WHERE clienta = ? AND conv_id = ?').bind(t.clienta, t.conv_id).run();
      await evento(env, t.clienta, 'info', `Respuesta bloqueada para ${t.nombre}, se reintenta: ${rev.problemas.join('; ')}`);
      return { ok: true, estado: 'reintento', problemas: rev.problemas };
    }
    await guardar({ ...base, estado: 'bloqueado' });
    await evento(env, t.clienta, 'alerta', `Respuesta bloqueada para ${t.nombre}: ${rev.problemas.join('; ')}`);
    if (cfg.reportes && t.modo === 'vivo') {
      try { await avisarHumano(env, cfg, env[cfg.secreto_ghl], { nombre: t.nombre, motivo: 'Camila no logró escribir una respuesta segura para este cliente', lista: listaDesdeEntrada(t.entrada), camilaSigue: true }); } catch { /* nada */ }
    }
    return { ok: true, estado: 'bloqueado', problemas: rev.problemas };
  }
  const esHumano = rev.marca && rev.marca.toUpperCase().startsWith('HUMANO');
  const estadoFinal = rev.marca === 'NO_RESPONDER' ? 'sin_respuesta' : rev.agenda ? 'agendado' : esHumano ? 'humano' : 'enviado';

  if (t.modo !== 'vivo' || modoDe(cfg, t.contact_id) !== 'vivo') {
    await guardar({ ...base, estado: ['enviado', 'agendado'].includes(estadoFinal) ? 'sombra' : estadoFinal });
    return { ok: true, estado: 'sombra' };
  }

  // ---- modo vivo
  if (env.PERMITIR_ENVIOS !== 'si') {
    await guardar({ ...base, estado: 'bloqueado', revision: JSON.stringify(['los envíos están apagados (PERMITIR_ENVIOS)']) });
    return { ok: true, estado: 'bloqueado' };
  }
  const token = env[cfg.secreto_ghl];
  const lista = clasificar(await ghl.mensajes(token, t.conv_id, cfg.canal, 60), await textosDelBot(env, cfg, t.conv_id, ahora), cfg.textos_automaticos, await fotosDelBot(env, cfg, t.conv_id, ahora));
  const a = analizar(lista);
  const esSeguimiento = String(t.entrante_id).includes(':seg');
  const idBase = String(t.entrante_id).split(':seg')[0];
  const ultimo = lista[lista.length - 1];
  const vigente = esSeguimiento
    ? !a.pendiente && a.ultimaPersona && a.ultimaPersona.id === idBase && ultimo && ultimo.quien === 'bot'
    : a.pendiente && a.ultimaPersona && a.ultimaPersona.id === t.entrante_id;
  if (!vigente) {
    // Llegó otro mensaje o alguien respondió mientras Claude escribía: la próxima vuelta lo toma con todo el chat.
    await guardar({ ...base, estado: 'descartado' });
    await env.DB.prepare('UPDATE conversaciones SET esperando = 1 WHERE clienta = ? AND conv_id = ?').bind(cfg.id, t.conv_id).run();
    return { ok: true, estado: 'descartado' };
  }
  if (ahora - a.ultimaPersona.fecha > cfg.ventana_horas * HORA) {
    await guardar({ ...base, estado: 'descartado', revision: JSON.stringify(['fuera de la ventana de 24 horas']) });
    return { ok: true, estado: 'descartado' };
  }

  // La cita se crea ANTES de confirmar. Si no se puede, no se confirma nada y el chat pasa a una persona.
  if (rev.agenda) {
    try {
      await agendar(token, cfg, t.contact_id, rev.agenda, ahora);
      await evento(env, cfg.id, 'info', `${t.nombre}: cita ${rev.agenda.tipo} ${rev.agenda.cuando}`);
      if (cfg.reportes) { try { await avisarCita(env, cfg, token, { nombre: t.nombre, agenda: rev.agenda, lista }); } catch { /* el aviso no frena la cita */ } }
    } catch (e) {
      await guardar({ ...base, estado: 'bloqueado', revision: JSON.stringify([`no se pudo agendar: ${e.message}`]) });
      try { await ghl.agregarEtiquetas(token, t.contact_id, cfg.etiquetas_humano.siempre); } catch { /* nada */ }
      await env.DB.prepare('UPDATE conversaciones SET pausada_hasta = ?, motivo_pausa = ? WHERE clienta = ? AND conv_id = ?')
        .bind(ahora + 30 * 24 * HORA, 'no se pudo agendar', cfg.id, t.conv_id).run();
      await evento(env, cfg.id, 'alerta', `${t.nombre}: no se pudo agendar (${e.message}). Pasa a una persona.`);
      if (cfg.reportes) { try { await avisarHumano(env, cfg, token, { nombre: t.nombre, motivo: `quería agendar (${rev.agenda.tipo}, ${rev.agenda.cuando}, WhatsApp ${rev.agenda.whatsapp}) pero no se pudo crear la cita: ${e.message}`, lista }); } catch { /* nada */ } }
      return { ok: false, estado: 'bloqueado' };
    }
  }

  let primero = true;
  const pausa = async () => { if (!primero) await new Promise((r) => setTimeout(r, 2500)); primero = false; }; // en orden: si salen juntos llegan desordenados
  for (const parte of rev.partes) {
    if (parte.texto) {
      await pausa();
      await ghl.enviar(token, t.contact_id, parte.texto, cfg.tipo_envio || 'IG');
      await env.DB.prepare('INSERT INTO enviados (clienta, conv_id, texto, fecha) VALUES (?, ?, ?, ?)').bind(cfg.id, t.conv_id, parte.texto, Date.now()).run();
    }
    for (const codigo of parte.fotos) {
      await pausa();
      await ghl.enviar(token, t.contact_id, '', cfg.tipo_envio || 'IG', [cfg.fotos[codigo][0]]);
      await env.DB.prepare('INSERT INTO enviados (clienta, conv_id, texto, fecha) VALUES (?, ?, ?, ?)').bind(cfg.id, t.conv_id, MARCA_FOTO + codigo, Date.now()).run();
    }
  }
  if (esHumano) {
    const motivo = rev.marca.slice(7).trim().toLowerCase();
    const etiquetas = [...cfg.etiquetas_humano.siempre];
    for (const [clave, extra] of Object.entries(cfg.etiquetas_humano)) if (clave !== 'siempre' && motivo.includes(clave)) etiquetas.push(...extra);
    await ghl.agregarEtiquetas(token, t.contact_id, etiquetas);
    await env.DB.prepare('UPDATE conversaciones SET pausada_hasta = ?, motivo_pausa = ? WHERE clienta = ? AND conv_id = ?')
      .bind(ahora + 30 * 24 * HORA, motivo, cfg.id, t.conv_id).run();
    await evento(env, cfg.id, 'alerta', `${t.nombre} pasa a una persona: ${motivo}`);
    if (cfg.reportes && !/no es cliente/.test(motivo)) { try { await avisarHumano(env, cfg, token, { nombre: t.nombre, motivo, lista }); } catch { /* nada */ } }
  }
  await guardar({ ...base, estado: estadoFinal });
  return { ok: true, estado: estadoFinal };
}

// ---------------------------------------------------------------- estado

async function estado(env) {
  const desde = Date.now() - 24 * HORA;
  const { results: porEstado } = await env.DB.prepare('SELECT clienta, estado, COUNT(*) AS n FROM trabajos WHERE creado > ? GROUP BY clienta, estado').bind(desde).all();
  const { results: eventos } = await env.DB.prepare("SELECT * FROM eventos WHERE fecha > ? AND nivel != 'info' ORDER BY fecha DESC LIMIT 50").bind(desde).all();
  return { clientas: Object.values(CLIENTAS).map((c) => ({ id: c.id, activa: c.activa, modo: c.modo })), ultimas_24h: porEstado, eventos };
}
