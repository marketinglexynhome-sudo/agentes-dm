// Archivo generado por scripts/registrar.mjs. No se edita a mano.
export const CLIENTAS = {
  "lexyn": {
    "id": "lexyn",
    "nombre_negocio": "Lexyn Home",
    "nombre_agente": "Camila",
    "activa": true,
    "modo": "sombra",
    "ghl_location_id": "NkjCRxfvgXNNyHY0VgbR",
    "secreto_ghl": "GHL_TOKEN_LEXYN",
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
    "dominios_permitidos": [
      "lexynhome.co"
    ],
    "etiquetas_excluir": [
      "humano:requerido",
      "no-cliente",
      "agente:pausado"
    ],
    "contactos_excluir": [],
    "etiquetas_humano": {
      "siempre": [
        "humano:requerido"
      ],
      "no es cliente": [
        "no-cliente"
      ],
      "profesional": [
        "tipo:pro"
      ],
      "pago": [
        "anticipo:por-verificar"
      ],
      "visita a casa": [
        "cita:casa-por-agendar"
      ]
    },
    "incluir_citas": true,
    "agenda": {
      "dias": 7,
      "max_horas_por_dia": 8,
      "calendarios": {
        "showroom": {
          "id": "QuN4hLiCkpBx38NXanJ7",
          "minutos": 60,
          "nombre": "Asesoría personalizada en el showroom",
          "etiqueta": "cita:tienda"
        },
        "virtual": {
          "id": "Gsj0GTqctiLtzJ9C9g4H",
          "minutos": 45,
          "nombre": "Asesoría por videollamada",
          "etiqueta": "cita:virtual"
        }
      }
    },
    "montos_permitidos": []
  }
};
