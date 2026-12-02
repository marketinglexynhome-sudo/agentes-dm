#!/usr/bin/env python3
"""Antes de pasar una clienta a vivo: marca como "del bot" los mensajes que se mandaron a mano como su asistente
en las últimas horas (por la API de GHL), para que el vigilante no los tome como "alguien del equipo escribió"
y se aparte de esos chats.

Uso: GHL_TOKEN=... python3 scripts/sembrar-enviados.py <clienta> [horas] > sembrar.sql
     luego: cd vigilante && npx wrangler d1 execute agentes-dm --remote --file ../sembrar.sql
"""
import calendar
import json
import os
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
clienta = sys.argv[1]
horas = float(sys.argv[2]) if len(sys.argv) > 2 else 24
cfg = json.loads((RAIZ / "clientas" / clienta / "config.json").read_text())
token = os.environ["GHL_TOKEN"]
desde = (time.time() - horas * 3600) * 1000


def get(ruta, params):
    url = "https://services.leadconnectorhq.com" + ruta + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"Authorization": "Bearer " + token, "Version": "2021-04-15",
                                               "Accept": "application/json", "User-Agent": "agentes-dm/1.0"})
    return json.load(urllib.request.urlopen(req, timeout=30))


convs, despues = [], None
while True:
    p = {"locationId": cfg["ghl_location_id"], "limit": 100, "sortBy": "last_message_date", "sort": "desc"}
    if despues:
        p["startAfterDate"] = despues
    lote = get("/conversations/search", p).get("conversations", [])
    if not lote:
        break
    convs += lote
    despues = (lote[-1].get("sort") or [lote[-1]["lastMessageDate"]])[0]
    if lote[-1]["lastMessageDate"] < desde:
        break

def sql(t):
    return "'" + t.replace("'", "''") + "'"

n = 0
print("-- mensajes manuales de la asistente")
for c in convs:
    if c["lastMessageDate"] < desde:
        continue
    try:
        msgs = get(f"/conversations/{c['id']}/messages", {"limit": 100, "type": cfg["canal"]})["messages"]["messages"]
    except urllib.error.HTTPError as e:
        print(f"-- se salta {c.get('fullName') or c['id']} ({c.get('lastMessageType')}): {e.code} {e.read()[:120]!r}", file=sys.stderr)
        continue
    for m in msgs:
        fecha = calendar.timegm(time.strptime(m["dateAdded"][:19], "%Y-%m-%dT%H:%M:%S")) * 1000
        if m.get("direction") != "outbound" or m.get("source") == "workflow" or m.get("userId") or fecha < desde:
            continue
        texto = (m.get("body") or "").strip()
        if not texto:
            continue
        print(f"INSERT INTO enviados (clienta, conv_id, texto, fecha) VALUES ({sql(clienta)}, {sql(c['id'])}, {sql(texto)}, {int(fecha)});")
        n += 1
    time.sleep(0.15)
print(f"-- {n} mensajes", file=sys.stderr)
