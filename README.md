# Proyecto Final — Pruebas de Carga y Rendimiento
## Cotizador Logístico · `logistica-integracion`

| Campo | Valor |
|-------|-------|
| **Autores** | Fredy Orlando Pulido Quintero · Myriam Andrea Martinez Fontecha |
| **Empresa** | INSOFTCOL S.A. |
| **Programa** | Maestría en Arquitectura de Software — Universidad de La Sabana |
| **Materia** | Testing y Validación de Software |
| **Profesor** | César Augusto Vega Fernández |
| **Año** | 2026 |

---

## 1. Introducción y arquitectura del sistema

El sistema evaluado es **`logistica-integracion`**, un microservicio REST de cotización logística desarrollado en la Unidad 4 del curso. Calcula tarifas de transporte entre ciudades colombianas según peso y tipo de envío, y persiste cada cotización en un log de auditoría H2.

### Stack tecnológico

| Capa | Tecnología | Versión |
|------|-----------|---------|
| Lenguaje | Java | 21.0.7 |
| Framework | Spring Boot | 2.7.18 |
| Persistencia | H2 in-memory | 2.2.224 |
| Herramienta de carga | k6 | Grafana Labs |
| Hardware | Mac mini M4 | arm64 · 16 GB RAM |

### Arquitectura (Clean Architecture)

```
delivery/rest  →  CotizacionController + CotizacionDTO
                         ↓
application/usecase  →  CotizacionUseCase
                         ↓
infrastructure/persistence  →  LogisticaRepositoryImpl (H2)
                                 cotizacion_log table
```

### Endpoint bajo prueba

```
POST http://localhost:8080/cotizacion
Content-Type: application/json

{ "ciudadOrigen":"BOGOTA", "ciudadDestino":"MEDELLIN",
  "pesoKg":10.0, "tipoEnvio":"NORMAL" }

→ HTTP 200  {"estado":"EXITOSA","valorTotal":38000.0}
```

Fórmula: (base_distancia + precio_kg × pesoKg) × multiplicador_tipo  
donde NORMAL=1.0 · EXPRESO=1.5 · REFRIGERADO=2.0

---

## 2. Definición de SLO

| SLO | Valor | Justificación |
|-----|-------|--------------|
| p95 latencia | < 200 ms | Cálculo O(1) sin I/O externo. 200 ms = umbral de respuesta inmediata percibida |
| p99 latencia | < 500 ms | Cubre pausas G1GC (≤200 ms) + write lock H2 |
| Tasa de error | < 1% | Estándar industria para APIs internas B2B |
| Throughput | ≥ 50 req/s | 50 usuarios × 1 cotización/s = carga esperada |
| Disponibilidad | ≥ 99% | 7.2 min downtime/semana aceptable |

---

## 3. Configuración de escenarios

| # | Escenario | Script | VUs | Duración | Propósito |
|---|-----------|--------|-----|----------|-----------|
| 1 | Baseline | `baseline_test.js` | 5 | 60 s | Línea base de referencia |
| 2 | Load | `load_test.js` | 0→50→0 | 6.5 min | Carga esperada en producción |
| 3 | Stress | `stress_test.js` | 0→250 escalones | 13 min | Punto de quiebre |
| 4 | Spike | `spike_test.js` | 5→200→5 | 4.8 min | Pico súbito y recuperación |
| 5 | Soak | `soak_test.js` | 30 | 32 min | Degradación por tiempo |
| 6 | Regression | `regression_test.js` | 5 | 60 s | Comparación post-cambio |

---

## 4. Resultados detallados

> Ambiente: Mac mini M4 · arm64 · 16 GB RAM · Spring Boot 2.7.18 + H2 in-memory

### 4.1 Baseline — 5 VUs · 60 s · 595 requests

| Métrica | Resultado | SLO | ✅ |
|---------|-----------|-----|---|
| avg | 4.385 ms | — | — |
| p50 | 3.834 ms | — | — |
| p90 | 5.730 ms | — | — |
| **p95** | **6.997 ms** | < 100 ms | ✅ |
| **p99** | **20.114 ms** | < 200 ms | ✅ |
| max | 25.893 ms | — | — |
| **Errores** | **0.00%** | = 0% | ✅ |
| Throughput | 9.889 req/s | — | — |

### 4.2 Load Test — 0→50→0 VUs · 6.5 min · 38.170 requests

| Métrica | Resultado | SLO | ✅ |
|---------|-----------|-----|---|
| avg | 1.362 ms | — | — |
| p50 | 1.180 ms | — | — |
| p90 | 1.963 ms | — | — |
| **p95** | **2.154 ms** | < 200 ms | ✅ |
| **p99** | **3.395 ms** | < 500 ms | ✅ |
| max | 119.226 ms | — | — |
| **Errores** | **0.00%** | < 1% | ✅ |
| **Throughput** | **97.857 req/s** | ≥ 50 req/s | ✅ |

### 4.3 Stress Test — 0→250 VUs · 13 min · 972.770 requests

| Métrica | Resultado | SLO | ✅ |
|---------|-----------|-----|---|
| avg | 2.409 ms | — | — |
| p50 | 1.524 ms | — | — |
| p90 | 5.460 ms | — | — |
| **p95** | **7.324 ms** | < 1.000 ms | ✅ |
| **p99** | **12.315 ms** | — | — |
| max | 172.045 ms | — | — |
| **Errores** | **0.00%** | < 5% | ✅ |
| Throughput | 1.247,095 req/s | — | — |

Punto de quiebre: **no se encontró** dentro de los 250 VUs en Mac mini M4.

### 4.4 Spike Test — 5→200→5 VUs · 4.8 min · 508.490 requests

| Métrica | Resultado | SLO | ✅ |
|---------|-----------|-----|---|
| avg | 1.948 ms | — | — |
| p50 | 1.162 ms | — | — |
| p90 | 2.786 ms | — | — |
| **p95** | **4.459 ms** | — | — |
| **p99** | **14.309 ms** | < 2.000 ms | ✅ |
| max | 251.037 ms | — | — |
| **Errores** | **0.00%** | < 10% | ✅ |
| Throughput | 1.753,084 req/s | — | — |

### 4.5 Soak Test — 30 VUs · 32 min · 184.008 requests

| Métrica | Resultado | SLO | ✅ |
|---------|-----------|-----|---|
| avg | 2.488 ms | — | — |
| p50 | 2.046 ms | — | — |
| p90 | 4.099 ms | — | — |
| **p95** | **5.076 ms** | < 200 ms | ✅ |
| **p99** | **8.812 ms** | < 500 ms | ✅ |
| max | 101.777 ms | — | — |
| **Errores** | **0.00%** | < 1% | ✅ |
| Throughput | 95.826 req/s | — | — |

### 4.6 Regression Test — 5 VUs · 60 s · 600 requests

| Métrica | Baseline real | Regression | Delta | Regresión |
|---------|--------------|-----------|-------|-----------|
| **p95** | **6.997 ms** | **4.383 ms** | **−2.614 ms** | 🟢 No |
| **p99** | **20.114 ms** | **9.000 ms** | **−11.114 ms** | 🟢 No |
| Errores | 0.00% | 0.00% | — | 🟢 No |

> Criterio: p95_actual > p95_baseline × 1.20 → 4.383 ms vs umbral 8.396 ms → **sin regresión** ✅

---

## 5. Comparación entre escenarios

| Escenario | VUs | avg (ms) | p95 (ms) | p99 (ms) | max (ms) | Errores | req/s | Total req |
|-----------|-----|----------|----------|----------|----------|---------|-------|-----------|
| Baseline | 5 | 4.385 | 6.997 | 20.114 | 25.893 | 0% | 9.889 | 595 |
| Load | 50 | 1.362 | 2.154 | 3.395 | 119.226 | 0% | 97.857 | 38.170 |
| Stress | 250 | 2.409 | 7.324 | 12.315 | 172.045 | 0% | 1.247,095 | 972.770 |
| Spike | 200 | 1.948 | 4.459 | 14.309 | 251.037 | 0% | 1.753,084 | 508.490 |
| Soak | 30 | 2.488 | 5.076 | 8.812 | 101.777 | 0% | 95.826 | 184.008 |
| Regression | 5 | 2.183 | 4.383 | 9.000 | 16.025 | 0% | 9.935 | 600 |

**Hallazgo principal:** el sistema superó todos los SLOs en todos los escenarios con 0% de errores. La latencia p95 se mantuvo entre 2 y 7 ms desde 5 hasta 250 VUs, demostrando escalabilidad casi lineal en el Mac mini M4.

**Efecto JIT:** el p95 bajo load (2.154 ms, 50 VUs) fue inferior al baseline (6.997 ms, 5 VUs), porque el compilador JIT de la JVM optimiza los hot paths con mayor volumen de peticiones.

**Picos de latencia máxima:** el único patrón anómalo son los valores `max` elevados (hasta 251 ms en spike), atribuibles a pausas del G1GC → documentado como **DR-01**.

---

## 6. Cuellos de botella identificados

| # | Cuello de botella | Visible en tests | Riesgo en producción |
|---|------------------|-----------------|----------------------|
| 1 | Pausas GC por crecimiento de cotizacion_log | Sí — max 251 ms | Alto en ejecuciones prolongadas |
| 2 | H2 write lock en INSERT concurrentes | No — latente | Crítico a partir de 100 VUs reales |
| 3 | Sin timeout ni rate limiter | No — latente | Crítico ante DoS o pico accidental |

---

## 7. Registro de defectos

Ver: [`perf/defectos_rendimiento.md`](perf/defectos_rendimiento.md)

| ID | Descripción | Severidad | Estado |
|----|-------------|-----------|--------|
| DR-01 | Picos latencia máxima por pausas GC | Media | Abierto |
| DR-02 | H2 write lock latente en producción | Alta | Abierto |
| DR-03 | Sin timeout ni rate limiter | Media | Abierto |

---

## 8. Propuestas de mejora

| Prioridad | Defecto | Acción | Impacto esperado |
|-----------|---------|--------|-----------------|
| 1 | DR-01 | Purga periódica `cotizacion_log` con `@Scheduled` | Reduce heap pressure y frecuencia de GC |
| 2 | DR-02 | `@Async` en `guardarLog()` + migrar a PostgreSQL | Elimina write lock del path HTTP |
| 3 | DR-03 | `request-timeout=3000` + `@RateLimiter` Resilience4j | Protege ante thread starvation y DoS |
| 4 | — | Stack observabilidad: Actuator + Prometheus + Grafana | Correlaciona métricas k6 con JVM en tiempo real |

---

## 9. Reflexión técnica

Las pruebas de rendimiento confirmaron que el **cuello de botella en un microservicio bien diseñado no está en la lógica de dominio** sino en las capas transversales: persistencia síncrona del log y ausencia de mecanismos de protección. El cálculo de tarifa responde en < 5 ms en aislamiento; la latencia visible en k6 es principalmente overhead de H2 y JVM.

El hallazgo más relevante es el **efecto JIT**: p95 bajo carga sostenida (2.154 ms) mejor que baseline (6.997 ms), porque el compilador JIT optimiza hot paths con volumen. Implicación práctica: un microservicio Java requiere warm-up antes de alcanzar rendimiento óptimo.

Los resultados están condicionados por el hardware (Mac mini M4, arm64, 16 GB RAM, NVMe). En producción con red real y hardware convencional, los defectos DR-02 y DR-03 serían críticos. Esta diferencia demuestra el valor de las pruebas de rendimiento: revelan vulnerabilidades arquitecturales que los tests funcionales no pueden detectar.

---

## Ejecución desde consola

```bash
# Terminal 1 — API
mvn spring-boot:run

# Terminal 2 — escenarios
k6 run --out json=perf/results/baseline.json   perf/scripts/baseline_test.js
k6 run --out json=perf/results/load.json       perf/scripts/load_test.js
k6 run --out json=perf/results/stress.json     perf/scripts/stress_test.js
k6 run --out json=perf/results/spike.json      perf/scripts/spike_test.js
k6 run --env DURATION=30m --out json=perf/results/soak.json perf/scripts/soak_test.js
k6 run --out json=perf/results/regression.json perf/scripts/regression_test.js
```

---

*Testing y Validación de Software · Universidad de La Sabana · 2026*
