/**
 * baseline_test.js — Prueba de línea base (Baseline Test)
 * ─────────────────────────────────────────────────────────
 * Propósito : Establecer el rendimiento del sistema bajo carga mínima.
 *             Sin carga de estrés — mide el "mejor caso real".
 *             Los resultados son la referencia para todos los demás escenarios.
 *
 * Configuración:
 *   VUs      : 5 (carga mínima controlada)
 *   Duración : 60 s
 *   Endpoint : POST /cotizacion
 *
 * SLO esperado para baseline:
 *   p95 < 100 ms  (más estricto que en load test)
 *   Error rate = 0%
 *
 * Ejecución:
 *   k6 run perf/scripts/baseline_test.js
 *   k6 run perf/scripts/baseline_test.js --out json=perf/results/baseline.json
 *   k6 run perf/scripts/baseline_test.js --env BASE_URL=http://localhost:30080
 */

import http   from 'k6/http';
import { check, sleep } from 'k6';
import { Trend, Counter, Rate } from 'k6/metrics';
import { generarCotizacion, cotizacionFija, HEADERS, ENDPOINT, validarRespuesta } from './common.js';

// ─── Métricas personalizadas ───────────────────────────────────────────────
const cotizacionDuration = new Trend('cotizacion_duration',  true);
const cotizacionErrors   = new Counter('cotizacion_errors');
const cotizacionOkRate   = new Rate('cotizacion_ok_rate');

// ─── Configuración del escenario ──────────────────────────────────────────
export const options = {
  scenarios: {
    baseline: {
      executor:  'constant-vus',
      vus:       5,
      duration:  '60s'
    }
  },
  thresholds: {
    // SLO de baseline — más estricto que load test
    'http_req_duration':    ['p(95)<100', 'p(99)<200'],
    'http_req_failed':      ['rate<0.001'],      // 0% de errores esperado
    'cotizacion_ok_rate':   ['rate>0.999'],
    'cotizacion_duration':  ['p(95)<100']
  },
  // Reporte de summary en español
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)']
};

// ─── Escenario principal ──────────────────────────────────────────────────
export default function () {
  // Alternar entre payload fijo y aleatorio (70/30)
  const payload = Math.random() < 0.70 ? cotizacionFija() : generarCotizacion();

  const res = http.post(ENDPOINT, payload, { headers: HEADERS });

  const { ok, cuerpoValido } = validarRespuesta(res);

  // Registrar métricas
  cotizacionDuration.add(res.timings.duration);
  cotizacionOkRate.add(ok && cuerpoValido);
  if (!ok) cotizacionErrors.add(1);

  // Verificaciones con check (aparecen en el summary)
  check(res, {
    'HTTP 200':               r => r.status === 200,
    'estado EXITOSA':         r => { try { return JSON.parse(r.body).estado === 'EXITOSA'; } catch(_) { return false; } },
    'valorTotal > 0':         r => { try { return JSON.parse(r.body).valorTotal > 0; } catch(_) { return false; } },
    'latencia < 100 ms':      r => r.timings.duration < 100,
    'latencia < 200 ms':      r => r.timings.duration < 200
  });

  sleep(0.5);   // 500 ms entre iteraciones — patrón de usuario normal
}

// ─── Resumen post-ejecución ────────────────────────────────────────────────
export function handleSummary(data) {
  console.log('\n===== BASELINE TEST — RESUMEN =====');
  console.log(`VUs: 5 | Duración: 60s | Endpoint: POST /cotizacion`);
  console.log(`Total requests   : ${data.metrics.http_reqs?.values?.count ?? 'N/A'}`);
  console.log(`p95 latencia     : ${(data.metrics.http_req_duration?.values?.['p(95)'] ?? 0).toFixed(2)} ms`);
  console.log(`p99 latencia     : ${(data.metrics.http_req_duration?.values?.['p(99)'] ?? 0).toFixed(2)} ms`);
  console.log(`Tasa de error    : ${((data.metrics.http_req_failed?.values?.rate ?? 0) * 100).toFixed(2)}%`);
  console.log(`Throughput       : ${(data.metrics.http_reqs?.values?.rate ?? 0).toFixed(2)} req/s`);
  console.log('====================================\n');

  return {
    'perf/results/baseline_summary.json': JSON.stringify(data, null, 2)
  };
}
