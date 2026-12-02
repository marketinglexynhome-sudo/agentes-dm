// Arma el catálogo de Camila desde el CRM de Lexyn (Productos + carpeta de fotos "Catalogo asesores").
// Escribe clientas/lexyn/catalogo.md (lo lee Claude junto al prompt) y clientas/lexyn/fotos.json
// (código -> fotos reales, para que el vigilante envíe la imagen cuando Camila escribe [FOTO: código]).
//
// Uso: GHL_TOKEN=pit-... node scripts/exportar-catalogo-lexyn.mjs
// (En la sesión de Claude Code la llave la pone el proxy: GHL_TOKEN=proxy-injected.)
// Precio que da Camila: "valor de venta". Con PRECIO=noviembre usa el precio de noviembre 2026.
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'https://services.leadconnectorhq.com';
const LOCATION = 'NkjCRxfvgXNNyHY0VgbR';
const CARPETA_FOTOS = '6b0f4abf5fc450f56fc05df2'; // "Catalogo asesores" en la Biblioteca de medios
const PRECIO = process.env.PRECIO === 'noviembre' ? 'noviembre' : 'venta';
const token = process.env.GHL_TOKEN;
if (!token) throw new Error('Falta GHL_TOKEN');

async function get(ruta) {
  const r = await fetch(BASE + ruta, { headers: { Authorization: `Bearer ${token}`, Version: '2021-07-28', Accept: 'application/json', 'User-Agent': 'agentes-dm/1.0' } });
  if (!r.ok) throw new Error(`GHL ${ruta} respondió ${r.status}`);
  return r.json();
}

const texto = (html) => html.replace(/<br\s*\/?>/g, '\n').replace(/<\/(p|li)>/g, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
const pesos = (s) => (s ? '$' + s.replace(/[^\d]/g, '').replace(/\B(?=(\d{3})+(?!\d))/g, '.') : null);

// Fotos reales: "<código>-tienda-<n>.webp".
const fotos = {};
const { files } = await get(`/medias/files?altId=${LOCATION}&altType=location&type=file&parentId=${CARPETA_FOTOS}&limit=500`);
for (const f of files) {
  const m = f.name.match(/^(\d+)-tienda-(\d+)\./i);
  if (m) (fotos[m[1]] ||= []).push({ n: Number(m[2]), url: f.url });
}
for (const k of Object.keys(fotos)) fotos[k] = fotos[k].sort((a, b) => a.n - b.n).map((x) => x.url);

const { products } = await get(`/products/?locationId=${LOCATION}&limit=200`);
const piezas = [];
for (const p of products) {
  const t = texto(p.description || '');
  const cab = t.split('\n')[0]; // "Catálogo C4 · Silla de comedor · Ref. DF2347C"
  const tipo = (cab.split('·')[1] || '').trim();
  const ref = (cab.match(/Ref\.\s*(\S+)/) || [])[1] || '';
  const medidas = (t.match(/Medidas:\s*(.+)/) || [])[1] || 'por confirmar';
  const materiales = (t.match(/Materiales:\s*(.+)/) || [])[1] || 'por confirmar';
  const nombre = p.name.split(' · ')[0];
  const opciones = [];
  for (const linea of t.split('\n')) {
    const m = linea.match(/^(\d{3,5})\s*·\s*(.*?):.*?valor de venta\s*(\$[\d.]+)(?:.*?nov\. 2026\s*(\$[\d.]+))?/);
    if (!m) continue;
    const precio = PRECIO === 'noviembre' && m[4] ? m[4] : m[3];
    opciones.push({ codigo: m[1], opcion: m[2].trim(), precio: pesos(precio), foto: !!fotos[m[1]] });
  }
  if (opciones.length) piezas.push({ nombre, tipo, ref, medidas, materiales, opciones });
}
piezas.sort((a, b) => (a.tipo || 'zz').localeCompare(b.tipo || 'zz') || a.nombre.localeCompare(b.nombre));

const lineas = [
  '# CATÁLOGO (las únicas piezas que puedes mostrar; precios en pesos colombianos, IVA incluido)',
  `Actualizado desde el CRM el ${new Date().toISOString().slice(0, 10)}. Cada opción tiene un código. "con foto" quiere decir que hay foto real tomada en el showroom y puedes enviarla con [FOTO: código]. "sin foto" no se puede enviar.`,
  '',
];
for (const p of piezas) {
  lineas.push(`- ${p.nombre}${p.tipo ? ` (${p.tipo.toLowerCase()})` : ''}. Medidas: ${p.medidas}. Materiales: ${p.materiales}.`);
  for (const o of p.opciones) lineas.push(`  · código ${o.codigo}: ${o.opcion} · ${o.precio} · ${o.foto ? 'con foto' : 'sin foto'}`);
}
writeFileSync(join(raiz, 'clientas', 'lexyn', 'catalogo.md'), lineas.join('\n') + '\n');
writeFileSync(join(raiz, 'clientas', 'lexyn', 'fotos.json'), JSON.stringify(fotos, null, 2) + '\n');
const conFoto = piezas.flatMap((p) => p.opciones).filter((o) => o.foto).length;
console.log(`Catálogo: ${piezas.length} piezas, ${piezas.flatMap((p) => p.opciones).length} opciones (${conFoto} con foto real). Precio: ${PRECIO}.`);
