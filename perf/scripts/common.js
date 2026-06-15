/**
 * common.js — Utilidades compartidas para pruebas de rendimiento
 * Proyecto: logistica-integracion (Cotizador Logístico)
 * Curso: Testing y Validación de Software — Universidad de La Sabana 2026
 */

// ─── URL base configurable por env var ───────────────────────────────────────
export const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080';
export const ENDPOINT  = `${BASE_URL}/cotizacion`;

// ─── Datos de prueba — 8 ciudades Colombia + 3 tipos de envío ────────────────
const CIUDADES = [
  'BOGOTA', 'MEDELLIN', 'CALI', 'BARRANQUILLA',
  'CARTAGENA', 'BUCARAMANGA', 'MANIZALES', 'PEREIRA'
];

const TIPOS_ENVIO = ['NORMAL', 'EXPRESO', 'REFRIGERADO'];

// Pesos realistas (1–500 kg)
const PESOS = [1.0, 2.5, 5.0, 10.0, 15.0, 25.0, 50.0, 100.0, 200.0, 500.0];

/**
 * Genera un payload válido aleatorio para POST /cotizacion
 * Garantiza que origen !== destino
 */
export function generarCotizacion() {
  const origenIdx   = Math.floor(Math.random() * CIUDADES.length);
  let destinoIdx    = Math.floor(Math.random() * CIUDADES.length);
  while (destinoIdx === origenIdx) {
    destinoIdx = Math.floor(Math.random() * CIUDADES.length);
  }
  return JSON.stringify({
    ciudadOrigen:   CIUDADES[origenIdx],
    ciudadDestino:  CIUDADES[destinoIdx],
    pesoKg:         PESOS[Math.floor(Math.random() * PESOS.length)],
    tipoEnvio:      TIPOS_ENVIO[Math.floor(Math.random() * TIPOS_ENVIO.length)]
  });
}

/**
 * Payload fijo para pruebas de regresión (comparación reproducible)
 * BOGOTA → MEDELLIN, 10 kg, NORMAL = $38.000 esperado
 */
export function cotizacionFija() {
  return JSON.stringify({
    ciudadOrigen:  'BOGOTA',
    ciudadDestino: 'MEDELLIN',
    pesoKg:        10.0,
    tipoEnvio:     'NORMAL'
  });
}

// ─── Headers HTTP comunes ─────────────────────────────────────────────────────
export const HEADERS = {
  'Content-Type': 'application/json',
  'Accept':       'application/json'
};

// ─── Definición de SLOs (Service Level Objectives) ───────────────────────────
// Justificación: Spring Boot + H2 in-memory en hardware dedicado.
// p95 < 200 ms es alcanzable con < 100 VUs concurrentes.
// p99 < 500 ms cubre picos de GC y write contention de H2.
export const SLO = {
  p95_ms:        200,   // 95% de peticiones bajo 200 ms
  p99_ms:        500,   // 99% de peticiones bajo 500 ms
  error_rate:    0.01,  // menos del 1% de errores HTTP
  throughput_min: 50    // mínimo 50 req/s en load test
};

// ─── Validación de respuesta ──────────────────────────────────────────────────
/**
 * Verifica que la respuesta sea HTTP 200 con estado EXITOSA
 */
export function validarRespuesta(res) {
  const ok = res.status === 200;
  let cuerpoValido = false;
  try {
    const body = JSON.parse(res.body);
    cuerpoValido = body.estado === 'EXITOSA' && typeof body.valorTotal === 'number';
  } catch (_) {}
  return { ok, cuerpoValido };
}
