/**
 * load_test.js — Prueba de carga (Load Test)
 * ────────────────────────────────────────────
 * Propósito : Validar que el sistema soporta la carga esperada en producción
 *             de manera sostenida, sin degradación.
 *
 * Configuración:
 *   Fase 1: Ramp-up   0 → 50 VUs en 1 minuto
 *   Fase 2: Steady    50 VUs por 5 minutos
 *   Fase 3: Ramp-down 50 → 0 VUs en 30 segundos
 *   Total: ~6.5 minutos
 *
 * SLO (Load Test):
 *   p95 < 200 ms
 *   p99 < 500 ms
 *   Error rate < 1%
 *   Throughput ≥ 50 req/s en fase steady
 *
 * Ejecución:
 *   k6 run perf/scripts/load_test.js
 *   k6 run perf/scripts/load_test.js --out json=perf/results/load.json
 *   k6 run perf/scripts/load_test.js --env BASE_URL=http://localhost:30080
 */

import http   from 'k6/http';
import { check, sleep } from 'k6';
import { Trend, Counter, Rate } from 'k6/metrics';
import { generarCotizacion, HEADERS, ENDPOINT, validarRespuesta } from './common.js';

const cotizacionDuration = new Trend('cotizacion_duration', true);
const cotizacionErrors   = new Counter('cotizacion_errors');
const cotizacionOkRate   = new Rate('cotizacion_ok_rate');

export const options = {
  stages: [
    { duration: '1m',   target: 50 },   // Ramp-up gradual
    { duration: '5m',   target: 50 },   // Carga sostenida (steady state)
    { duration: '30s',  target: 0  }    // Ramp-down controlado
  ],
  thresholds: {
    'http_req_duration':    ['p(95)<200', 'p(99)<500'],
    'http_req_failed':      ['rate<0.01'],
    'cotizacion_ok_rate':   ['rate>0.99'],
    'cotizacion_duration':  ['p(95)<200']
  },
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)']
};

export default function () {
  const res = http.post(ENDPOINT, generarCotizacion(), { headers: HEADERS });

  const { ok, cuerpoValido } = validarRespuesta(res);

  cotizacionDuration.add(res.timings.duration);
  cotizacionOkRate.add(ok && cuerpoValido);
  if (!ok) cotizacionErrors.add(1);

  check(res, {
    'HTTP 200':           r => r.status === 200,
    'estado EXITOSA':     r => { try { return JSON.parse(r.body).estado === 'EXITOSA'; } catch(_) { return false; } },
    'p95 < 200 ms':       r => r.timings.duration < 200,
    'cuerpo válido':      r => { try { const b = JSON.parse(r.body); return b.valorTotal > 0; } catch(_) { return false; } }
  });

  // Think time variable — simula comportamiento real de usuario
  sleep(Math.random() * 0.5 + 0.2);   // 200–700 ms entre peticiones
}

export function handleSummary(data) {
  const p95  = (data.metrics.http_req_duration?.values?.['p(95)'] ?? 0).toFixed(2);
  const p99  = (data.metrics.http_req_duration?.values?.['p(99)'] ?? 0).toFixed(2);
  const rate = ((data.metrics.http_req_failed?.values?.rate ?? 0) * 100).toFixed(2);
  const rps  = (data.metrics.http_reqs?.values?.rate ?? 0).toFixed(2);
  const total = data.metrics.http_reqs?.values?.count ?? 0;

  console.log('\n===== LOAD TEST — RESUMEN =====');
  console.log(`VUs pico: 50 | Duración: ~6.5 min`);
  console.log(`Total requests : ${total}`);
  console.log(`p95 latencia   : ${p95} ms  (SLO: < 200 ms)`);
  console.log(`p99 latencia   : ${p99} ms  (SLO: < 500 ms)`);
  console.log(`Tasa de error  : ${rate}%   (SLO: < 1%)`);
  console.log(`Throughput     : ${rps} req/s`);
  console.log('================================\n');

  return {
    'perf/results/load_summary.json': JSON.stringify(data, null, 2)
  };
}
