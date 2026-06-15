/**
 * soak_test.js — Prueba de resistencia (Soak Test)
 * ──────────────────────────────────────────────────
 * Propósito : Detectar problemas que solo aparecen bajo carga sostenida
 *             durante un período prolongado:
 *             - Memory leaks en la JVM (heap creciendo sin liberar)
 *             - Crecimiento no acotado de cotizacion_log en H2
 *             - Connection pool exhaustion (hikari)
 *             - Degradación gradual del throughput (GC pressure)
 *
 * Configuración:
 *   30 VUs constantes durante 30 minutos (2 horas para ambiente de producción)
 *   30 min es académicamente representativo
 *
 * ⚠️  Esta prueba dura 30 minutos. Planificar tiempo de ejecución.
 *
 * SLO Soak:
 *   p95 estable (< 200 ms) durante TODA la prueba sin degradación progresiva
 *   Error rate < 1% en cualquier ventana de 5 minutos
 *
 * Ejecución:
 *   k6 run perf/scripts/soak_test.js
 *   k6 run perf/scripts/soak_test.js --out json=perf/results/soak.json
 *
 * Para entorno académico acelerado (5 min):
 *   k6 run perf/scripts/soak_test.js --env DURATION=5m
 */

import http  from 'k6/http';
import { check, sleep } from 'k6';
import { Trend, Counter, Rate } from 'k6/metrics';
import { generarCotizacion, HEADERS, ENDPOINT, validarRespuesta } from './common.js';

const DURATION = __ENV.DURATION || '30m';

const cotizacionDuration = new Trend('cotizacion_duration', true);
const cotizacionErrors   = new Counter('cotizacion_errors');
const cotizacionOkRate   = new Rate('cotizacion_ok_rate');

export const options = {
  stages: [
    { duration: '1m',    target: 30 },   // Ramp-up suave
    { duration: DURATION, target: 30 },  // Carga sostenida (configurable)
    { duration: '1m',    target: 0  }    // Ramp-down
  ],
  thresholds: {
    'http_req_duration': ['p(95)<200', 'p(99)<500'],
    'http_req_failed':   ['rate<0.01'],
    'cotizacion_ok_rate': ['rate>0.99']
  },
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)']
};

// Contador de iteraciones para logging periódico
let iterCount = 0;

export default function () {
  iterCount++;

  const res = http.post(ENDPOINT, generarCotizacion(), {
    headers: HEADERS,
    timeout: '5s'
  });

  const { ok, cuerpoValido } = validarRespuesta(res);

  cotizacionDuration.add(res.timings.duration);
  cotizacionOkRate.add(ok && cuerpoValido);
  if (!ok) cotizacionErrors.add(1);

  check(res, {
    'HTTP 200':         r => r.status === 200,
    'estado EXITOSA':   r => { try { return JSON.parse(r.body).estado === 'EXITOSA'; } catch(_) { return false; } },
    'latencia < 200 ms': r => r.timings.duration < 200,
    'latencia < 500 ms': r => r.timings.duration < 500
  });

  // Log de alerta si la latencia supera el SLO
  if (res.timings.duration > 500) {
    console.warn(`⚠ Latencia alta detectada: ${res.timings.duration.toFixed(0)} ms en iteración ${iterCount}`);
  }

  sleep(0.3);  // 300 ms think time — carga moderada sostenida
}

export function handleSummary(data) {
  const p95   = (data.metrics.http_req_duration?.values?.['p(95)'] ?? 0).toFixed(2);
  const p99   = (data.metrics.http_req_duration?.values?.['p(99)'] ?? 0).toFixed(2);
  const avg   = (data.metrics.http_req_duration?.values?.avg ?? 0).toFixed(2);
  const max   = (data.metrics.http_req_duration?.values?.max ?? 0).toFixed(2);
  const errors = ((data.metrics.http_req_failed?.values?.rate ?? 0) * 100).toFixed(2);
  const total  = data.metrics.http_reqs?.values?.count ?? 0;

  console.log('\n===== SOAK TEST — RESUMEN =====');
  console.log(`30 VUs | Duración: ${DURATION}`);
  console.log(`Total requests : ${total}`);
  console.log(`Latencia avg   : ${avg} ms`);
  console.log(`Latencia p95   : ${p95} ms  (SLO: < 200 ms)`);
  console.log(`Latencia p99   : ${p99} ms`);
  console.log(`Latencia max   : ${max} ms`);
  console.log(`Tasa de error  : ${errors}%`);
  console.log('ANALIZAR: tendencia de latencia en el tiempo (ver JSON)');
  console.log('BUSCAR: crecimiento de p95 en la segunda mitad de la prueba');
  console.log('===============================\n');

  return {
    'perf/results/soak_summary.json': JSON.stringify(data, null, 2)
  };
}
