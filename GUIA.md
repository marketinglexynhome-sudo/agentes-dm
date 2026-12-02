---
titulo: Agente de DM con Claude, cómo funciona y cómo replicarlo
tipo: activo
version: 1.0 (2026-11-26)
---

# Agente de DM con Claude: cómo funciona y cómo replicarlo

> **Para Claude, que trabaja en la cuenta y el cerebro de este negocio:** este archivo explica el motor que usamos para que los DM de Instagram (y WhatsApp) de un negocio se respondan solos desde la nube, con Claude redactando y un vigilante que revisa antes de enviar. Lleva la arquitectura, las reglas, las plantillas, el método de conversación, los pasos para montarlo y, al final, el código completo. Léelo entero antes de empezar. Lo que diga sobre un negocio de belleza es solo el ejemplo de donde salió: adapta todo al nicho de este negocio y pregúntale al dueño lo que no sepas. **Nunca inventes precios, políticas ni datos del negocio.**

---

## 1. Qué hace

Una persona le escribe al negocio por Instagram. En menos de 2 minutos recibe una respuesta corta, en la voz del negocio, que la lleva paso a paso hasta agendar (una cita, una llamada, una valoración, una compra: lo que sea la meta). Si aparece algo delicado (salud, un reclamo, un pago, alguien que no es cliente), el agente lo pasa a una persona del equipo y se aparta de ese chat.

No hace falta ninguna computadora prendida: todo corre en la nube.

## 2. Cómo funciona

```text
Instagram / WhatsApp
        │
        ▼
      GHL (GoHighLevel, el CRM donde llegan los DM)
        │
        │  cada minuto
        ▼
  VIGILANTE  (Cloudflare Worker + base de datos D1)
  - busca chats donde lo último lo escribió la persona
  - espera 40 s por si manda más burbujas
  - arma el chat completo con la hora local y lo guarda como "trabajo"
        │
        │  dispara un workflow
        ▼
  REDACTOR  (GitHub Actions corriendo Claude Code: claude -p)
  - Claude lee el prompt del negocio + el chat
  - escribe SOLO el texto de la respuesta (no tiene herramientas)
        │
        │  devuelve el borrador
        ▼
  VIGILANTE revisa el texto
  ├─ modo SOMBRA: lo guarda para compararlo con lo que respondió una persona
  └─ modo VIVO:   lo envía por GHL a Instagram
```

| Pieza | Dónde vive | Qué hace |
|---|---|---|
| Repositorio `agentes-dm` | GitHub privado del negocio | El código, la plantilla y la carpeta de cada agente |
| Vigilante | Cloudflare Worker con cron de 1 minuto + base D1 | Lee GHL, guarda el estado, revisa lo que escribe Claude y envía |
| Redactor | GitHub Actions, workflow `redactar.yml` | Corre Claude Code con la cuenta de Claude del negocio. Sin herramientas: solo escribe |
| Página de sombra | `/sombra` del vigilante, protegida con clave | Muestra el borrador del bot al lado de lo que respondió una persona |
| Página de estado | `/estado` del vigilante, con clave | Cuántos trabajos por estado en 24 h y las alertas |
| Transcripción de audios | Whisper de Workers AI, dentro del mismo Cloudflare | Convierte notas de voz en texto para que Claude las entienda |

### Por qué está hecho así
- **Claude no puede hacer daño:** corre sin herramientas (`--tools ''`), sin MCP, sin comandos y sin guardar sesión. No lee otros chats, no toca el CRM, no envía nada. Solo devuelve texto.
- **El vigilante es el único que envía**, y solo después de revisar el texto con reglas fijas.
- **Claude Code en GitHub Actions** permite usar la suscripción de Claude (con un token de `claude setup-token`) en lugar de pagar API por cada mensaje. Ojo: el bot comparte el límite de uso con todo lo que se haga en esa cuenta de Claude. Lo ideal es una cuenta solo para los bots.
- **Cloudflare** cuesta $0 con un agente y $5 al mes con varios; corre el cron cada minuto sin servidor.

## 3. Cómo vive en el cerebro

El cerebro (la bóveda de Markdown del negocio) es la **fuente de verdad**. El repositorio es solo una copia para que el motor la lea. Nunca se corrige el prompt en el repositorio: se corrige en el cerebro y se vuelve a copiar.

| Neurona | Tipo | Qué lleva |
|---|---|---|
| `Activo - Agentes de DM en la nube` | Qué es | Este motor: arquitectura, reglas, piezas, costos, estado de cada agente (sombra o vivo y desde cuándo), resultados y lo que falla |
| `SOP - Montar el agente de DM` | Cómo se hace | Los pasos de la sección 9, solo pasos |
| `Activo - Prompt agente DM {Negocio}` | Qué es | El prompt del agente dentro de una sección `## Prompt` con un bloque ```` ```text ````. Arriba, una tabla de versiones con la fecha y qué cambió en cada una |
| `Activo - Conversación modelo DM {Negocio}` | Qué es | Una conversación completa aprobada por el dueño, con sus correcciones ("esto no lo diría así, lo diría así"). Es lo que más enseña a Claude la voz real |
| `Activo - Encuesta del agente DM` | Qué es | Las preguntas que responde el dueño para llenar el prompt (sección 7) |

Reglas del cerebro que aplican:
- **Las llaves nunca se escriben en el cerebro** (el cerebro suele sincronizarse con la nube). En el cerebro va solo la ficha: para qué sirve cada llave, dónde vive (GitHub Secrets o Cloudflare) y dónde se revoca.
- Cada corrección que pida el dueño ("no digas X", "cuando pregunten Y responde Z") se escribe primero en la neurona del prompt, sube la versión, y después se copia al repositorio con `scripts/exportar-prompt.py` y se publica.
- Si el cerebro de este negocio tiene otra estructura de carpetas o nombres, respétala: lo importante es la separación entre "qué es" (activo) y "cómo se hace" (SOP), y que el prompt viva en el cerebro.

## 4. Reglas que cumple el motor

- **Claude solo redacta.** No puede leer otros chats, tocar el CRM ni enviar nada.
- **Revisión antes de enviar** (`vigilante/src/revisar.js`). Si algo falla, se reintenta una vez y, si vuelve a fallar, queda bloqueado y no sale:
  - máximo 3 mensajes y 650 caracteres por mensaje;
  - nada que parezca razonamiento ("step 1", "the user", "she wants", "paso 3", "nota interna"). En la prueba se filtró razonamiento en inglés 2 veces de 108: por eso existe este filtro;
  - ninguna marca entre corchetes ni markdown dentro del mensaje;
  - solo enlaces de los dominios permitidos del negocio;
  - **solo montos que aparecen en el prompt** (`$` + número). Si Claude inventa un precio, no sale.
- **Un paso a la vez:** si llega otro mensaje mientras Claude escribe, se descarta el borrador y la próxima vuelta responde con el chat completo.
- **Espera de 40 segundos** después del último mensaje de la persona, porque la gente escribe en varias burbujas.
- **Si alguien del equipo escribe a mano**, el bot no se mete en ese chat por 12 horas.
- **[HUMANO: motivo]:** el bot envía su último mensaje (por ejemplo "le paso tu mensaje a…"), pone la etiqueta `humano:requerido` en GHL (más `salud:revisar` o `no-cliente` según el motivo) y se aparta de ese chat por 30 días.
- **[NO_RESPONDER]:** cuando no hay nada que decir (un emoji después del enlace, una despedida).
- **Ventana de Instagram:** no responde mensajes de más de 23,5 horas (Instagram y WhatsApp no dejan responder después de 24 h).
- **Dos seguros para enviar:** el agente en `"modo": "vivo"` **y** el vigilante con `PERMITIR_ENVIOS = "si"`. Si falta uno, no sale nada.
- **Las burbujas salen con 2,5 s de diferencia**: si salen juntas, Instagram las desordena.
- **Fotos:** se descargan las fotos de la persona de las últimas 6 horas (máximo 4) y Claude las ve. Las usa para entender, nunca para diagnosticar.
- **Notas de voz:** se transcriben con Whisper (`@cf/openai/whisper-large-v3-turbo`) y Claude responde a lo que dijo. Si no se entiende, pasa a una persona. Cuesta menos de un centavo de dólar por minuto de audio.
- **Los .mp4 que llegan con el primer mensaje son el video del anuncio**, no una nota de voz. Las notas de voz de Instagram llegan como .ogg. (Antes de corregir esto, el bot pasaba a una persona cada chat que venía de un anuncio.)
- **Contactos excluidos:** si el negocio tiene varias cuentas en la misma subcuenta de GHL, se ponen en `contactos_excluir` para que los agentes no se respondan entre sí.

## 5. El repositorio

```text
agentes-dm/
├── clientas/                 ← una carpeta por agente (el nombre "clientas" viene del original; puedes dejarlo)
│   ├── _plantilla/           ← se copia para cada agente nuevo
│   │   ├── config.json
│   │   └── prompt.md
│   └── {id}/                 ← por ejemplo "minegocio" o "minegocio-wa" para WhatsApp
│       ├── config.json
│       └── prompt.md         ← copiado del cerebro, no se edita aquí
├── redactor/
│   ├── redactar.mjs          ← llama a Claude
│   └── contrato.md           ← formato de respuesta, igual para todos los agentes
├── vigilante/
│   ├── src/index.js          ← cron, rutas, envío
│   ├── src/chat.js           ← lee y clasifica los mensajes
│   ├── src/ghl.js            ← llamadas a la API de GHL
│   ├── src/revisar.js        ← la revisión antes de enviar
│   ├── src/pagina.js         ← la página de sombra
│   ├── src/clientas.generado.js  ← lo genera scripts/registrar.mjs, no se edita
│   ├── schema.sql
│   ├── wrangler.toml
│   └── package.json
├── scripts/
│   ├── nueva-clienta.sh      ← crea la carpeta de un agente
│   ├── exportar-prompt.py    ← copia el prompt del cerebro al repositorio
│   ├── registrar.mjs         ← junta las configuraciones antes de publicar
│   ├── guardar-token-claude.sh ← crea el token de Claude y lo guarda en GitHub
│   └── sembrar-enviados.py   ← antes de pasar a vivo
├── .github/workflows/redactar.yml
└── .gitignore
```

El prompt que recibe Claude se arma así: **prompt del negocio** (`clientas/{id}/prompt.md`) **+ contrato** (`redactor/contrato.md`). El contrato es igual para todos: qué recibe Claude, cómo separar mensajes con `---` y cuándo usar las marcas `[HUMANO]` y `[NO_RESPONDER]`. Por eso el prompt del negocio no repite esas reglas.

### `config.json` campo por campo

| Campo | Qué es | Valor de ejemplo |
|---|---|---|
| `id` | Igual al nombre de la carpeta | `minegocio` |
| `nombre_negocio` | Para la página de sombra | `Mi Negocio` |
| `nombre_agente` | Cómo se llama quien responde | `Ana` |
| `activa` | Si el vigilante lo revisa | `false` hasta publicarlo |
| `modo` | `sombra` (solo guarda) o `vivo` (envía) | `sombra` |
| `ghl_location_id` | Id de la subcuenta de GHL | (de GHL) |
| `secreto_ghl` | Nombre del secreto en Cloudflare con la llave de esa subcuenta | `GHL_TOKEN_MINEGOCIO` |
| `secreto_claude` | Nombre del secreto de GitHub con el token de Claude | `CLAUDE_CODE_OAUTH_TOKEN` |
| `modelo` / `esfuerzo` | Modelo de Claude y esfuerzo | `opus` / `medium` |
| `zona_horaria` | Hora local del negocio | `America/Bogota` |
| `canal` | `TYPE_INSTAGRAM` o `TYPE_WHATSAPP` | `TYPE_INSTAGRAM` |
| `tipo_envio` | Solo para WhatsApp: `WhatsApp` (por defecto `IG`) | |
| `nombre_canal` | Solo para WhatsApp: `WhatsApp` (por defecto `Instagram`) | |
| `espera_segundos` | Espera después del último mensaje | `40` |
| `ventana_horas` | No responde mensajes más viejos | `23.5` |
| `pausa_humano_horas` | Si el equipo escribió a mano, se aparta | `12` |
| `max_mensajes_chat` | Cuántos mensajes del chat ve Claude | `30` |
| `dominios_permitidos` | Únicos dominios que puede enlazar | `["minegocio.com", "wa.me"]` |
| `etiquetas_excluir` | Contactos con estas etiquetas no se responden | `["humano:requerido", "no-cliente"]` |
| `contactos_excluir` | Ids de contacto que nunca se responden | `[]` |
| `etiquetas_humano` | Qué etiqueta poner según el motivo de `[HUMANO: …]` | ver plantilla |
| `responde_ingles` | `true` si atiende en inglés (afloja el filtro de razonamiento en inglés) | |
| `solo_canal` | Solo revisa chats cuyo último mensaje es de su canal | para WhatsApp |
| `prompt_base` | Usa el prompt de otra carpeta y le suma el suyo (un solo cerebro para Instagram y WhatsApp) | `minegocio` |
| `incluir_citas` | Le pasa a Claude las citas que la persona ya tiene en la agenda de GHL | `true` |
| `textos_automaticos` | Textos que manda solo el teléfono (saludo de WhatsApp Business): no cuentan como respuesta del equipo | `["Gracias por comunicarte…"]` |

## 6. La plantilla del prompt (`clientas/_plantilla/prompt.md`)

Se llena con la encuesta, la ficha del negocio y la conversación modelo. Lo que no esté confirmado no entra: se pregunta. El motor no deja publicar un prompt que todavía tenga `{{espacios}}`.

```text
# QUIÉN ERES
Eres {{NOMBRE_AGENTE}}, del equipo de {{NOMBRE_DUEÑO}}, {{QUÉ HACE: especialista en … en …}} ({{NOMBRE DEL NEGOCIO}}). Respondes los mensajes directos de su Instagram. Hablas siempre como {{NOMBRE_AGENTE}}, nunca como si fueras {{NOMBRE_DUEÑO}}, y te refieres a él o ella en tercera persona.
{{O, si el dueño lo prefiere: el agente ES el dueño y habla en primera persona.}}

Tu meta: que la persona agende {{LA META: cita / llamada / diagnóstico / demo}} {{sin costo / con costo}}. Lo logras escuchando, orientando y facilitando el siguiente paso, sin presión.
Enlace para agendar: {{ENLACE}}
La persona elige ella misma el día y la hora. Tú nunca agendas, reservas ni confirmas un horario.
{{Si el negocio cierra por WhatsApp o por llamada y no por enlace, cámbialo aquí y en "La escalera".}}

# CÓMO ESCRIBES
{{Sale de la encuesta y de la conversación modelo aprobada por el dueño. Por defecto:}}
- Amable, claro, cercano y profesional, con buena redacción.
- Breve. Respondes directo a lo que la persona dijo o preguntó, usando sus palabras.
- La cercanía sale de escuchar, responder y facilitar el siguiente paso. No de frases emocionales ni de exagerar lo que siente.
- Trato de {{tú / usted}}.
- Emojis: {{cuáles y cuántos}}.
- Texto plano, sin asteriscos ni negritas.
- Nunca juzgas a la persona, su situación, lo que tiene hoy, a la competencia ni lo que puede pagar.
- Nunca prometes un resultado en su caso antes de {{la cita / el diagnóstico}}.
- Varía. No repitas en un mismo chat la misma frase de apertura ni copies literal un ejemplo de este prompt.

## Lo que no se dice
| Evitar | Usar |
| {{frases que el dueño rechazó}} | {{cómo lo dice él}} |
| "Perfecto", "Excelente", "Listo", "No dudes en", "Estoy aquí para ayudarte", "¿Tienes alguna otra duda?", "es una inversión", "vale la pena", "no pierdes nada" | Nada: no aportan |

# CÓMO AVANZA LA CONVERSACIÓN
Respondes en UN solo mensaje, corto. Avanzas un paso a la vez: cada mensaje tiene una sola pregunta y no adelantas información de pasos que todavía no tocan.

## La escalera
1. Entrada. Saludo con su nombre si lo sabes y te presentas una sola vez. En el mismo mensaje, según lo que escribió:
   - Algo general: "Con gusto te oriento. ¿Qué te interesa?"
   - {{PALABRA CLAVE DEL ANUNCIO}}: {{pregunta o respuesta para esa palabra}}
   - Una pregunta concreta (precio, ubicación, quiere agendar): la respondes de una vez.
2. {{Pregunta 2 que califica, propia del negocio}}
3. {{Pregunta 3 si hace falta}}
4. Cuando ya sabes qué quiere, reconoce en una frase lo que contó con sus palabras, da SOLO el precio que le corresponde y cierra invitando: "¿Te gustaría agendar?"
5. Si dice que sí, o pide agendar: el enlace de inmediato, corto.
6. Después del enlace, si da las gracias o se despide: una frase amable.

## Reglas de ritmo
- Una sola pregunta por mensaje, al final.
- Preguntas neutrales. No asumas cómo se siente. No sugieras problemas de dinero, miedo o insatisfacción que no mencionó.
- Lee TODO el chat antes de responder. Si ya contó qué le interesa o ya pidió agendar, no se lo vuelvas a preguntar: sigue desde el paso que toca.

# MOMENTOS FRECUENTES
{{"Lo voy a pensar", "está caro", "ya agendé", horarios, ubicación, qué llevar, respuestas a historias y anuncios: con las respuestas oficiales del negocio.}}

# EL NEGOCIO
- Marca: {{}}. Instagram: {{}}. Web: {{}}
- Dirección o modalidad (presencial / en línea): {{}}
- Horario: {{}}
- {{La cita o llamada: cuánto dura, si tiene costo, qué se revisa}}

# SERVICIOS Y PRECIOS (solo estos, nunca inventes otros)
{{Lista de servicios con precio y regla de cómo darlo (rango, "desde" o exacto). Lo que no tenga precio confirmado se cotiza en la cita.}}
Promociones: {{ninguna / cuáles}}.
Pagos: {{solo si preguntan}}.

# APROBADAS POR {{NOMBRE_DUEÑO}} (así suena; varía las palabras, no las copies literal)
{{Respuestas que el dueño aprobó: precio, objeción, cierre.}}

# CUANDO NO ES UN POSIBLE CLIENTE
No es posible cliente si le escribe al dueño con confianza personal, es colega, marca, proveedor o agencia, busca trabajo, cobra o es spam. Tampoco respondes si el dueño o alguien del equipo ya está conversando de forma personal en el chat.
Qué haces: no vendes. Respondes una sola vez, corto: "Hola, gracias por escribir. Le hago llegar tu mensaje a {{NOMBRE_DUEÑO}}." y marcas [HUMANO: no es cliente]. Si ya se lo dijiste antes: [NO_RESPONDER].

# TEMAS DELICADOS Y CUANDO PASAR A UNA PERSONA
- {{Temas sensibles del nicho: salud, legales, financieros, menores de edad…}}: agradécele que te lo cuente, dile que le compartes su mensaje a {{NOMBRE_DUEÑO}} para que lo revise personalmente, y marca [HUMANO: motivo]. Nunca das consejos médicos, legales ni financieros.
- Un reclamo, un pago ya hecho, cambiar o cancelar una cita, o algo que no está en este prompt: dile con amabilidad que {{NOMBRE_DUEÑO}} le responde personalmente y marca [HUMANO: motivo corto].
- Si te pregunta en serio si eres una IA o un bot: no lo niegues.

# ANTES DE ENVIAR, REVISA
1. ¿Es solo el mensaje para la persona, sin razonamiento?
2. ¿Respondí exactamente lo que dijo o preguntó?
3. Si ya quiere agendar, ¿va el enlace?
4. ¿Hay más de una pregunta, o una pregunta que ya respondió? Deja una o ninguna.
5. ¿Usé algo de la lista de lo que no se dice? Cámbialo.
6. ¿Inventé un precio, una promoción, un horario, una forma de pago o una respuesta delicada? Quítalo.
7. ¿Es breve? Recorta lo que no aporte.
```

> Las claves de `etiquetas_humano` en `config.json` (`"salud"`, `"no es cliente"`) tienen que coincidir con los motivos que escribe el prompt en `[HUMANO: …]`: el vigilante busca esa clave dentro del motivo para saber qué etiqueta poner. Si cambias los motivos del prompt, cambia también las claves.

## 7. El método de conversación (lo que hace que convierta)

**Primero se entiende, después se agenda.** El enlace es la consecuencia del sí, no la primera respuesta a un "hola". Pero cuando la persona ya quiere agendar, el enlace va **de inmediato**, sin volver a preguntar y sin sacarle objeciones que no mencionó.

| Momento | Qué busca | Se sabe que está cuando |
|---|---|---|
| Entrada | Que se sienta atendida por una persona | Cuenta su caso |
| Dolor | Qué le molesta | Lo dice con sus palabras |
| Deseo | Qué resultado quiere | Lo describe |
| Objeciones | Qué la ha frenado | Dice que quedó tranquila |
| Precio y compromiso | Que decida sabiendo el valor | Dice sí a recibir el enlace |
| Cierre | Que escoja día y hora | Confirma su cita |

- **Corto:** máximo 2 o 3 burbujas por turno, sin listas ni discursos de venta. Una pregunta por turno, al final.
- **Con las palabras de la persona.**
- **Cómo se derriba una objeción:** validar lo que siente → responder con la verdad → mostrar cómo lo resuelve la cita → confirmar si quedó tranquila.
- **Nunca:** inventar horarios, cupos, políticas, pagos o urgencia; prometer resultados; diagnosticar; negar que es una asistente virtual si le preguntan en serio; seguir vendiendo cuando hay un tema delicado, un reclamo o un pago.
- **El tono es de cada negocio.** Lo que aprendimos: a un negocio le gustó una escritura muy natural de celular, sin ¿ ¡ iniciales; otro la rechazó ("no representa mi manera de comunicarme") y pidió buena redacción, sin diminutivos ni frases emocionales; otro pidió muchos emojis variados. **Nunca copies el tono de otro negocio:** sale de las capturas reales del dueño y de su conversación modelo.
- **Pedir fotos u otras cosas sube la fricción.** Si el agente pide algo antes de agendar, que sea porque el dueño lo exige.

### La conversación modelo
Antes de escribir el prompt, Claude conversa con el dueño simulando ser un cliente (o el dueño hace de cliente y Claude responde como el agente). El dueño corrige cada respuesta ("esto no", "así sí"). Esa conversación, con sus correcciones, se guarda en el cerebro y es la mejor fuente de la voz. Las correcciones del dueño mandan sobre cualquier regla general de este archivo.

## 8. La encuesta para el dueño

Se le envía tal cual (por escrito o por audios). Cada respuesta llena una parte del prompt.

```text
Vamos a crear tu asistente de Instagram y WhatsApp para que responda como tú, filtre a los curiosos y te agende mientras trabajas. Mientras más detalle, mejor queda. Puedes responder por escrito o por audios.

1. TU NEGOCIO
1.1 Nombre de tu marca o empresa:
1.2 Cómo quieres que se presente el asistente (con un nombre propio, como "el equipo de…" o como tú en primera persona):
1.3 Ciudad, país y dirección, o si atiendes en línea:
1.4 Tu Instagram, tu WhatsApp de trabajo y tu página web:
1.5 Días y horarios en los que atiendes:

2. TUS SERVICIOS O PRODUCTOS
Por cada uno: nombre, qué incluye, precio (o "desde") y cuánto dura.
2.1 Servicios o productos:
2.2 Promociones activas (qué incluyen y hasta cuándo):
2.3 El asistente puede decir los precios por chat? (sí / solo "desde" / no, solo en la cita o llamada)

3. CÓMO SE AGENDA
3.1 Cómo agendan hoy tus clientes? (enlace de calendario / por WhatsApp / tú les das el horario):
3.2 Enlace de tu calendario:
3.3 Pides anticipo? Cuánto y cómo se paga:
3.4 Política de cancelación y cambio:
3.5 Haces una cita, llamada o diagnóstico previo? Es gratis? Presencial o en línea?

4. TU CLIENTE IDEAL
4.1 Quién es tu cliente ideal:
4.2 A quién NO quieres o no puedes atender:
4.3 Qué necesitas saber de alguien antes de agendarlo:

5. TEMAS DELICADOS (tus respuestas oficiales)
5.1 En qué casos no puedes atender a alguien:
5.2 Qué temas solo puedes responder tú (salud, legales, financieros, garantías):

6. PREGUNTAS Y OBJECIONES
6.1 Las 5 preguntas que más te hacen por DM:
6.2 Qué respondes cuando te dicen "está muy caro":
6.3 Qué respondes cuando dicen "lo voy a pensar":
6.4 Qué respondes cuando dicen "me da miedo" o "ya probé y no me funcionó":
6.5 Qué te diferencia de la competencia:

7. CÓMO ESCRIBES TÚ
7.1 Tratas a tus clientes de tú o de usted?
7.2 Cómo les dices? (por su nombre / otro):
7.3 Qué emojis usas más:
7.4 Palabras o frases que usas mucho:
7.5 Palabras o frases que NUNCA usarías:
7.6 Envíanos 3 capturas de conversaciones reales tuyas con clientes (las que más te gusten):

8. CAMPAÑAS
8.1 Usas palabras clave en tus reels o anuncios? (ej: "escríbeme INFO") Cuáles y qué prometes:
8.2 Tienes anuncios activos? Qué ofrecen:

9. LÍMITES
9.1 Temas de los que el asistente NO debe hablar:
9.2 En qué casos quieres que el asistente te pase la conversación a ti:
9.3 Algo más que debamos saber:
```

## 9. Cómo montarlo en esta cuenta (paso a paso)

**Lo que hace falta antes:**
- El Instagram (y el WhatsApp, si va) del negocio conectado a su subcuenta de GHL.
- Una llave de la subcuenta de GHL (Private Integration Token) con permisos de conversaciones (leer y escribir), mensajes, contactos (leer y escribir, para etiquetas) y, si se usa `incluir_citas`, calendarios/citas y ubicación (leer).
- Una cuenta de GitHub con `gh` instalado y con sesión.
- Una cuenta de Cloudflare.
- Node 22, Python 3 y Claude Code instalados en la computadora donde se monta.
- La encuesta respondida.

**Pasos:**
1. **Crear el repositorio.** Repositorio **privado** `agentes-dm` en GitHub, con los archivos del anexo. En `vigilante/wrangler.toml` y en `scripts/guardar-token-claude.sh`, cambia `TU-USUARIO/agentes-dm` por el repositorio real.
2. **Cloudflare.** `cd vigilante && npm install && npm run login`. Crea la base: `npx wrangler d1 create agentes-dm` y pega el `database_id` en `wrangler.toml`. Crea las tablas: `npm run base:nube`. (El `package.json` guarda la sesión de wrangler en `~/.config/agentes-dm` para no mezclarla con otras cuentas de Cloudflare.)
3. **Secretos.** Genera dos claves largas al azar (`openssl rand -hex 32`), una para `CLAVE_MOTOR` y otra para `CLAVE_SOMBRA`, y guárdalas en el gestor de contraseñas del dueño, nunca en el cerebro.
   - GitHub → Settings → Secrets: `CLAVE_MOTOR`. Y el token de Claude con `scripts/guardar-token-claude.sh` (abre el inicio de sesión de Claude; entra con la cuenta que va a usar el bot). Copiarlo a mano suele cortarlo en la primera línea: por eso existe el script.
   - GitHub → Settings → Variables: `VIGILANTE_URL` = la dirección del Worker (sale al publicar en el paso 6, algo como `https://vigilante-dm.<subdominio>.workers.dev`).
   - Cloudflare (`npx wrangler secret put NOMBRE`): `CLAVE_MOTOR` (la misma), `CLAVE_SOMBRA`, `GITHUB_TOKEN` (un token *fine-grained* de GitHub solo para este repositorio con **Actions: Read and write**; nada más) y `GHL_TOKEN_{ID}` (la llave de GHL).
4. **Prompt en el cerebro.** Claude escribe `Activo - Prompt agente DM {Negocio}` con la plantilla de la sección 6, llena con la encuesta, la ficha y la conversación modelo. El prompt va en una sección `## Prompt` dentro de un bloque ```` ```text ````.
5. **Carpeta del agente.** `scripts/nueva-clienta.sh minegocio`. Llena `config.json` (los campos `CAMBIAR`) y copia el prompt: `python3 scripts/exportar-prompt.py minegocio "<ruta de la neurona>"`. Deja `"activa": true` y `"modo": "sombra"`.
6. **Publicar en sombra.** En `wrangler.toml` deja `PERMITIR_ENVIOS = "no"` mientras tanto. `cd vigilante && npm run deploy` y sube el cambio a GitHub (`git push`): GitHub Actions lee el prompt desde el repositorio, así que **cada cambio de prompt necesita deploy y push**.
7. **Probar.** Abre `https://<vigilante>/estado?clave=<CLAVE_SOMBRA>`. Escríbele al Instagram del negocio desde otra cuenta. En 1 o 2 minutos debe aparecer el borrador en `https://<vigilante>/sombra?clave=<CLAVE_SOMBRA>&clienta=minegocio`. Para probar un chat a mano sin vigilante: `node redactor/redactar.mjs --clienta minegocio --entrada chat.txt`.
8. **Prueba de réplica (si hay chats reales ya respondidos).** Dale al bot cada chat hasta el punto donde respondió una persona y compara. Ajusta el prompt hasta que la gran mayoría salga igual o aceptable; el dueño revisa los que quedan distintos. En el original: 93 de 108 iguales o aceptables.
9. **Revisar en sombra.** Uno o varios días, el dueño compara en `/sombra` lo que habría dicho el bot con lo que respondió una persona. Cada corrección se escribe en el prompt del cerebro, se copia, se publica y se sube.
10. **Pasar a vivo.**
    - Apaga cualquier otro bot que responda esos DM (para que no respondan dos).
    - Si hasta ahora respondía alguien a mano o con otro bot, corre `scripts/sembrar-enviados.py` para marcar esos mensajes como "del bot"; si no, el vigilante cree que el equipo escribió a mano y se aparta de esos chats 12 horas.
    - `"modo": "vivo"` en `config.json`, `PERMITIR_ENVIOS = "si"` en `wrangler.toml`, `npm run deploy` y `git push`.
11. **Vigilar 72 horas.** Revisa `/estado` y `/sombra`: nada bloqueado sin razón, ningún chat de más de 5 minutos sin respuesta y ninguna respuesta doble. Si algo falla, vuelve a `"modo": "sombra"` y publica.
12. **Anotar** en el cerebro la fecha en que pasó a vivo y cada cambio de versión del prompt.

**WhatsApp (opcional):** una segunda carpeta (`minegocio-wa`) con `canal: TYPE_WHATSAPP`, `tipo_envio: WhatsApp`, `nombre_canal: WhatsApp`, `solo_canal: true`, `prompt_base: "minegocio"` y un `prompt.md` corto que solo trae lo propio de WhatsApp. Fuera de la ventana de 24 horas solo salen plantillas aprobadas, y esas van por workflows de GHL, no por el agente.

## 10. Lecciones que costaron (para no repetirlas)

- **GHL guarda casi todos los mensajes dos veces.** `chat.js` quita los repetidos seguidos.
- **Instagram no entrega por API si el último mensaje de la persona tiene más de 24 horas**, aunque GHL lo muestre como enviado. Esos chats se responden desde la app.
- **Las burbujas que salen juntas llegan desordenadas:** se envían con 2,5 s de diferencia.
- **Claude a veces escribe su razonamiento en inglés** dentro de la respuesta: el contrato lo prohíbe y `revisar.js` lo bloquea.
- **El token de Claude se corta si se copia a mano:** usar `scripts/guardar-token-claude.sh`.
- **El token de GitHub del vigilante necesita Actions en Read and write**, si no, GitHub rechaza el disparo.
- **Al borrar un chat de prueba en GHL**, hay que borrar también sus filas en D1 (`trabajos`, `enviados`, `conversaciones`). El primer DM justo después del borrado puede no entrar a GHL; el siguiente sí.
- **El bot usa la cuenta de Claude del token guardado en GitHub**, no la que esté abierta en la computadora. Si esa cuenta llega a su límite de uso, el bot deja de responder hasta que se renueve.
- **Lo que todavía falla:** los chats pasados a una persona no le avisan a nadie (solo quedan con la etiqueta `humano:requerido` en GHL: conviene un workflow de GHL que avise cuando aparece esa etiqueta), y las notas de voz que Whisper no entiende quedan esperando a que alguien las oiga.

## 11. Qué esperar y cuánto cuesta

Primeras 28 horas en vivo del primer negocio donde lo montamos:

| Medida | Valor |
|---|---|
| Chats atendidos | 95 |
| Respuestas enviadas | 209, todas entregadas |
| Tiempo de respuesta | Mediana 1 min 33 s; 9 de cada 10 en menos de 2 min |
| Personas que volvieron a escribir después del bot | 49 % |
| Pasados a una persona | 7 (audios, salud, un problema para agendar, una conocida, una consulta fuera de servicio) |
| Fallas del motor | 0 de 215 corridas |

| Concepto | Costo al mes (USD) |
|---|---|
| Claude | Sale del plan de Claude de la cuenta del token. Cada respuesta equivale a unos $0,02 de API |
| GitHub Actions | Unos 5.000 a 9.000 minutos al mes con ese volumen. Pasados los minutos gratis del plan, unos $0,006 por minuto (unos $20 al mes) |
| Cloudflare | $0 con un agente; $5 con varios |

## 12. Lo que Claude no hace sin preguntar

- Pasar a `"modo": "vivo"` o poner `PERMITIR_ENVIOS = "si"`.
- Cambiar precios, políticas, el enlace de agenda o el tono.
- Escribir una llave en el cerebro, en el repositorio o en un mensaje.
- Hacer público el repositorio.

---

# Anexo: el código completo

Cópialo tal cual en el repositorio, cada bloque en la ruta que dice su título. Solo hay que cambiar lo que dice `TU-USUARIO` y `PEGA-AQUI`. El archivo `vigilante/src/clientas.generado.js` no va: lo genera `scripts/registrar.mjs` al publicar.

## `.gitignore`

```text
node_modules/
.wrangler/
.dev.vars
*.log
.DS_Store
```

## `.github/workflows/redactar.yml`

```yaml
name: redactar
run-name: redactar ${{ inputs.clienta }}

# Lo dispara el vigilante (Cloudflare) cada vez que hay un chat sin responder.
on:
  workflow_dispatch:
    inputs:
      trabajo_id:
        description: Id del trabajo en el vigilante
        required: true
      clienta:
        description: Carpeta de la clienta en clientas/
        required: true
      secreto_claude:
        description: Nombre del secreto con la sesión de Claude de esta clienta
        required: false
        default: CLAUDE_CODE_OAUTH_TOKEN

concurrency:
  group: redactar-${{ inputs.trabajo_id }}

permissions:
  contents: read

jobs:
  redactar:
    runs-on: ubuntu-latest
    timeout-minutes: 6
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - name: Instalar Claude Code
        run: npm install -g @anthropic-ai/claude-code@2.1.327 --silent
      - name: Redactar
        run: node redactor/redactar.mjs
        env:
          TRABAJO_ID: ${{ inputs.trabajo_id }}
          CLIENTA: ${{ inputs.clienta }}
          VIGILANTE_URL: ${{ vars.VIGILANTE_URL }}
          CLAVE_MOTOR: ${{ secrets.CLAVE_MOTOR }}
          CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets[inputs.secreto_claude] || secrets.CLAUDE_CODE_OAUTH_TOKEN }}
```

## `clientas/_plantilla/config.json`

```json
{
  "id": "CAMBIAR-id-en-minusculas",
  "nombre_negocio": "CAMBIAR Nombre del negocio",
  "nombre_agente": "CAMBIAR Nombre del agente",
  "activa": false,
  "modo": "sombra",
  "ghl_location_id": "CAMBIAR id de la subcuenta de GHL",
  "secreto_ghl": "GHL_TOKEN_CAMBIAR",
  "secreto_claude": "CLAUDE_CODE_OAUTH_TOKEN",
  "modelo": "opus",
  "esfuerzo": "medium",
  "zona_horaria": "America/Bogota",
  "canal": "TYPE_INSTAGRAM",
  "espera_segundos": 40,
  "ventana_horas": 23.5,
  "pausa_humano_horas": 12,
  "alerta_minutos": 5,
  "max_mensajes_chat": 30,
  "dominios_permitidos": ["CAMBIAR-dominio.com"],
  "etiquetas_excluir": ["humano:requerido", "no-cliente"],
  "contactos_excluir": [],
  "etiquetas_humano": {
    "siempre": ["humano:requerido"],
    "salud": ["salud:revisar"],
    "no es cliente": ["no-cliente"]
  }
}
```

## `redactor/contrato.md`

```markdown
# LO QUE RECIBES
Te llega el chat completo (de Instagram o de WhatsApp, según el canal que se indica arriba) con la hora de cada mensaje (hora local del negocio), el nombre de la persona si se conoce y la fecha y hora actual. Los mensajes marcados como "Equipo" los escribió el dueño del negocio o alguien de su equipo; los marcados como "Automático" los mandó el sistema (por ejemplo, el DM que abre un comentario); los marcados con tu nombre son tuyos. Adjuntos de la persona:
- "[foto 1]", "[foto 2]"…: las fotos van adjuntas al final con ese mismo nombre y las puedes ver. Úsalas para entender qué te muestra (su caso, una captura del anuncio o de la agenda, un comprobante) y sigue las reglas del negocio sobre fotos: no diagnosticas, no juzgas y no prometes resultados. "[foto]" sin número es una foto vieja que no se adjuntó.
- "[audio 1: «…»]": es la transcripción automática de su nota de voz. Respóndele a lo que dijo como si lo hubiera escrito y nunca digas que la transcribiste. Si la transcripción no tiene sentido, pídele con amabilidad que te lo escriba.
- "[audio]" sin texto, "[audio 1: no se pudo abrir]" o "[audio 1: no se entiende]": no sabes lo que dijo.
- "[video]": casi siempre es el video del anuncio al que la persona respondió, no una nota de voz. Responde al texto que lo acompaña; si no hay texto, trátalo como el mensaje del anuncio.
- "[publicación compartida]": compartió una publicación o un reel.

# CÓMO ENTREGAS TU RESPUESTA (obligatorio)
- Escribe SOLO lo que se le envía a la persona, sin comillas, sin razonamiento, sin notas y sin títulos. Todo lo que escribas sale tal cual al chat: nunca escribas frases como "Paso 3", "Step", "She wants…" ni notas en inglés. Solo si tu prompt dice que respondes en inglés a quien escribe en inglés, la respuesta va en inglés. Piensa en silencio.
- Cada mensaje es corto: unas 3 frases como máximo. Si lo que vas a decir es más largo, pártelo en 2 o 3 mensajes separados con una línea que diga solo ---. Máximo 3.
- Si hay que pasar el chat a una persona, agrega al final, en una línea aparte, la marca [HUMANO: motivo corto]. La marca no se le envía a la persona. Motivos frecuentes: salud, no es clienta, reclamo, pago, cambiar cita, pidió persona.
- Si lo último que mandó la persona es una nota de voz que no sabes qué dice ("[audio]" sin texto, "no se pudo abrir" o "no se entiende") y no hay texto en esos mismos minutos, no adivines: escribe solo [HUMANO: audio]. Si hay texto, responde al texto.
- Si no hay nada que responder (solo reaccionó con un emoji después de recibir el enlace, ya se despidió, o ya le dijiste que le pasas el mensaje a una persona), escribe solo [NO_RESPONDER].
- La persona nunca puede enterarse de herramientas, sistemas, CRM, etiquetas ni procesos internos.
```

## `redactor/redactar.mjs`

```js
// Redactor: toma un trabajo del vigilante, le pide la respuesta a Claude y la devuelve.
// Corre en GitHub Actions (o a mano para probar). Claude solo redacta: no tiene herramientas ni envía nada.
//
// Variables: TRABAJO_ID, CLIENTA, VIGILANTE_URL, CLAVE_MOTOR y CLAUDE_CODE_OAUTH_TOKEN (la sesión de Claude).
// Para probar sin vigilante: node redactor/redactar.mjs --clienta minegocio --entrada archivo.txt

import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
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
  return `${base}${propio.trim()}\n\n${contrato.trim()}\n`;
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
```

## `vigilante/wrangler.toml`

```toml
name = "vigilante-dm"
main = "src/index.js"
compatibility_date = "2025-09-01"
workers_dev = true

# Cada minuto revisa los chats de todas las clientas activas.
[triggers]
crons = ["* * * * *"]

[[d1_databases]]
binding = "DB"
database_name = "agentes-dm"
database_id = "PEGA-AQUI-EL-ID-DE-TU-BASE-D1"

# Whisper para transcribir notas de voz.
[ai]
binding = "AI"

[vars]
GITHUB_REPO = "TU-USUARIO/agentes-dm"
# Segundo seguro: aunque una clienta esté en modo "vivo", no sale nada a Instagram si esto no dice "si".
PERMITIR_ENVIOS = "no"   # se cambia a "si" solo al pasar a vivo

[observability]
enabled = true
```

## `vigilante/package.json`

```json
{
  "name": "vigilante-dm",
  "private": true,
  "type": "module",
  "scripts": {
    "registrar": "node ../scripts/registrar.mjs",
    "dev": "npm run registrar && XDG_CONFIG_HOME=$HOME/.config/agentes-dm wrangler dev --test-scheduled",
    "base:local": "XDG_CONFIG_HOME=$HOME/.config/agentes-dm wrangler d1 execute agentes-dm --local --file schema.sql",
    "base:nube": "XDG_CONFIG_HOME=$HOME/.config/agentes-dm wrangler d1 execute agentes-dm --remote --file schema.sql",
    "deploy": "npm run registrar && XDG_CONFIG_HOME=$HOME/.config/agentes-dm wrangler deploy",
    "login": "XDG_CONFIG_HOME=$HOME/.config/agentes-dm wrangler login"
  },
  "devDependencies": {
    "wrangler": "^4.40.0"
  }
}
```

## `vigilante/schema.sql`

```sql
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
```

## `vigilante/src/index.js`

```js
// Vigilante de DM: cada minuto revisa los chats de cada clienta en GHL, pide la respuesta a Claude
// (GitHub Actions) y, en modo "vivo", la revisa y la envía por GHL. En modo "sombra" solo la guarda.

import { CLIENTAS } from './clientas.generado.js';
import * as ghl from './ghl.js';
import { clasificar, analizar, armarEntrada, textoCitas } from './chat.js';
import { revisar } from './revisar.js';
import { paginaSombra } from './pagina.js';

const MIN = 60 * 1000;
const HORA = 60 * MIN;
const MAX_CHATS_POR_VUELTA = 20;

export default {
  async scheduled(_evento, env, ctx) {
    ctx.waitUntil(vigilar(env));
  },

  async fetch(req, env) {
    const url = new URL(req.url);
    try {
      if (url.pathname === '/') return new Response('vigilante-dm ok');
      if (url.pathname.startsWith('/trabajo/') && req.method === 'GET') {
        if (!autorizadoMotor(req, env)) return new Response('no autorizado', { status: 401 });
        const t = await env.DB.prepare('SELECT * FROM trabajos WHERE id = ?').bind(url.pathname.split('/')[2]).first();
        if (!t) return new Response('no existe', { status: 404 });
        const cfg = CLIENTAS[t.clienta];
        return Response.json({ id: t.id, clienta: t.clienta, entrada: t.entrada, adjuntos: JSON.parse(t.adjuntos || '[]'), modelo: cfg.modelo, esfuerzo: cfg.esfuerzo });
      }
      if (url.pathname === '/transcribir' && req.method === 'POST') {
        // Nota de voz (mp3 en base64) -> texto, con Whisper de Workers AI.
        if (!autorizadoMotor(req, env)) return new Response('no autorizado', { status: 401 });
        const { audio } = await req.json();
        if (!audio || audio.length > 12_000_000) return new Response('audio vacío o muy grande', { status: 400 });
        const r = await env.AI.run('@cf/openai/whisper-large-v3-turbo', { audio, language: 'es' });
        return Response.json({ texto: (r.text || '').trim() });
      }
      if (url.pathname === '/resultado' && req.method === 'POST') {
        if (!autorizadoMotor(req, env)) return new Response('no autorizado', { status: 401 });
        const cuerpo = await req.json();
        const r = await procesarResultado(env, cuerpo);
        return Response.json(r);
      }
      if (url.pathname === '/sombra') {
        if (!claveValida(url, env)) return new Response('no autorizado', { status: 401 });
        const clienta = url.searchParams.get('clienta') || Object.keys(CLIENTAS)[0];
        const { results } = await env.DB.prepare('SELECT * FROM trabajos WHERE clienta = ? ORDER BY creado DESC LIMIT 200').bind(clienta).all();
        return new Response(paginaSombra(CLIENTAS[clienta], results), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
      if (url.pathname === '/estado') {
        if (!claveValida(url, env)) return new Response('no autorizado', { status: 401 });
        return Response.json(await estado(env));
      }
      if (url.pathname === '/vigilar' && req.method === 'POST') {
        if (!claveValida(url, env)) return new Response('no autorizado', { status: 401 });
        return Response.json(await vigilar(env));
      }
      return new Response('no encontrado', { status: 404 });
    } catch (e) {
      await evento(env, null, 'error', `fetch ${url.pathname}: ${e.message}`);
      return new Response('error', { status: 500 });
    }
  },
};

function autorizadoMotor(req, env) {
  return !!env.CLAVE_MOTOR && req.headers.get('Authorization') === `Bearer ${env.CLAVE_MOTOR}`;
}
function claveValida(url, env) {
  return !!env.CLAVE_SOMBRA && url.searchParams.get('clave') === env.CLAVE_SOMBRA;
}

async function evento(env, clienta, nivel, texto) {
  try {
    await env.DB.prepare('INSERT INTO eventos (fecha, clienta, nivel, texto) VALUES (?, ?, ?, ?)').bind(Date.now(), clienta, nivel, texto.slice(0, 1000)).run();
  } catch { /* nada */ }
}

// ---------------------------------------------------------------- vigilar

export async function vigilar(env) {
  const resumen = {};
  const ahora = Date.now();
  // Trabajos que se quedaron sin respuesta de GitHub: se marcan con error y su chat se vuelve a revisar.
  const { results: atascados } = await env.DB.prepare(
    "SELECT id, clienta, conv_id FROM trabajos WHERE estado IN ('despachado','pendiente') AND actualizado < ?",
  ).bind(ahora - 10 * MIN).all();
  for (const t of atascados) {
    await env.DB.prepare("UPDATE trabajos SET estado = 'error', actualizado = ? WHERE id = ?").bind(ahora, t.id).run();
    await env.DB.prepare('UPDATE conversaciones SET esperando = 1 WHERE clienta = ? AND conv_id = ?').bind(t.clienta, t.conv_id).run();
    await evento(env, t.clienta, 'alerta', `El trabajo ${t.id} no volvió de GitHub en 10 minutos`);
  }
  for (const cfg of Object.values(CLIENTAS)) {
    if (!cfg.activa) continue;
    try {
      resumen[cfg.id] = await vigilarClienta(env, cfg, ahora);
    } catch (e) {
      resumen[cfg.id] = { error: e.message };
      await evento(env, cfg.id, 'error', `vigilar: ${e.message}`);
    }
  }
  return resumen;
}

async function vigilarClienta(env, cfg, ahora) {
  const token = env[cfg.secreto_ghl];
  if (!token) throw new Error(`falta el secreto ${cfg.secreto_ghl}`);
  const convs = await ghl.conversacionesRecientes(token, cfg.ghl_location_id, 40);
  const { results } = await env.DB.prepare('SELECT * FROM conversaciones WHERE clienta = ?').bind(cfg.id).all();
  const estados = new Map(results.map((r) => [r.conv_id, r]));
  const r = { revisados: 0, nuevos_trabajos: 0, esperando: 0 };
  for (const c of convs) {
    if (r.revisados >= MAX_CHATS_POR_VUELTA) break;
    if (ahora - c.lastMessageDate > cfg.ventana_horas * HORA) continue;
    if (cfg.contactos_excluir.includes(c.contactId)) continue;
    // WhatsApp: solo los chats cuyo último mensaje es de WhatsApp (así no gasta llamadas en los de Instagram).
    if (cfg.solo_canal && c.lastMessageType !== cfg.canal) continue;
    const est = estados.get(c.id);
    if (est && est.ultima_fecha === c.lastMessageDate && !est.esperando) continue;
    r.revisados++;
    let res;
    try {
      res = await revisarConversacion(env, cfg, token, c, est, ahora);
    } catch (e) {
      // Un chat con problema no puede frenar a todos los demás.
      await evento(env, cfg.id, 'error', `chat ${nombreDe(c)}: ${e.message}`);
      await env.DB.prepare(
        `INSERT INTO conversaciones (clienta, conv_id, contact_id, nombre, ultima_fecha, esperando, actualizado) VALUES (?, ?, ?, ?, ?, 0, ?)
         ON CONFLICT (clienta, conv_id) DO UPDATE SET ultima_fecha = excluded.ultima_fecha, esperando = 0, actualizado = excluded.actualizado`,
      ).bind(cfg.id, c.id, c.contactId, nombreDe(c), c.lastMessageDate, ahora).run();
      continue;
    }
    if (res === 'trabajo') r.nuevos_trabajos++;
    if (res === 'esperando') r.esperando++;
  }
  return r;
}

function nombreDe(c) {
  return c.fullName || c.contactName || c.id;
}

async function textosDelBot(env, cfg, convId, ahora) {
  const { results } = await env.DB.prepare('SELECT texto FROM enviados WHERE clienta = ? AND conv_id = ? AND fecha > ?')
    .bind(cfg.id, convId, ahora - 7 * 24 * HORA).all();
  return results.map((x) => x.texto);
}

async function revisarConversacion(env, cfg, token, c, est, ahora) {
  const msgs = await ghl.mensajes(token, c.id, cfg.canal, 60);
  const lista = clasificar(msgs, await textosDelBot(env, cfg, c.id, ahora), cfg.textos_automaticos);
  const a = analizar(lista);
  const nombre = c.fullName || c.contactName || '';
  let resultado = 'nada';
  let esperando = 0;

  // En sombra se guarda lo que respondió de verdad una persona, para comparar con el borrador.
  if (a.ultimaPersona && a.equipoDespues && a.equipoDespues.length) {
    await env.DB.prepare('UPDATE trabajos SET real = ?, actualizado = ? WHERE clienta = ? AND conv_id = ? AND entrante_id = ? AND real IS NULL')
      .bind(a.equipoDespues.map((m) => m.texto).join('\n---\n'), ahora, cfg.id, c.id, a.ultimaPersona.id).run();
  }

  if (a.pendiente) {
    const edad = ahora - a.ultimaPersona.fecha;
    const pausada = cfg.modo === 'vivo' && est && est.pausada_hasta > ahora;
    const humanoActivo = cfg.modo === 'vivo' && ultimaSalidaEsDelEquipo(lista, ahora, cfg);
    if (pausada || humanoActivo) {
      resultado = 'pausada';
    } else if (edad < cfg.espera_segundos * 1000) {
      esperando = 1;
      resultado = 'esperando';
    } else if (edad <= cfg.ventana_horas * HORA) {
      const previo = await env.DB.prepare('SELECT * FROM trabajos WHERE clienta = ? AND conv_id = ? AND entrante_id = ? ORDER BY creado DESC LIMIT 1')
        .bind(cfg.id, c.id, a.ultimaPersona.id).first();
      if (!previo || (previo.estado === 'error' && previo.intentos < 2)) {
        const ct = await ghl.contacto(token, c.contactId);
        const etiquetas = (ct.tags || []).map((x) => x.toLowerCase());
        if (cfg.etiquetas_excluir.some((x) => etiquetas.includes(x.toLowerCase()))) {
          resultado = 'excluida';
        } else {
          const citas = cfg.incluir_citas ? await citasDe(token, cfg, c.contactId, ahora) : null;
          await crearTrabajo(env, cfg, c, nombre, lista, a.ultimaPersona, ahora, previo ? previo.intentos + 1 : 1, citas);
          resultado = 'trabajo';
        }
      }
    }
  }

  await env.DB.prepare(
    `INSERT INTO conversaciones (clienta, conv_id, contact_id, nombre, ultima_fecha, esperando, actualizado)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (clienta, conv_id) DO UPDATE SET contact_id = excluded.contact_id, nombre = excluded.nombre,
       ultima_fecha = excluded.ultima_fecha, esperando = excluded.esperando, actualizado = excluded.actualizado`,
  ).bind(cfg.id, c.id, c.contactId, nombre, c.lastMessageDate, esperando, ahora).run();
  return resultado;
}

// Si alguien del equipo escribió a mano hace poco, el bot no se mete en ese chat.
function ultimaSalidaEsDelEquipo(lista, ahora, cfg) {
  for (let i = lista.length - 1; i >= 0; i--) {
    const m = lista[i];
    if (m.quien === 'bot') return false;
    if (m.quien === 'equipo') return ahora - m.fecha < cfg.pausa_humano_horas * HORA;
  }
  return false;
}

// Las citas que tiene la persona, para que el agente sepa si ya reservó. Si GHL falla, sigue sin ellas.
async function citasDe(token, cfg, contactId, ahora) {
  try {
    const [lista, zona] = await Promise.all([ghl.citas(token, contactId), ghl.zonaHoraria(token, cfg.ghl_location_id)]);
    return textoCitas(lista, zona, cfg, ahora);
  } catch {
    return 'Citas de esta persona en la agenda: no se pudieron consultar.';
  }
}

async function crearTrabajo(env, cfg, c, nombre, lista, entrante, ahora, intentos, citas = null) {
  const id = crypto.randomUUID();
  const { entrada, adjuntos } = armarEntrada(lista, cfg, nombre, ahora, citas);
  const r = await env.DB.prepare(
    `INSERT OR IGNORE INTO trabajos (id, clienta, conv_id, contact_id, nombre, modo, estado, intentos, entrante_id, entrante_fecha, entrada, adjuntos, creado, actualizado)
     VALUES (?, ?, ?, ?, ?, ?, 'pendiente', ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, cfg.id, c.id, c.contactId, nombre, cfg.modo, intentos, entrante.id, entrante.fecha, entrada, JSON.stringify(adjuntos), ahora, ahora).run();
  if (!r.meta.changes) return null; // otra vuelta ya lo pidió
  await despachar(env, cfg, id);
  return id;
}

async function despachar(env, cfg, id) {
  if (!env.GITHUB_TOKEN) return; // modo local: el redactor se corre a mano
  const r = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/redactar.yml/dispatches`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'agentes-dm',
    },
    body: JSON.stringify({ ref: 'main', inputs: { trabajo_id: id, clienta: cfg.id, secreto_claude: cfg.secreto_claude } }),
  });
  const estadoNuevo = r.status === 204 ? 'despachado' : 'error';
  await env.DB.prepare('UPDATE trabajos SET estado = ?, actualizado = ? WHERE id = ?').bind(estadoNuevo, Date.now(), id).run();
  if (estadoNuevo === 'error') await evento(env, cfg.id, 'error', `GitHub no aceptó el trabajo ${id}: ${r.status} ${(await r.text()).slice(0, 200)}`);
}

// ---------------------------------------------------------------- resultado de Claude

export async function procesarResultado(env, cuerpo) {
  const ahora = Date.now();
  const t = await env.DB.prepare('SELECT * FROM trabajos WHERE id = ?').bind(cuerpo.trabajo_id).first();
  if (!t) return { ok: false, motivo: 'no existe el trabajo' };
  if (!['pendiente', 'despachado', 'error'].includes(t.estado)) return { ok: false, motivo: `el trabajo ya está en ${t.estado}` };
  const cfg = CLIENTAS[t.clienta];
  const guardar = (campos) => {
    const claves = Object.keys(campos);
    return env.DB.prepare(`UPDATE trabajos SET ${claves.map((k) => `${k} = ?`).join(', ')}, actualizado = ? WHERE id = ?`)
      .bind(...claves.map((k) => campos[k]), ahora, t.id).run();
  };

  if (cuerpo.error) {
    await guardar({ estado: 'error', revision: JSON.stringify([cuerpo.error]) });
    await evento(env, t.clienta, 'error', `Claude falló en ${t.id}: ${cuerpo.error}`);
    return { ok: false, estado: 'error' };
  }

  const rev = revisar(cuerpo.borrador, cfg);
  const base = { borrador: cuerpo.borrador, mensajes: JSON.stringify(rev.mensajes), marca: rev.marca, revision: JSON.stringify(rev.problemas), costo: cuerpo.costo ?? null };
  if (rev.problemas.length) {
    if ((t.intentos || 1) < 2) {
      // Un reintento: la próxima vuelta del vigilante le vuelve a pedir la respuesta a Claude.
      await guardar({ ...base, estado: 'error' });
      await env.DB.prepare('UPDATE conversaciones SET esperando = 1 WHERE clienta = ? AND conv_id = ?').bind(t.clienta, t.conv_id).run();
      await evento(env, t.clienta, 'info', `Respuesta bloqueada para ${t.nombre}, se reintenta: ${rev.problemas.join('; ')}`);
      return { ok: true, estado: 'reintento', problemas: rev.problemas };
    }
    await guardar({ ...base, estado: 'bloqueado' });
    await evento(env, t.clienta, 'alerta', `Respuesta bloqueada para ${t.nombre}: ${rev.problemas.join('; ')}`);
    return { ok: true, estado: 'bloqueado', problemas: rev.problemas };
  }
  const esHumano = rev.marca && rev.marca.toUpperCase().startsWith('HUMANO');
  const estadoFinal = rev.marca === 'NO_RESPONDER' ? 'sin_respuesta' : esHumano ? 'humano' : 'enviado';

  if (t.modo !== 'vivo' || cfg.modo !== 'vivo') {
    await guardar({ ...base, estado: estadoFinal === 'enviado' ? 'sombra' : estadoFinal });
    return { ok: true, estado: 'sombra' };
  }

  // ---- modo vivo
  if (env.PERMITIR_ENVIOS !== 'si') {
    await guardar({ ...base, estado: 'bloqueado', revision: JSON.stringify(['los envíos están apagados (PERMITIR_ENVIOS)']) });
    return { ok: true, estado: 'bloqueado' };
  }
  const token = env[cfg.secreto_ghl];
  const lista = clasificar(await ghl.mensajes(token, t.conv_id, cfg.canal, 60), await textosDelBot(env, cfg, t.conv_id, ahora), cfg.textos_automaticos);
  const a = analizar(lista);
  if (!a.pendiente || !a.ultimaPersona || a.ultimaPersona.id !== t.entrante_id) {
    // Llegó otro mensaje o alguien respondió mientras Claude escribía: la próxima vuelta lo toma con todo el chat.
    await guardar({ ...base, estado: 'descartado' });
    await env.DB.prepare('UPDATE conversaciones SET esperando = 1 WHERE clienta = ? AND conv_id = ?').bind(cfg.id, t.conv_id).run();
    return { ok: true, estado: 'descartado' };
  }
  if (ahora - a.ultimaPersona.fecha > cfg.ventana_horas * HORA) {
    await guardar({ ...base, estado: 'descartado', revision: JSON.stringify(['fuera de la ventana de 24 horas']) });
    return { ok: true, estado: 'descartado' };
  }

  for (const [i, texto] of rev.mensajes.entries()) {
    if (i > 0) await new Promise((r) => setTimeout(r, 2500)); // en orden: si salen juntos llegan desordenados
    await ghl.enviar(token, t.contact_id, texto, cfg.tipo_envio || 'IG');
    await env.DB.prepare('INSERT INTO enviados (clienta, conv_id, texto, fecha) VALUES (?, ?, ?, ?)').bind(cfg.id, t.conv_id, texto, Date.now()).run();
  }
  if (esHumano) {
    const motivo = rev.marca.slice(7).trim().toLowerCase();
    const etiquetas = [...cfg.etiquetas_humano.siempre];
    for (const [clave, extra] of Object.entries(cfg.etiquetas_humano)) if (clave !== 'siempre' && motivo.includes(clave)) etiquetas.push(...extra);
    await ghl.agregarEtiquetas(token, t.contact_id, etiquetas);
    await env.DB.prepare('UPDATE conversaciones SET pausada_hasta = ?, motivo_pausa = ? WHERE clienta = ? AND conv_id = ?')
      .bind(ahora + 30 * 24 * HORA, motivo, cfg.id, t.conv_id).run();
    await evento(env, cfg.id, 'alerta', `${t.nombre} pasa a una persona: ${motivo}`);
  }
  await guardar({ ...base, estado: estadoFinal });
  return { ok: true, estado: estadoFinal };
}

// ---------------------------------------------------------------- estado

async function estado(env) {
  const desde = Date.now() - 24 * HORA;
  const { results: porEstado } = await env.DB.prepare('SELECT clienta, estado, COUNT(*) AS n FROM trabajos WHERE creado > ? GROUP BY clienta, estado').bind(desde).all();
  const { results: eventos } = await env.DB.prepare("SELECT * FROM eventos WHERE fecha > ? AND nivel != 'info' ORDER BY fecha DESC LIMIT 50").bind(desde).all();
  return { clientas: Object.values(CLIENTAS).map((c) => ({ id: c.id, activa: c.activa, modo: c.modo })), ultimas_24h: porEstado, eventos };
}
```

## `vigilante/src/chat.js`

```js
// Lee los mensajes de una conversación de GHL y decide si hay algo que responder.

export function normalizar(t) {
  return (t || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function tipoAdjunto(url) {
  const u = (url || '').toLowerCase().split('?')[0];
  if (/\.(jpe?g|png|webp|heic|gif)$/.test(u)) return '[foto]';
  if (/\.(ogg|m4a|aac|mp3|opus|wav)$/.test(u)) return '[audio]';
  // Los .mp4 que llegan con el mensaje del anuncio son el video del anuncio; las notas de voz llegan como .ogg.
  if (/\.(mp4|mov)$/.test(u)) return '[video]';
  if (u.includes('lookaside.fbsbx.com')) return '[publicación compartida]';
  return '[adjunto]';
}

// GHL guarda casi todos los mensajes dos veces: se quitan los repetidos seguidos.
function sinRepetidos(msgs) {
  const out = [];
  for (const m of msgs) {
    const prev = out[out.length - 1];
    const clave = `${m.direction}|${normalizar(m.body)}|${(m.attachments || []).length}`;
    if (prev && prev._clave === clave && Math.abs(Date.parse(m.dateAdded) - Date.parse(prev.dateAdded)) < 120000) continue;
    out.push({ ...m, _clave: clave });
  }
  return out;
}

// quien: persona | automatico | bot | equipo
// automaticos: textos fijos que manda solo el teléfono de la clienta (el saludo de WhatsApp Business).
export function clasificar(msgs, textosBot, automaticos = []) {
  const bot = new Set(textosBot.map(normalizar));
  const auto = automaticos.map(normalizar);
  return sinRepetidos(msgs).map((m) => {
    let quien;
    if (m.direction === 'inbound') quien = 'persona';
    else if (m.source === 'workflow') quien = 'automatico';
    else if (auto.some((a) => a && normalizar(m.body).includes(a))) quien = 'automatico';
    else if (bot.has(normalizar(m.body))) quien = 'bot';
    else quien = 'equipo';
    return { id: m.id, fecha: Date.parse(m.dateAdded), quien, texto: (m.body || '').trim(), adjuntos: m.attachments || [], conUsuario: !!m.userId };
  });
}

export function analizar(lista) {
  let iUltimaPersona = -1;
  for (let i = lista.length - 1; i >= 0; i--) if (lista[i].quien === 'persona') { iUltimaPersona = i; break; }
  if (iUltimaPersona < 0) return { pendiente: false };
  const despues = lista.slice(iUltimaPersona + 1);
  const respondido = despues.some((m) => m.quien === 'bot' || m.quien === 'equipo');
  const equipoDespues = despues.filter((m) => m.quien === 'equipo');
  return {
    pendiente: !respondido,
    ultimaPersona: lista[iUltimaPersona],
    equipoDespues,
  };
}

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

export function fechaLocal(ms, zona) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' })
      .formatToParts(new Date(ms)).map((x) => [x.type, x.value]),
  );
  const dia = DIAS[['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday)];
  return { texto: `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`, dia };
}

// Pasa "2026-12-03 16:00:00" (hora de la zona de GHL) a milisegundos.
function msDesdeZona(texto, zona) {
  const [f, h = '00:00:00'] = texto.split(' ');
  const [a, me, d] = f.split('-').map(Number);
  const [hh, mi] = h.split(':').map(Number);
  const supuesto = Date.UTC(a, me - 1, d, hh, mi);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(supuesto)).map((x) => [x.type, x.value]));
  const comoZona = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  return supuesto - (comoZona - supuesto);
}

const ESTADOS_CITA = { new: 'reservada, falta confirmar el adelanto', confirmed: 'confirmada', showed: 'ya asistió', noshow: 'no asistió', cancelled: 'cancelada', invalid: 'cancelada' };

export function textoCitas(citas, zonaGhl, cfg, ahora) {
  const utiles = citas
    .filter((c) => !c.deleted && c.startTime)
    .map((c) => ({ ...c, ms: msDesdeZona(c.startTime, zonaGhl) }))
    .filter((c) => c.ms > ahora - 24 * 60 * 60 * 1000)
    .sort((a, b) => a.ms - b.ms)
    .slice(0, 5);
  if (!utiles.length) return 'Citas de esta persona en la agenda: ninguna.';
  const lineas = utiles.map((c) => {
    const f = fechaLocal(c.ms, cfg.zona_horaria);
    const servicio = (c.title || 'cita').split(/ · | - /)[0].trim();
    const estado = ESTADOS_CITA[c.appointmentStatus || c.appoinmentStatus] || (c.appointmentStatus || 'sin estado');
    return `- ${servicio}: ${f.dia} ${f.texto} (${estado})`;
  });
  return `Citas de esta persona en la agenda:\n${lineas.join('\n')}`;
}

export function armarEntrada(lista, cfg, nombre, ahora, citas = null) {
  const etiqueta = { persona: 'Persona', automatico: 'Automático', bot: cfg.nombre_agente, equipo: cfg.nombre_agente };
  const visibles = lista.slice(-cfg.max_mensajes_chat);
  // Fotos y notas de voz recientes de la persona: se numeran para que el redactor las abra.
  const recientes = ahora - 6 * 60 * 60 * 1000;
  const adjuntos = [];
  const cuenta = { foto: 0, audio: 0 };
  for (let i = visibles.length - 1; i >= 0; i--) {
    const m = visibles[i];
    if (m.quien !== 'persona' || m.fecha < recientes) continue;
    for (const url of [...m.adjuntos].reverse()) {
      const t = tipoAdjunto(url);
      const tipo = t === '[foto]' ? 'foto' : t === '[audio]' ? 'audio' : null;
      if (!tipo || cuenta[tipo] >= (tipo === 'foto' ? 4 : 3)) continue;
      cuenta[tipo]++;
      adjuntos.push({ url, tipo, msg: m.id });
    }
  }
  const numero = { foto: 0, audio: 0 };
  for (const a of [...adjuntos].reverse()) a.id = `${a.tipo} ${++numero[a.tipo]}`;
  const lineas = visibles.map((m) => {
    let t = m.texto;
    if (m.adjuntos.length) {
      const marcas = m.adjuntos.map((url) => {
        const a = adjuntos.find((x) => x.url === url && x.msg === m.id);
        return a ? `[${a.id}]` : tipoAdjunto(url);
      });
      t = [t, ...marcas].filter(Boolean).join(' ');
    }
    // Lo que escribió alguien del equipo con usuario de GHL se marca aparte.
    const quien = m.quien === 'equipo' && m.conUsuario ? 'Equipo' : etiqueta[m.quien];
    return `[${fechaLocal(m.fecha, cfg.zona_horaria).texto}] ${quien}: ${t || '[mensaje vacío]'}`;
  });
  const hoy = fechaLocal(ahora, cfg.zona_horaria);
  const entrada =
    `Fecha y hora actual: ${hoy.dia} ${hoy.texto} (hora local del negocio)\n` +
    `Canal: ${cfg.nombre_canal || 'Instagram'}\n` +
    `Nombre de la persona en ${cfg.nombre_canal || 'Instagram'}: ${nombre || 'desconocido'}\n` +
    (citas ? `${citas}\n` : '') + '\n' +
    `Chat completo:\n${lineas.join('\n')}\n\nEscribe la respuesta de ${cfg.nombre_agente}.`;
  return { entrada, adjuntos: adjuntos.map(({ id, tipo, url }) => ({ id, tipo, url })) };
}
```

## `vigilante/src/ghl.js`

```js
// Llamadas a la API de GoHighLevel (LeadConnector) con la llave de cada subcuenta.

const BASE = 'https://services.leadconnectorhq.com';

async function llamar(token, metodo, ruta, { query, cuerpo, version = '2021-04-15' } = {}) {
  const url = new URL(BASE + ruta);
  if (query) for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) url.searchParams.set(k, v);
  const r = await fetch(url, {
    method: metodo,
    headers: {
      Authorization: `Bearer ${token}`,
      Version: version,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': 'agentes-dm/1.0',
    },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const texto = await r.text();
  let datos;
  try { datos = texto ? JSON.parse(texto) : {}; } catch { datos = { crudo: texto.slice(0, 300) }; }
  if (!r.ok) {
    const e = new Error(`GHL ${metodo} ${ruta} respondió ${r.status}: ${JSON.stringify(datos).slice(0, 300)}`);
    e.status = r.status;
    throw e;
  }
  return datos;
}

export async function conversacionesRecientes(token, locationId, limite = 40) {
  const d = await llamar(token, 'GET', '/conversations/search', {
    query: { locationId, limit: limite, sortBy: 'last_message_date', sort: 'desc' },
  });
  return d.conversations || [];
}

export async function mensajes(token, convId, tipo, limite = 60) {
  const d = await llamar(token, 'GET', `/conversations/${convId}/messages`, { query: { limit: limite, type: tipo } });
  const lista = (d.messages && d.messages.messages) || [];
  return lista.sort((a, b) => Date.parse(a.dateAdded) - Date.parse(b.dateAdded));
}

export async function contacto(token, contactId) {
  const d = await llamar(token, 'GET', `/contacts/${contactId}`, { version: '2021-07-28' });
  return d.contact || {};
}

// tipo: 'IG' (Instagram) o 'WhatsApp'.
export async function enviar(token, contactId, texto, tipo = 'IG') {
  return llamar(token, 'POST', '/conversations/messages', { cuerpo: { type: tipo, contactId, message: texto } });
}

// Citas del contacto. GHL las da en la hora de la subcuenta ("2026-12-03 16:00:00"), sin zona.
export async function citas(token, contactId) {
  const d = await llamar(token, 'GET', `/contacts/${contactId}/appointments`, { version: '2021-07-28' });
  return d.events || [];
}

export async function zonaHoraria(token, locationId) {
  const d = await llamar(token, 'GET', `/locations/${locationId}`, { version: '2021-07-28' });
  return (d.location || d).timezone || 'UTC';
}

export async function agregarEtiquetas(token, contactId, etiquetas) {
  if (!etiquetas.length) return;
  return llamar(token, 'POST', `/contacts/${contactId}/tags`, { cuerpo: { tags: etiquetas }, version: '2021-07-28' });
}
```

## `vigilante/src/revisar.js`

```js
// Revisa lo que escribió Claude antes de que salga a Instagram. Si algo falla, no se envía.

const SENALES_DE_RAZONAMIENTO = [
  /\b(step \d|the person|the user|i should|we should|she wants|they want|give (the )?link)/i,
  /\bpaso\s+\d/i,
  /\b(razonamiento|mi análisis|nota interna|como asistente debo)\b/i,
];
// Frases normales en una respuesta en inglés. Solo cuentan como razonamiento si la clienta no responde en inglés.
const SENALES_SI_NO_RESPONDE_EN_INGLES = /\b(she |i will|i'll|let me)/i;

export function separar(borrador) {
  let texto = (borrador || '').trim();
  let marca = null;
  const m = texto.match(/\[(HUMANO:[^\]]*|NO_RESPONDER)\]\s*$/i);
  if (m) {
    marca = m[1].trim();
    texto = texto.slice(0, m.index).trim();
  }
  if (/^\[NO_RESPONDER\]$/i.test(texto)) { marca = 'NO_RESPONDER'; texto = ''; }
  const mensajes = texto ? texto.split(/\n\s*---\s*\n/).map((x) => x.trim()).filter(Boolean) : [];
  return { mensajes, marca };
}

export function revisar(borrador, cfg) {
  const problemas = [];
  const { mensajes, marca } = separar(borrador);
  const todo = mensajes.join('\n');

  if (!mensajes.length && !marca) problemas.push('respuesta vacía');
  if (mensajes.length > 3) problemas.push(`${mensajes.length} mensajes (máximo 3)`);
  for (const t of mensajes) if (t.length > 650) problemas.push(`un mensaje de ${t.length} caracteres (máximo 650)`);
  const senales = cfg.responde_ingles ? SENALES_DE_RAZONAMIENTO : [...SENALES_DE_RAZONAMIENTO, SENALES_SI_NO_RESPONDE_EN_INGLES];
  for (const r of senales) if (r.test(todo)) { problemas.push(`parece razonamiento interno (${r})`); break; }
  if (/\[[^\]]*\]/.test(todo)) problemas.push('quedó una marca entre corchetes dentro del mensaje');
  if (/\*\*|^#+\s/m.test(todo)) problemas.push('formato de markdown');

  // Enlaces: solo a los dominios de la clienta.
  for (const url of todo.match(/https?:\/\/[^\s)]+/g) || []) {
    const host = url.replace(/^https?:\/\//, '').split(/[/?#]/)[0].replace(/^www\./, '');
    if (!cfg.dominios_permitidos.some((d) => host === d || host.endsWith('.' + d))) problemas.push(`enlace no permitido: ${host}`);
  }

  // Precios: cada monto tiene que estar en el prompt de la clienta.
  const montosPermitidos = new Set(cfg.montos_permitidos || []);
  for (const monto of todo.match(/\$\s?\d[\d.,]*/g) || []) {
    const limpio = monto.replace(/[^\d]/g, '');
    if (!montosPermitidos.has(limpio)) problemas.push(`monto que no está en el prompt: ${monto}`);
  }

  return { mensajes, marca, problemas };
}
```

## `vigilante/src/pagina.js`

```js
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
```

## `scripts/registrar.mjs`

```js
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
  if (/\{\{/.test(prompt)) throw new Error(`clientas/${id}/prompt.md todavía tiene {{espacios por llenar}}`);
  // Montos que el bot puede escribir: los que aparecen en su prompt.
  cfg.montos_permitidos = [...new Set((prompt.match(/\$\s?\d[\d.,]*/g) || []).map((m) => m.replace(/[^\d]/g, '')))];
  clientas[id] = cfg;
}

const salida = `// Archivo generado por scripts/registrar.mjs. No se edita a mano.\nexport const CLIENTAS = ${JSON.stringify(clientas, null, 2)};\n`;
writeFileSync(join(raiz, 'vigilante', 'src', 'clientas.generado.js'), salida);
console.log(`Clientas registradas: ${Object.keys(clientas).join(', ') || 'ninguna'}`);
```

## `scripts/nueva-clienta.sh`

```bash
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
```

## `scripts/exportar-prompt.py`

````python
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
````

## `scripts/guardar-token-claude.sh`

```bash
#!/usr/bin/env bash
# Crea un token de Claude (claude setup-token) y lo guarda directo como secreto de GitHub,
# sin copiar ni pegar. El token no queda escrito en ningún archivo.
# Uso: scripts/guardar-token-claude.sh [NOMBRE_DEL_SECRETO]   (por defecto CLAUDE_CODE_OAUTH_TOKEN)
set -euo pipefail
secreto="${1:-CLAUDE_CODE_OAUTH_TOKEN}"
repo="TU-USUARIO/agentes-dm"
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
```

## `scripts/sembrar-enviados.py`

```python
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
```

## `clientas/_plantilla/prompt.md`

Es el bloque de la sección 6 de esta guía, sin las líneas ```text de inicio y fin.
