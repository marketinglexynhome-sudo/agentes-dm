// Página para revisar lo que el bot respondería (modo sombra) junto a lo que respondió una persona.

const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const br = (t) => esc(t).replace(/\n/g, '<br>');

const NOMBRE_ESTADO = {
  pendiente: 'Esperando a Claude', despachado: 'Claude escribiendo', sombra: 'Borrador', enviado: 'Enviado',
  humano: 'Pasa a una persona', sin_respuesta: 'No responde', bloqueado: 'Bloqueado', descartado: 'Descartado', error: 'Error',
};

export function paginaSombra(cfg, trabajos) {
  const hora = (ms) => new Intl.DateTimeFormat('es-CO', { timeZone: cfg.zona_horaria, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(ms));
  const tarjetas = trabajos.map((t) => {
    const chat = (t.entrada || '').split('Chat completo:\n')[1]?.split('\n\nEscribe')[0].split('\n').slice(-6).join('\n') || '';
    const mensajes = JSON.parse(t.mensajes || '[]');
    const problemas = JSON.parse(t.revision || '[]');
    return `<article class="t ${esc(t.estado)}">
<header><b>${esc(t.nombre || 'Sin nombre')}</b> · ${hora(t.creado)} <span class="tag">${esc(NOMBRE_ESTADO[t.estado] || t.estado)}</span>${t.marca ? ` <span class="tag">${esc(t.marca)}</span>` : ''}</header>
<div class="ctx">${br(chat)}</div>
<div class="par"><div><h4>${esc(cfg.nombre_agente)} (bot)</h4><p>${mensajes.length ? mensajes.map(br).join('<hr>') : '<i>sin mensaje</i>'}</p>${problemas.length ? `<p class="mal">${problemas.map(esc).join('<br>')}</p>` : ''}</div>
<div><h4>Lo que respondió una persona</h4><p>${t.real ? br(t.real).replace(/<br>---<br>/g, '<hr>') : '<i>todavía nada</i>'}</p></div></div>
</article>`;
  }).join('');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Sombra ${esc(cfg.nombre_agente)}</title>
<style>:root{--bg:#faf9f6;--fg:#1d1d1b;--mut:#6b6b66;--card:#fff;--line:#e5e2da;--ok:#2f7d4f;--warn:#b7791f;--bad:#b42318}
@media (prefers-color-scheme:dark){:root{--bg:#151514;--fg:#ecebe6;--mut:#a3a29c;--card:#1f1f1d;--line:#34332f}}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 -apple-system,system-ui,sans-serif}main{max-width:1100px;margin:auto;padding:24px 16px}
.t{background:var(--card);border:1px solid var(--line);border-left:4px solid var(--ok);border-radius:8px;padding:14px;margin:0 0 14px}
.t.bloqueado,.t.error{border-left-color:var(--bad)}.t.humano,.t.descartado,.t.sin_respuesta{border-left-color:var(--warn)}
.tag{font-size:12px;padding:1px 8px;border-radius:10px;border:1px solid var(--line);margin-left:4px}
.ctx{color:var(--mut);font-size:13px;margin:8px 0;padding:8px;border-radius:6px;background:var(--bg)}
.par{display:grid;grid-template-columns:1fr 1fr;gap:14px}@media (max-width:700px){.par{grid-template-columns:1fr}}
h1{font-size:22px;margin:0 0 4px}h4{margin:4px 0;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--mut)}p{margin:0}hr{border:0;border-top:1px dashed var(--line)}.mal{color:var(--bad);font-size:13px;margin-top:6px}</style></head>
<body><main><h1>${esc(cfg.nombre_agente)} · ${esc(cfg.nombre_negocio)}</h1><p style="color:var(--mut);margin-bottom:18px">Modo ${esc(cfg.modo)}. Últimos ${trabajos.length} chats que el vigilante vio sin responder.</p>${tarjetas || '<p>Todavía no hay nada.</p>'}</main></body></html>`;
}
