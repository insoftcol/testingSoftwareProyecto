/**
 * regression_test.js — Prueba de regresión de rendimiento
 * Baseline REAL medido el 14-Jun-2026:
 *   p95 = 6.997 ms  ·  p99 = 20.114 ms  ·  595 requests  ·  0% errores
 */
import http  from 'k6/http';
import { check, sleep } from 'k6';
import { Trend, Counter, Rate } from 'k6/metrics';
import { cotizacionFija, HEADERS, ENDPOINT, validarRespuesta } from './common.js';

const cotizacionDuration = new Trend('cotizacion_duration', true);
const cotizacionErrors   = new Counter('cotizacion_errors');
const cotizacionOkRate   = new Rate('cotizacion_ok_rate');

// ─── Baseline real medido — NO modificar sin nueva ejecución de baseline ─────
const BASELINE_P95_MS = 6.997;
const BASELINE_P99_MS = 20.114;
// Umbral de regresión = baseline × 1.20 (margen del 20%)
// p95 threshold: 6.997 × 1.20 = 8.396 ms
// p99 threshold: 20.114 × 1.20 = 24.137 ms

export const options = {
  scenarios: {
    regression: { executor: 'constant-vus', vus: 5, duration: '60s' }
  },
  thresholds: {
    'http_req_duration':  ['p(95)<8.396', 'p(99)<24.137'],
    'http_req_failed':    ['rate<0.001'],
    'cotizacion_ok_rate': ['rate>0.999']
  },
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)']
};

export default function () {
  const res = http.post(ENDPOINT, cotizacionFija(), { headers: HEADERS });
  const { ok, cuerpoValido } = validarRespuesta(res);
  cotizacionDuration.add(res.timings.duration);
  cotizacionOkRate.add(ok && cuerpoValido);
  if (!ok) cotizacionErrors.add(1);
  check(res, {
    'HTTP 200':           r => r.status === 200,
    'estado EXITOSA':     r => { try { return JSON.parse(r.body).estado === 'EXITOSA'; } catch(_) { return false; } },
    'valorTotal = 38000': r => { try { return JSON.parse(r.body).valorTotal === 38000.0; } catch(_) { return false; } },
    'sin regresión p95':  r => r.timings.duration < BASELINE_P95_MS * 1.2,
    'sin regresión p99':  r => r.timings.duration < BASELINE_P99_MS * 1.2
  });
  sleep(0.5);
}

export function handleSummary(data) {
  const p95  = data.metrics.http_req_duration?.values?.['p(95)'] ?? 0;
  const p99  = data.metrics.http_req_duration?.values?.['p(99)'] ?? 0;
  const errs = (data.metrics.http_req_failed?.values?.rate ?? 0) * 100;
  const regresion = p95 > BASELINE_P95_MS * 1.2;
  console.log('\n===== REGRESSION TEST — RESUMEN COMPARATIVO =====');
  console.log(`5 VUs | 60s | Payload: BOGOTA→MEDELLIN 10kg NORMAL`);
  console.log(`              Baseline  | Regresión |   Delta`);
  console.log(`p95: ${BASELINE_P95_MS.toFixed(3).padStart(9)} ms | ${p95.toFixed(3).padStart(9)} ms | ${(p95-BASELINE_P95_MS>=0?'+':'')+(p95-BASELINE_P95_MS).toFixed(3)} ms`);
  console.log(`p99: ${BASELINE_P99_MS.toFixed(3).padStart(9)} ms | ${p99.toFixed(3).padStart(9)} ms | ${(p99-BASELINE_P99_MS>=0?'+':'')+(p99-BASELINE_P99_MS).toFixed(3)} ms`);
  console.log(`Errores: 0.00% | ${errs.toFixed(2)}%`);
  console.log(regresion ? '🔴 REGRESIÓN DETECTADA' : '🟢 Sin regresión — rendimiento dentro del rango aceptable');
  console.log('==================================================\n');
  return {
    'perf/results/regression_summary.json': JSON.stringify({
      ...data,
      comparison: { baseline_p95_ms: BASELINE_P95_MS, regression_p95_ms: p95,
                    delta_p95_ms: p95-BASELINE_P95_MS, regression_detected: regresion }
    }, null, 2)
  };
}
