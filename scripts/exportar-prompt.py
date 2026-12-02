#!/usr/bin/env python3
"""Copia el prompt de una clienta desde su neurona del cerebro (CR-Vault) al repositorio.

Uso: python3 scripts/exportar-prompt.py <clienta> "<ruta de la neurona .md>"

Toma el bloque ```text de la sección "## Prompt" y quita las secciones que ya pone el motor
(LO QUE RECIBES y CÓMO ENTREGAS TU RESPUESTA, que viven en redactor/contrato.md).
"""
import re
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
SECCIONES_DEL_MOTOR = ("# LO QUE RECIBES", "# CÓMO ENTREGAS TU RESPUESTA")


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    clienta, ruta = sys.argv[1], Path(sys.argv[2])
    texto = ruta.read_text(encoding="utf-8")
    m = re.search(r"## Prompt[^\n]*\n+```text\n(.*?)\n```", texto, re.S)
    if not m:
        sys.exit("No encontré el bloque ```text debajo de '## Prompt' en la neurona.")
    prompt = m.group(1)
    partes = re.split(r"(?m)^(?=# )", prompt)
    partes = [p for p in partes if not p.startswith(SECCIONES_DEL_MOTOR)]
    salida = "".join(partes).strip() + "\n"
    destino = RAIZ / "clientas" / clienta / "prompt.md"
    if not destino.parent.exists():
        sys.exit(f"No existe la carpeta clientas/{clienta}. Créala primero con scripts/nueva-clienta.sh")
    destino.write_text(salida, encoding="utf-8")
    print(f"Prompt copiado a {destino.relative_to(RAIZ)} ({len(salida)} caracteres)")


if __name__ == "__main__":
    main()
