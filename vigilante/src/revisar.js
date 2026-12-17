// Revisa lo que escribió Claude antes de que salga a Instagram. Si algo falla, no se envía.
import { leerMarca } from './agenda.js';

const SENALES_DE_RAZONAMIENTO = [
  /\b(step \d|the person|the user|i should|we should|she wants|they want|give (the )?link)/i,
  /\bpaso\s+\d/i,
  /\b(razonamiento|mi análisis|nota interna|como asistente debo)\b/i,
  // Notas internas que se colaron (2026-12-17): "Listo para agendar: …", "Listo no... avoid."
  /\blisto para agendar\b/i,
  /\bavoid\b/i,
  /\bno\.\.\./i,
  /\b\d{4}-\d{2}-\d{2} \d{2}:\d{2}\b/,
];
// Frases normales en una respuesta en inglés. Solo cuentan como razonamiento si la clienta no responde en inglés.
const SENALES_SI_NO_RESPONDE_EN_INGLES = /\b(she |i will|i'll|let me)/i;

export function separar(borrador) {
  let texto = (borrador || '').trim();
  // Una o varias marcas al final: [HUMANO: …], [AGENDAR: …] o [NO_RESPONDER]. Puede venir AGENDAR y HUMANO juntas.
  const marcas = [];
  for (;;) {
    const m = texto.match(/\[(HUMANO:[^\]]*|AGENDAR:[^\]]*|NO_RESPONDER)\]\s*$/i);
    if (!m) break;
    marcas.unshift(m[1].trim());
    texto = texto.slice(0, m.index).trim();
  }
  if (/^\[NO_RESPONDER\]$/i.test(texto)) { marcas.unshift('NO_RESPONDER'); texto = ''; }
  // "marca" es la que decide el estado: HUMANO o NO_RESPONDER si hay; si no, AGENDAR.
  const marca = marcas.find((x) => !/^AGENDAR/i.test(x)) || marcas[0] || null;
  const mensajes = texto ? texto.split(/\n\s*---\s*\n/).map((x) => x.trim()).filter(Boolean) : [];
  return { mensajes, marca, marcas };
}

// Saca las líneas [FOTO: código] de cada mensaje. Devuelve [{ texto, fotos: [código…] }].
export function sacarFotos(mensajes) {
  return mensajes.map((m) => {
    const fotos = [];
    const texto = m.replace(/^[ \t]*\[FOTO:\s*([^\]]+)\][ \t]*$/gim, (_, c) => { fotos.push(c.trim()); return ''; })
      .replace(/\n{3,}/g, '\n\n').trim();
    return { texto, fotos };
  });
}

// Montos que escribió la persona en el chat ("$2.000.000", "2000000", "2 millones", "2,5 millones").
// Camila puede repetirlos (por ejemplo, el presupuesto del cliente) sin que cuenten como inventados.
export function montosDelChat(entrada) {
  const montos = new Set();
  for (const linea of (entrada || '').split('\n')) {
    if (!/\] Persona: /.test(linea)) continue;
    const t = linea.split('] Persona: ')[1] || '';
    for (const m of t.matchAll(/(\d+(?:[.,]\d+)?)\s*(millones|millón|millon|mill|m)\b/gi)) montos.add(String(Math.round(parseFloat(m[1].replace(',', '.')) * 1e6)));
    // Forma colombiana: "2’" o "2'" = 2 millones; "1’500" = 1.500.000.
    for (const m of t.matchAll(/(\d{1,3})\s*[’']\s*(\d{3})?(?!\d)/g)) montos.add(String(Number(m[1]) * 1e6 + (m[2] ? Number(m[2]) * 1e3 : 0)));
    for (const m of t.matchAll(/\$?\s?\d[\d.,]{3,}/g)) montos.add(m[0].replace(/[^\d]/g, ''));
  }
  return [...montos];
}

export function revisar(borrador, cfg, montosExtra = []) {
  const problemas = [];
  const { mensajes: crudos, marca, marcas } = separar(borrador);
  const partes = sacarFotos(crudos);
  const mensajes = partes.map((p) => p.texto);
  const todo = mensajes.join('\n');
  const codigos = partes.flatMap((p) => p.fotos);
  if (codigos.length > 3) problemas.push(`${codigos.length} fotos (máximo 3 por turno)`);
  for (const c of codigos) if (!cfg.fotos || !cfg.fotos[c]) problemas.push(`foto de un código sin foto real o que no existe: ${c}`);

  if (!mensajes.some(Boolean) && !codigos.length && !marca) problemas.push('respuesta vacía');
  const agenda = leerMarca(marcas.find((x) => /^AGENDAR/i.test(x)), cfg);
  if (agenda && agenda.error) problemas.push(agenda.error);
  if (agenda && !agenda.error && !mensajes.length) problemas.push('agenda sin mensaje de confirmación');
  if (mensajes.length > 3) problemas.push(`${mensajes.length} mensajes (máximo 3)`);
  for (const t of mensajes) if (t.length > 650) problemas.push(`un mensaje de ${t.length} caracteres (máximo 650)`);
  const senales = cfg.responde_ingles ? SENALES_DE_RAZONAMIENTO : [...SENALES_DE_RAZONAMIENTO, SENALES_SI_NO_RESPONDE_EN_INGLES];
  for (const r of senales) if (r.test(todo)) { problemas.push(`parece razonamiento interno (${r})`); break; }
  if (/\[[^\]]*\]/.test(todo)) problemas.push('quedó una marca entre corchetes dentro del mensaje');
  if (/\*\*|^#+\s/m.test(todo)) problemas.push('formato de markdown');

  // Enlaces: solo a los dominios de la clienta.
  for (const url of todo.match(/https?:\/\/[^\s)]+/g) || []) {
    const host = url.replace(/^https?:\/\//, '').split(/[/?#]/)[0].replace(/^www\./, '');
    if (!cfg.dominios_permitidos.some((d) => host === d || host.endsWith('.' + d))) problemas.push(`enlace no permitido: ${host}`);
  }

  // Precios: cada monto tiene que estar en el prompt de la clienta.
  const montosPermitidos = new Set([...(cfg.montos_permitidos || []), ...montosExtra]);
  for (const monto of todo.match(/\$\s?\d[\d.,]*/g) || []) {
    const limpio = monto.replace(/[^\d]/g, '');
    if (!montosPermitidos.has(limpio)) problemas.push(`monto que no está en el prompt: ${monto}`);
  }

  return { mensajes, partes, marca, problemas, agenda: agenda && !agenda.error ? agenda : null };
}
