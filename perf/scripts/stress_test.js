/**
 * stress_test.js — Prueba de estrés (Stress Test)
 * ──────────────────────────────────────────────────
 * Propósito : Encontrar el límite de capacidad del sistema — el punto donde
 *             la latencia se dispara o la tasa de errores supera el SLO.
 *             Identifica cuellos de botella: thread pool, H2 write lock,
 *             GC pressure, pool de conexiones.
 *
 * Configuración:
 *   Rampa progresiva en escalones de 50 VUs cada 2 minutos:
 *   0 → 50 → 100 → 150 → 200 → 250 → 0
 *   Total: ~13 minutos
 *
 * Nota de diseño: El Tomcat por defecto en Spring Boot 2.7 tiene 200 threads
 * de trabajo. Se espera degradación notable entre 150–200 VUs cuando H2
 * entra en contención de escritura en cotizacion_log.
 *
 * SLO (Stress Test) — más permisivos que load:
 *   p95 < 1000 ms
 *   Error rate < 5%  (se acepta degradación controlada)
 *
 * Ejecución:
 *   k6 run perf/scripts/stress_test.js
 *   k6 run perf/scripts/stress_test.js --out json=perf/results/stress.json
 */

import http  from 'k6/http';
import { check, sleep } from 'k6';
import { Trend, Counter, Rate } from 'k6/metrics';
import { generarCotizacion, HEADERS, ENDPOINT, validarRespuesta } from './common.js';

const cotizacionDuration = new Trend('cotizacion_duration', true);
const cotizacionErrors   = new Counter('cotizacion_errors');
const cotizacionOkRate   = new Rate('cotizacion_ok_rate');

export const options = {
  stages: [
    { duration: '30s', target: 50  },  // Inicio gradual
    { duration: '2m',  target: 50  },  // Tier 1 — load normal
    { duration: '1m',  target: 100 },  // Escalón 1
    { duration: '2m',  target: 100 },  // Tier 2 — carga alta
    { duration: '1m',  target: 150 },  // Escalón 2
    { duration: '2m',  target: 150 },  // Tier 3 — presión alta
    { duration: '1m',  target: 200 },  // Escalón 3 — zona de quiebre esperada
    { duration: '2m',  target: 200 },  // Tier 4 — mantener y observar
    { duration: '1m',  target: 250 },  // Escalón 4 — más allá del límite
    { duration: '30s', target: 0   }   // Ramp-down
  ],
  thresholds: {
    // Umbrales permisivos — el objetivo es observar, no pasar/fallar
    'http_req_duration':    ['p(95)<1000'],
    'http_req_failed':      ['rate<0.05'],
    'cotizacion_ok_rate':   ['rate>0.95']
  },
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)']
};

export default function () {
  const res = http.post(ENDPOINT, generarCotizacion(), {
    headers: HEADERS,
    timeout: '5s'   // timeout explícito — detectar cuelgues bajo estrés
  });

  const { ok, cuerpoValido } = validarRespuesta(res);

  cotizacionDuration.add(res.timings.duration);
  cotizacionOkRate.add(ok && cuerpoValido);
  if (!ok) cotizacionErrors.add(1);

  check(res, {
    'HTTP 200 o 4xx (no 5xx)':   r => r.status !== 500 && r.status !== 503,
    'respuesta recibida':        r => r.status !== 0,
    'latencia < 1000 ms':        r => r.timings.duration < 1000
  });

  sleep(0.1);   // Think time reducido — simular alta concurrencia
}

export function handleSummary(data) {
  const p95   = (data.metrics.http_req_duration?.values?.['p(95)'] ?? 0).toFixed(2);
  const p99   = (data.metrics.http_req_duration?.values?.['p(99)'] ?? 0).toFixed(2);
  const errors = ((data.metrics.http_req_failed?.values?.rate ?? 0) * 100).toFixed(2);
  const total  = data.metrics.http_reqs?.values?.count ?? 0;
  const rps    = (data.metrics.http_reqs?.values?.rate ?? 0).toFixed(2);

  console.log('\n===== STRESS TEST — RESUMEN =====');
  console.log(`Ramp: 0→50→100→150→200→250 VUs`);
  console.log(`Total requests  : ${total}`);
  console.log(`p95 latencia    : ${p95} ms`);
  console.log(`p99 latencia    : ${p99} ms`);
  console.log(`Tasa de error   : ${errors}%`);
  console.log(`Throughput pico : ${rps} req/s`);
  console.log('NOTA: Analizar en qué tier de VUs comenzó la degradación');
  console.log('=================================\n');

  return {
    'perf/results/stress_summary.json': JSON.stringify(data, null, 2)
  };
}
