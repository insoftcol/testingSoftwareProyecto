/**
 * spike_test.js — Prueba de pico (Spike Test)
 * ─────────────────────────────────────────────
 * Propósito : Evaluar cómo reacciona el sistema ante un spike súbito de
 *             tráfico — como el que ocurre cuando un cliente masivo hace
 *             muchas cotizaciones simultáneas de golpe.
 *             Se evalúa: tiempo de degradación, tiempo de recuperación,
 *             y si el sistema vuelve a los niveles de baseline post-pico.
 *
 * Configuración:
 *   Fase 1 — Idle:       5 VUs por 30s (estado normal)
 *   Fase 2 — Spike:      5 → 200 VUs en 10 segundos (pico instantáneo)
 *   Fase 3 — Pico hold:  200 VUs por 2 minutos
 *   Fase 4 — Bajada:     200 → 5 VUs en 10 segundos
 *   Fase 5 — Recuperación: 5 VUs por 2 minutos (¿vuelve al baseline?)
 *   Total: ~5 minutos
 *
 * Métrica clave: ¿El p95 vuelve a < 200 ms después del pico?
 *
 * Ejecución:
 *   k6 run perf/scripts/spike_test.js
 *   k6 run perf/scripts/spike_test.js --out json=perf/results/spike.json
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
    { duration: '30s', target: 5   },  // Idle — tráfico mínimo
    { duration: '10s', target: 200 },  // PICO SÚBITO
    { duration: '2m',  target: 200 },  // Mantener pico
    { duration: '10s', target: 5   },  // Caída brusca
    { duration: '2m',  target: 5   }   // Recuperación — ¿vuelve a la normalidad?
  ],
  thresholds: {
    // Toleramos degradación durante el pico,
    // pero el sistema NO debe caer del todo
    'http_req_failed':   ['rate<0.10'],   // max 10% de errores durante pico
    'http_req_duration': ['p(99)<2000']   // p99 < 2s incluso en el pico
  },
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)']
};

export default function () {
  const res = http.post(ENDPOINT, generarCotizacion(), {
    headers: HEADERS,
    timeout: '8s'
  });

  const { ok, cuerpoValido } = validarRespuesta(res);

  cotizacionDuration.add(res.timings.duration);
  cotizacionOkRate.add(ok && cuerpoValido);
  if (!ok) cotizacionErrors.add(1);

  check(res, {
    'no timeout (HTTP 0)': r => r.status !== 0,
    'no error 500':        r => r.status !== 500,
    'respondió':           r => r.body && r.body.length > 0
  });

  sleep(0.05);   // think time mínimo — simular pico real
}

export function handleSummary(data) {
  const p95   = (data.metrics.http_req_duration?.values?.['p(95)'] ?? 0).toFixed(2);
  const p99   = (data.metrics.http_req_duration?.values?.['p(99)'] ?? 0).toFixed(2);
  const errors = ((data.metrics.http_req_failed?.values?.rate ?? 0) * 100).toFixed(2);

  console.log('\n===== SPIKE TEST — RESUMEN =====');
  console.log(`Pico: 5→200 VUs en 10s | Recuperación: 2 min post-pico`);
  console.log(`p95 global: ${p95} ms`);
  console.log(`p99 global: ${p99} ms`);
  console.log(`Errores   : ${errors}%`);
  console.log('ANALIZAR: tendencia de latencia durante recuperación');
  console.log('================================\n');

  return {
    'perf/results/spike_summary.json': JSON.stringify(data, null, 2)
  };
}
