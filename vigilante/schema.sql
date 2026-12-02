-- Estado del vigilante. Una fila por conversación vigilada y una por cada respuesta que se pidió redactar.

CREATE TABLE IF NOT EXISTS conversaciones (
  clienta TEXT NOT NULL,
  conv_id TEXT NOT NULL,
  contact_id TEXT,
  nombre TEXT,
  ultima_fecha INTEGER,          -- lastMessageDate de GHL la última vez que se revisó
  esperando INTEGER DEFAULT 0,   -- 1 = hay un mensaje entrante esperando a que pasen los segundos de espera
  pausada_hasta INTEGER DEFAULT 0,
  motivo_pausa TEXT,
  actualizado INTEGER,
  PRIMARY KEY (clienta, conv_id)
);

CREATE TABLE IF NOT EXISTS trabajos (
  id TEXT PRIMARY KEY,
  clienta TEXT NOT NULL,
  conv_id TEXT NOT NULL,
  contact_id TEXT,
  nombre TEXT,
  modo TEXT NOT NULL,            -- sombra | vivo
  estado TEXT NOT NULL,          -- pendiente | despachado | sombra | enviado | humano | sin_respuesta | bloqueado | descartado | error
  intentos INTEGER DEFAULT 0,
  entrante_id TEXT,              -- id del último mensaje de la persona que se está respondiendo
  entrante_fecha INTEGER,
  entrada TEXT,                  -- lo que se le pasa a Claude (chat + contexto)
  adjuntos TEXT,                 -- JSON: fotos y notas de voz recientes [{id, tipo, url}]
  borrador TEXT,                 -- lo que escribió Claude
  mensajes TEXT,                 -- JSON: burbujas que salen (o saldrían) a Instagram
  marca TEXT,                    -- HUMANO: motivo | NO_RESPONDER
  revision TEXT,                 -- JSON: problemas que encontró la revisión
  real TEXT,                     -- en sombra: lo que respondió de verdad una persona
  costo REAL,
  creado INTEGER NOT NULL,
  actualizado INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS trabajos_conv ON trabajos (clienta, conv_id, creado);
-- Una sola respuesta por mensaje e intento, aunque dos vueltas del vigilante se crucen.
CREATE UNIQUE INDEX IF NOT EXISTS trabajos_unico ON trabajos (clienta, conv_id, entrante_id, intentos);
CREATE INDEX IF NOT EXISTS trabajos_estado ON trabajos (estado, creado);

-- Textos que mandó el bot, para no confundirlos con mensajes de una persona del equipo.
CREATE TABLE IF NOT EXISTS enviados (
  clienta TEXT NOT NULL,
  conv_id TEXT NOT NULL,
  texto TEXT NOT NULL,
  fecha INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS enviados_conv ON enviados (clienta, conv_id, fecha);

CREATE TABLE IF NOT EXISTS eventos (
  fecha INTEGER NOT NULL,
  clienta TEXT,
  nivel TEXT,                    -- info | alerta | error
  texto TEXT
);
CREATE INDEX IF NOT EXISTS eventos_fecha ON eventos (fecha);
