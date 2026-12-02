// Redactor: toma un trabajo del vigilante, le pide la respuesta a Claude y la devuelve.
// Corre en GitHub Actions (o a mano para probar). Claude solo redacta: no tiene herramientas ni envía nada.
//
// Variables: TRABAJO_ID, CLIENTA, VIGILANTE_URL, CLAVE_MOTOR y CLAUDE_CODE_OAUTH_TOKEN (la sesión de Claude).
// Para probar sin vigilante: node redactor/redactar.mjs --clienta minegocio --entrada archivo.txt

import { readFileSync, writeFileSync, mkdtempSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');

// Si la clienta tiene "prompt_base" (por ejemplo, su agente de WhatsApp usa el prompt de su Instagram),
// el prompt es el de la base más el de esta carpeta, que solo trae lo propio del canal.
export function armarPrompt(clienta) {
  const cfg = JSON.parse(readFileSync(join(raiz, 'clientas', clienta, 'config.json'), 'utf8'));
  const propio = readFileSync(join(raiz, 'clientas', clienta, 'prompt.md'), 'utf8');
  const base = cfg.prompt_base ? readFileSync(join(raiz, 'clientas', cfg.prompt_base, 'prompt.md'), 'utf8').trim() + '\n\n' : '';
  const contrato = readFileSync(join(raiz, 'redactor', 'contrato.md'), 'utf8');
  const rutaCatalogo = join(raiz, 'clientas', clienta, 'catalogo.md');
  const catalogo = existsSync(rutaCatalogo) ? readFileSync(rutaCatalogo, 'utf8').trim() + '\n\n' : '';
  return `${base}${propio.trim()}\n\n${catalogo}${contrato.trim()}\n`;
}

const TIPOS_IMAGEN = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };

async function descargar(url, maxBytes = 15 * 1024 * 1024) {
  const r = await fetch(url, { headers: { 'User-Agent': 'agentes-dm/1.0' } });
  if (!r.ok) throw new Error(`descarga ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > maxBytes) throw new Error('archivo muy grande');
  return buf;
}

// Fotos -> bloques de imagen para Claude. Notas de voz -> texto (Whisper en el vigilante).
// "transcribir" recibe un mp3 en base64 y devuelve el texto; sin él, las notas de voz quedan sin escuchar.
export async function prepararAdjuntos(entrada, adjuntos = [], transcribir = null) {
  const imagenes = [];
  for (const a of adjuntos) {
    try {
      const datos = await descargar(a.url);
      if (a.tipo === 'foto') {
        const ext = a.url.split('?')[0].split('.').pop().toLowerCase();
        if (!TIPOS_IMAGEN[ext]) { entrada = entrada.replace(`[${a.id}]`, `[${a.id}: formato que no se puede abrir]`); continue; }
        imagenes.push({ id: a.id, media_type: TIPOS_IMAGEN[ext], data: datos.toString('base64') });
      } else if (a.tipo === 'audio') {
        if (!transcribir) throw new Error('sin transcriptor');
        // Whisper acepta el .ogg de Instagram tal cual; si falla y hay ffmpeg, se reintenta en mp3.
        let texto;
        try {
          texto = await transcribir(datos.toString('base64'));
        } catch (e) {
          const dir = mkdtempSync(join(tmpdir(), 'audio-'));
          const origen = join(dir, 'nota'), mp3 = join(dir, 'nota.mp3');
          writeFileSync(origen, datos);
          const f = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', origen, '-t', '300', '-ac', '1', '-ar', '16000', '-b:a', '32k', mp3], { timeout: 60000 });
          if (f.status !== 0) throw e;
          texto = await transcribir(readFileSync(mp3).toString('base64'));
        }
        entrada = entrada.replace(`[${a.id}]`, texto ? `[${a.id}: «${texto}»]` : `[${a.id}: no se entiende]`);
      }
    } catch (e) {
      entrada = entrada.replace(`[${a.id}]`, `[${a.id}: no se pudo abrir]`);
    }
  }
  return { entrada, imagenes };
}

export function redactar({ clienta, entrada, imagenes = [], modelo = 'opus', esfuerzo = 'medium' }) {
  const dir = mkdtempSync(join(tmpdir(), 'redactor-'));
  const archivoPrompt = join(dir, 'prompt.md');
  writeFileSync(archivoPrompt, armarPrompt(clienta));
  const contenido = [{ type: 'text', text: entrada }];
  for (const img of imagenes) {
    contenido.push({ type: 'text', text: `${img.id}:` });
    contenido.push({ type: 'image', source: { type: 'base64', media_type: img.media_type, data: img.data } });
  }
  const mensaje = JSON.stringify({ type: 'user', message: { role: 'user', content: contenido } }) + '\n';
  const inicio = Date.now();
  const r = spawnSync('claude', [
    '-p', '--model', modelo, '--effort', esfuerzo,
    '--system-prompt-file', archivoPrompt,
    '--tools', '', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence',
    '--setting-sources', 'project', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
  ], { input: mensaje, encoding: 'utf8', cwd: dir, timeout: 240000, maxBuffer: 50 * 1024 * 1024 });
  if (r.error) throw new Error(`no se pudo correr claude: ${r.error.message}`);
  const final = r.stdout.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((x) => x && x.type === 'result').pop();
  if (!final) throw new Error(`claude no devolvió resultado (código ${r.status}): ${(r.stderr || r.stdout).slice(-300)}`);
  if (final.is_error) throw new Error(`claude respondió con error: ${String(final.result).slice(0, 300)}`);
  return { borrador: (final.result || '').trim(), costo: final.total_cost_usd ?? null, segundos: Math.round((Date.now() - inicio) / 1000) };
}

async function llamarVigilante(ruta, opciones = {}) {
  const r = await fetch(process.env.VIGILANTE_URL.replace(/\/$/, '') + ruta, {
    ...opciones,
    headers: { Authorization: `Bearer ${process.env.CLAVE_MOTOR}`, 'Content-Type': 'application/json', ...(opciones.headers || {}) },
  });
  if (!r.ok) throw new Error(`el vigilante respondió ${r.status} en ${ruta}`);
  return r.json();
}

async function principal() {
  const args = process.argv.slice(2);
  if (args.includes('--entrada')) {
    const clienta = args[args.indexOf('--clienta') + 1];
    const entrada = readFileSync(args[args.indexOf('--entrada') + 1], 'utf8');
    console.log(JSON.stringify(redactar({ clienta, entrada }), null, 2));
    return;
  }
  const id = process.env.TRABAJO_ID;
  const trabajo = await llamarVigilante(`/trabajo/${id}`);
  if (trabajo.clienta !== process.env.CLIENTA) throw new Error('el trabajo es de otra clienta');
  let resultado;
  try {
    const transcribir = async (audio) => (await llamarVigilante('/transcribir', { method: 'POST', body: JSON.stringify({ audio }) })).texto;
    const { entrada, imagenes } = await prepararAdjuntos(trabajo.entrada, trabajo.adjuntos, transcribir);
    resultado = redactar({ ...trabajo, entrada, imagenes });
  } catch (e) {
    await llamarVigilante('/resultado', { method: 'POST', body: JSON.stringify({ trabajo_id: id, error: e.message }) });
    throw e;
  }
  const r = await llamarVigilante('/resultado', { method: 'POST', body: JSON.stringify({ trabajo_id: id, ...resultado }) });
  // Solo el estado: el chat de la persona no se escribe en los registros de GitHub.
  console.log(`Trabajo ${id}: ${r.estado} en ${resultado.segundos} s`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  principal().catch((e) => { console.error(e.message); process.exit(1); });
}
