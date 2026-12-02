// Lee los mensajes de una conversación de GHL y decide si hay algo que responder.

export function normalizar(t) {
  return (t || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function tipoAdjunto(url) {
  const u = (url || '').toLowerCase().split('?')[0];
  if (/\.(jpe?g|png|webp|heic|gif)$/.test(u)) return '[foto]';
  if (/\.(ogg|m4a|aac|mp3|opus|wav)$/.test(u)) return '[audio]';
  // Los .mp4 que llegan con el mensaje del anuncio son el video del anuncio; las notas de voz llegan como .ogg.
  if (/\.(mp4|mov)$/.test(u)) return '[video]';
  if (u.includes('lookaside.fbsbx.com')) return '[publicación compartida]';
  return '[adjunto]';
}

// GHL guarda casi todos los mensajes dos veces: se quitan los repetidos seguidos.
function sinRepetidos(msgs) {
  const out = [];
  for (const m of msgs) {
    const prev = out[out.length - 1];
    const clave = `${m.direction}|${normalizar(m.body)}|${(m.attachments || []).length}`;
    if (prev && prev._clave === clave && Math.abs(Date.parse(m.dateAdded) - Date.parse(prev.dateAdded)) < 120000) continue;
    out.push({ ...m, _clave: clave });
  }
  return out;
}

// quien: persona | automatico | bot | equipo
// automaticos: textos fijos que manda solo el teléfono de la clienta (el saludo de WhatsApp Business).
// fotosBot: horas (ms) en que el bot envió una foto sin texto; esas salidas cuentan como del bot.
export function clasificar(msgs, textosBot, automaticos = [], fotosBot = []) {
  const bot = new Set(textosBot.map(normalizar));
  const auto = automaticos.map(normalizar);
  return sinRepetidos(msgs).map((m) => {
    let quien;
    if (m.direction === 'inbound') quien = 'persona';
    else if (m.source === 'workflow') quien = 'automatico';
    else if (auto.some((a) => a && normalizar(m.body).includes(a))) quien = 'automatico';
    else if (bot.has(normalizar(m.body))) quien = 'bot';
    else if (!normalizar(m.body) && (m.attachments || []).length && fotosBot.some((t) => Math.abs(Date.parse(m.dateAdded) - t) < 3 * 60000)) quien = 'bot';
    else quien = 'equipo';
    return { id: m.id, fecha: Date.parse(m.dateAdded), quien, texto: (m.body || '').trim(), adjuntos: m.attachments || [], conUsuario: !!m.userId };
  });
}

export function analizar(lista) {
  let iUltimaPersona = -1;
  for (let i = lista.length - 1; i >= 0; i--) if (lista[i].quien === 'persona') { iUltimaPersona = i; break; }
  if (iUltimaPersona < 0) return { pendiente: false };
  const despues = lista.slice(iUltimaPersona + 1);
  const respondido = despues.some((m) => m.quien === 'bot' || m.quien === 'equipo');
  const equipoDespues = despues.filter((m) => m.quien === 'equipo');
  return {
    pendiente: !respondido,
    ultimaPersona: lista[iUltimaPersona],
    equipoDespues,
  };
}

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

export function fechaLocal(ms, zona) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' })
      .formatToParts(new Date(ms)).map((x) => [x.type, x.value]),
  );
  const dia = DIAS[['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday)];
  return { texto: `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`, dia };
}

// Pasa "2026-12-03 16:00:00" (hora de la zona de GHL) a milisegundos.
function msDesdeZona(texto, zona) {
  const [f, h = '00:00:00'] = texto.split(' ');
  const [a, me, d] = f.split('-').map(Number);
  const [hh, mi] = h.split(':').map(Number);
  const supuesto = Date.UTC(a, me - 1, d, hh, mi);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(supuesto)).map((x) => [x.type, x.value]));
  const comoZona = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  return supuesto - (comoZona - supuesto);
}

const ESTADOS_CITA = { new: 'reservada, falta confirmar el adelanto', confirmed: 'confirmada', showed: 'ya asistió', noshow: 'no asistió', cancelled: 'cancelada', invalid: 'cancelada' };

export function textoCitas(citas, zonaGhl, cfg, ahora) {
  const utiles = citas
    .filter((c) => !c.deleted && c.startTime)
    .map((c) => ({ ...c, ms: msDesdeZona(c.startTime, zonaGhl) }))
    .filter((c) => c.ms > ahora - 24 * 60 * 60 * 1000)
    .sort((a, b) => a.ms - b.ms)
    .slice(0, 5);
  if (!utiles.length) return 'Citas de esta persona en la agenda: ninguna.';
  const lineas = utiles.map((c) => {
    const f = fechaLocal(c.ms, cfg.zona_horaria);
    const servicio = (c.title || 'cita').split(/ · | - /)[0].trim();
    const estado = ESTADOS_CITA[c.appointmentStatus || c.appoinmentStatus] || (c.appointmentStatus || 'sin estado');
    return `- ${servicio}: ${f.dia} ${f.texto} (${estado})`;
  });
  return `Citas de esta persona en la agenda:\n${lineas.join('\n')}`;
}

export function armarEntrada(lista, cfg, nombre, ahora, citas = null) {
  const etiqueta = { persona: 'Persona', automatico: 'Automático', bot: cfg.nombre_agente, equipo: cfg.nombre_agente };
  const visibles = lista.slice(-cfg.max_mensajes_chat);
  // Fotos y notas de voz recientes de la persona: se numeran para que el redactor las abra.
  const recientes = ahora - 6 * 60 * 60 * 1000;
  const adjuntos = [];
  const cuenta = { foto: 0, audio: 0 };
  for (let i = visibles.length - 1; i >= 0; i--) {
    const m = visibles[i];
    if (m.quien !== 'persona' || m.fecha < recientes) continue;
    for (const url of [...m.adjuntos].reverse()) {
      const t = tipoAdjunto(url);
      const tipo = t === '[foto]' ? 'foto' : t === '[audio]' ? 'audio' : null;
      if (!tipo || cuenta[tipo] >= (tipo === 'foto' ? 4 : 3)) continue;
      cuenta[tipo]++;
      adjuntos.push({ url, tipo, msg: m.id });
    }
  }
  const numero = { foto: 0, audio: 0 };
  for (const a of [...adjuntos].reverse()) a.id = `${a.tipo} ${++numero[a.tipo]}`;
  const lineas = visibles.map((m) => {
    let t = m.texto;
    if (m.adjuntos.length) {
      const marcas = m.adjuntos.map((url) => {
        const a = adjuntos.find((x) => x.url === url && x.msg === m.id);
        return a ? `[${a.id}]` : tipoAdjunto(url);
      });
      t = [t, ...marcas].filter(Boolean).join(' ');
    }
    // Lo que escribió alguien del equipo con usuario de GHL se marca aparte.
    const quien = m.quien === 'equipo' && m.conUsuario ? 'Equipo' : etiqueta[m.quien];
    return `[${fechaLocal(m.fecha, cfg.zona_horaria).texto}] ${quien}: ${t || '[mensaje vacío]'}`;
  });
  const hoy = fechaLocal(ahora, cfg.zona_horaria);
  const entrada =
    `Fecha y hora actual: ${hoy.dia} ${hoy.texto} (hora local del negocio)\n` +
    `Canal: ${cfg.nombre_canal || 'Instagram'}\n` +
    `Nombre de la persona en ${cfg.nombre_canal || 'Instagram'}: ${nombre || 'desconocido'}\n` +
    (citas ? `${citas}\n` : '') + '\n' +
    `Chat completo:\n${lineas.join('\n')}\n\nEscribe la respuesta de ${cfg.nombre_agente}.`;
  return { entrada, adjuntos: adjuntos.map(({ id, tipo, url }) => ({ id, tipo, url })) };
}
