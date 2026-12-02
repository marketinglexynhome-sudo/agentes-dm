#!/usr/bin/env bash
# Crea un token de Claude (claude setup-token) y lo guarda directo como secreto de GitHub,
# sin copiar ni pegar. El token no queda escrito en ningún archivo.
# Uso: scripts/guardar-token-claude.sh [NOMBRE_DEL_SECRETO]   (por defecto CLAUDE_CODE_OAUTH_TOKEN)
set -euo pipefail
secreto="${1:-CLAUDE_CODE_OAUTH_TOKEN}"
repo="marketinglexynhome-sudo/agentes-dm"
dir="$(mktemp -d)"
chmod 700 "$dir"
trap 'rm -rf "$dir"' EXIT

echo "Se abre el inicio de sesión de Claude. Entra con la cuenta que va a usar el bot."
script -q "$dir/salida" claude setup-token

token="$(python3 - "$dir/salida" <<'EOF'
import re, sys
t = open(sys.argv[1], encoding="utf-8", errors="ignore").read()
t = re.sub(r"\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07|\r", "", t)
i = t.find("sk-ant-oat01-")
if i < 0:
    sys.exit(1)
fin = t.find("Store", i)
pedazo = re.sub(r"\s+", "", t[i:fin if fin > 0 else i + 400])
m = re.match(r"sk-ant-oat01-[A-Za-z0-9_\-]+", pedazo)
print(m.group(0) if m else "")
EOF
)" || { echo "No encontré el token en la salida de claude setup-token." >&2; exit 1; }

if [ "${#token}" -lt 90 ]; then
  echo "El token salió incompleto (${#token} caracteres). No se guardó nada." >&2
  exit 1
fi
printf '%s' "$token" | gh secret set "$secreto" -R "$repo"
echo "Guardado $secreto en $repo (${#token} caracteres, empieza con ${token:0:13})."
