// Arma el catálogo de Camila.
// Fuente de piezas y precios: clientas/lexyn/catalogo-fuente.json, copia del data/catalogo.json del
// catálogo de asesores v13 (https://claude.ai/artifact/LciKvtkd3MSUJS6ZWedjRa, 2026-12-04).
// Precio = «PRECIO VENTA INCLUIDO IVA», en COP (decisión de Daniel, 2026-12-04). Nunca Black November.
// Fotos: las reales de la carpeta "Catalogo asesores" del CRM ("<código>-tienda-<n>.webp").
// Escribe clientas/lexyn/catalogo.md (lo lee Claude) y clientas/lexyn/fotos.json (código -> fotos).
//
// Uso: GHL_TOKEN=pit-... node scripts/exportar-catalogo-lexyn.mjs
// (En la sesión de Claude Code la llave la pone el proxy: GHL_TOKEN=proxy-injected.)
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'https://services.leadconnectorhq.com';
const LOCATION = 'NkjCRxfvgXNNyHY0VgbR';
const CARPETA_FOTOS = '6b0f4abf5fc450f56fc05df2';
const token = process.env.GHL_TOKEN;
if (!token) throw new Error('Falta GHL_TOKEN');

async function get(ruta) {
  const r = await fetch(BASE + ruta, { headers: { Authorization: `Bearer ${token}`, Version: '2021-07-28', Accept: 'application/json', 'User-Agent': 'agentes-dm/1.0' } });
  if (!r.ok) throw new Error(`GHL ${ruta} respondió ${r.status}`);
  return r.json();
}
const pesos = (n) => '$' + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

const fotos = {};
const { files } = await get(`/medias/files?altId=${LOCATION}&altType=location&type=file&parentId=${CARPETA_FOTOS}&limit=1000`);
for (const f of files) {
  const m = f.name.match(/^(.+?)-tienda-(\d+)\./i);
  if (m) (fotos[m[1]] ||= []).push({ n: Number(m[2]), url: f.url });
}
for (const k of Object.keys(fotos)) fotos[k] = fotos[k].sort((a, b) => a.n - b.n).map((x) => x.url);

const fuente = JSON.parse(readFileSync(join(raiz, 'clientas', 'lexyn', 'catalogo-fuente.json'), 'utf8'));
const TIPO = { mesas: 'mesa', comedores: 'comedor', sillas: 'silla', butacas: 'butaca', sofas: 'sofá', espejos: 'espejo', decoracion: 'decoración', consolas: 'consola', camas: 'cama' };
const piezas = [];
let opciones = 0, conFoto = 0, sinPrecio = 0, agotadas = 0;
for (const p of fuente.productos) {
  if (p.agotado) { agotadas++; continue; }
  const vs = [];
  for (const v of p.v) {
    if (v.agotado) { agotadas++; continue; }
    const precio = v.precio && !v.sinIVA ? pesos(v.precio) : 'precio por confirmar';
    if (precio === 'precio por confirmar') sinPrecio++;
    const tiene = !!fotos[v.code];
    if (tiene) conFoto++;
    opciones++;
    vs.push(`  · código ${v.code}: ${v.label || 'única'} · ${precio} · ${tiene ? 'con foto' : 'sin foto'}`);
  }
  if (!vs.length) continue;
  const tipo = TIPO[p.ch] || p.ch || '';
  piezas.push({ orden: `${tipo} ${p.name}`, texto: [`- ${p.name}${tipo ? ` (${tipo})` : ''}. Medidas: ${p.dims || 'por confirmar'} cm. Materiales: ${p.mat || 'por confirmar'}.`, ...vs].join('\n') });
}
piezas.sort((a, b) => a.orden.localeCompare(b.orden, 'es'));
const salida = [
  '# CATÁLOGO (las únicas piezas que puedes mostrar; precios en pesos colombianos, IVA incluido)',
  `Fuente: lista de noviembre 2026 (catálogo de asesores v13, ${fuente.actualizado}). Cada opción tiene un código. "con foto": hay foto real del showroom y puedes enviarla con [FOTO: código]. "sin foto": no se puede enviar. "precio por confirmar": no des precio; la asesora lo confirma. Las piezas agotadas no aparecen.`,
  '',
  ...piezas.map((p) => p.texto),
].join('\n') + '\n';
writeFileSync(join(raiz, 'clientas', 'lexyn', 'catalogo.md'), salida);
const fotosUsadas = Object.fromEntries(Object.entries(fotos).filter(([k]) => fuente.productos.some((p) => p.v.some((v) => v.code === k))));
writeFileSync(join(raiz, 'clientas', 'lexyn', 'fotos.json'), JSON.stringify(fotosUsadas, null, 2) + '\n');
console.log(`Catálogo: ${piezas.length} piezas, ${opciones} opciones (${conFoto} con foto real, ${sinPrecio} sin precio confirmado, ${agotadas} agotadas fuera).`);
