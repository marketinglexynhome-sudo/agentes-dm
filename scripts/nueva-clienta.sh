#!/usr/bin/env bash
# Crea la carpeta de una clienta nueva a partir de la plantilla.
# Uso: scripts/nueva-clienta.sh <id-en-minusculas>
set -euo pipefail
id="${1:-}"
if [[ ! "$id" =~ ^[a-z0-9-]+$ ]]; then
  echo "Uso: scripts/nueva-clienta.sh <id-en-minusculas> (solo letras, números y guiones)" >&2
  exit 1
fi
raiz="$(cd "$(dirname "$0")/.." && pwd)"
destino="$raiz/clientas/$id"
if [ -e "$destino" ]; then echo "Ya existe clientas/$id" >&2; exit 1; fi
cp -R "$raiz/clientas/_plantilla" "$destino"
secreto="GHL_TOKEN_$(echo "$id" | tr 'a-z-' 'A-Z_')"
python3 - "$destino/config.json" "$id" "$secreto" <<'EOF'
import json, sys
ruta, id_, secreto = sys.argv[1:]
cfg = json.load(open(ruta))
cfg["id"] = id_
cfg["secreto_ghl"] = secreto
cfg["activa"] = False
cfg["modo"] = "sombra"
json.dump(cfg, open(ruta, "w"), ensure_ascii=False, indent=2)
open(ruta, "a").write("\n")
EOF
cat <<EOF
Listo: clientas/$id
Falta:
  1. Llenar clientas/$id/config.json (los campos que dicen CAMBIAR).
  2. Escribir el prompt en el cerebro y copiarlo:
     python3 scripts/exportar-prompt.py $id "<ruta de su neurona de prompt>"
  3. Guardar la llave de GHL de su subcuenta en Cloudflare:
     cd vigilante && npx wrangler secret put $secreto
  4. Cambiar "activa" a true y publicar: cd vigilante && npm run deploy
EOF
