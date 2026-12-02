// Junta la configuración de todas las clientas en vigilante/src/clientas.generado.js.
// Se corre solo antes de publicar el vigilante (npm run deploy) y cada vez que se agrega una clienta.
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const carpeta = join(raiz, 'clientas');
const clientas = {};

for (const id of readdirSync(carpeta).sort()) {
  if (id.startsWith('_') || id.startsWith('.')) continue;
  const rutaCfg = join(carpeta, id, 'config.json');
  const rutaPrompt = join(carpeta, id, 'prompt.md');
  if (!existsSync(rutaCfg) || !existsSync(rutaPrompt)) throw new Error(`A clientas/${id} le falta config.json o prompt.md`);
  const cfg = JSON.parse(readFileSync(rutaCfg, 'utf8'));
  if (cfg.id !== id) throw new Error(`clientas/${id}/config.json dice id "${cfg.id}": tiene que ser "${id}"`);
  let prompt = readFileSync(rutaPrompt, 'utf8');
  if (cfg.prompt_base) prompt = readFileSync(join(carpeta, cfg.prompt_base, 'prompt.md'), 'utf8') + '\n' + prompt;
  const rutaCatalogo = join(carpeta, id, 'catalogo.md');
  if (existsSync(rutaCatalogo)) prompt += '\n' + readFileSync(rutaCatalogo, 'utf8');
  const rutaFotos = join(carpeta, id, 'fotos.json');
  if (existsSync(rutaFotos)) cfg.fotos = JSON.parse(readFileSync(rutaFotos, 'utf8'));
  if (/\{\{/.test(prompt)) throw new Error(`clientas/${id}/prompt.md todavía tiene {{espacios por llenar}}`);
  // Montos que el bot puede escribir: los que aparecen en su prompt.
  cfg.montos_permitidos = [...new Set((prompt.match(/\$\s?\d[\d.,]*/g) || []).map((m) => m.replace(/[^\d]/g, '')))];
  clientas[id] = cfg;
}

const salida = `// Archivo generado por scripts/registrar.mjs. No se edita a mano.\nexport const CLIENTAS = ${JSON.stringify(clientas, null, 2)};\n`;
writeFileSync(join(raiz, 'vigilante', 'src', 'clientas.generado.js'), salida);
console.log(`Clientas registradas: ${Object.keys(clientas).join(', ') || 'ninguna'}`);
