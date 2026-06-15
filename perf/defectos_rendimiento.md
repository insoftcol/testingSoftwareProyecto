# Registro de Defectos de Rendimiento

**Proyecto:** logistica-integracion — Cotizador Logístico  
**Curso:** Testing y Validación de Software — Universidad de La Sabana  
**Autores:** Fredy Orlando Pulido Quintero · Myriam Andrea Martinez Fontecha  
**Profesor:** César Augusto Vega Fernández · 2026

---

## DR-01 — Picos de latencia máxima por pausas del GC en ejecuciones sostenidas

| Campo | Valor |
|-------|-------|
| **ID** | DR-01 |
| **Escenario** | Todos los escenarios — más visible en Soak y Spike |
| **Severidad** | Media |
| **Estado** | Abierto |

**Descripción:**  
En todos los escenarios se observan valores de latencia máxima (max) significativamente superiores al p99, lo que indica la presencia de pausas puntuales del recolector de basura G1GC. La JVM detiene brevemente todos los threads de la aplicación durante las fases de compactación del heap. A medida que la tabla `cotizacion_log` acumula registros en H2 in-memory, el heap crece durante la ejecución y los ciclos de GC se vuelven más frecuentes y costosos.

**Evidencia — latencia máxima vs p99 por escenario:**

| Escenario | p99 (ms) | max (ms) | Delta max−p99 |
|-----------|----------|----------|---------------|
| Baseline | 20.114 | 25.893 | +5.779 ms |
| Load | 3.395 | 119.226 | +115.831 ms |
| Stress | 12.315 | 172.045 | +159.730 ms |
| Spike | 14.309 | 251.037 | +236.728 ms |
| Soak | 8.812 | 101.777 | +92.965 ms |
| Regression | 9.000 | 16.025 | +7.025 ms |

El spike test registró la latencia máxima absoluta de **251.037 ms**, coincidiendo con el momento de mayor concurrencia (200 VUs). El soak test con 184.008 registros acumulados en `cotizacion_log` mostró un máximo de **101.777 ms**, confirmando que el crecimiento del heap impacta la frecuencia de GC.

**Causa probable:**  
La tabla `cotizacion_log` no tiene política de purga. Tras 184.008 inserciones (soak test, 30 min) o 972.770 inserciones (stress test, 13 min), el heap de la JVM contiene una gran cantidad de objetos en memoria, forzando al G1GC a pausas progresivamente más largas para liberar espacio.

**Propuesta de mejora:**

1. **Corto plazo — política de retención del log:**
```java
@Scheduled(fixedRate = 300_000)  // cada 5 minutos
public void purgarLogAntiguo() {
    repository.deleteOlderThan(Instant.now().minus(1, ChronoUnit.HOURS));
}
```

2. **Mediano plazo — ajuste de JVM para reducir pausas:**
```properties
JAVA_OPTS=-Xms256m -Xmx512m -XX:+UseG1GC -XX:MaxGCPauseMillis=100 -XX:G1HeapRegionSize=8m
```

3. **Largo plazo — externalizar el audit log** a un sistema de escritura asíncrona (Kafka → consumidor → base de datos columnar), eliminando el impacto del log en el heap del servicio principal.

---

## DR-02 — Contención de escritura H2 latente bajo concurrencia real de producción

| Campo | Valor |
|-------|-------|
| **ID** | DR-02 |
| **Escenario** | Stress Test — escalones 150–250 VUs |
| **Severidad** | Alta |
| **Estado** | Abierto |

**Descripción:**  
El endpoint `POST /cotizacion` ejecuta un `INSERT` síncrono en `cotizacion_log` de H2 por cada request. H2 in-memory serializa escrituras concurrentes mediante un lock de tabla. En el Mac mini M4 (arm64, 16 GB RAM, NVMe, latencia red = 0), el lock se resuelve en microsegundos y no produce degradación visible — el stress test con 250 VUs sostuvo p95 de **7.324 ms** y 0 errores.

Sin embargo, este comportamiento es un **defecto arquitectural latente**: en producción con red real, hardware convencional y múltiples clientes distribuidos, la serialización de escrituras concurrentes en H2 produciría contención crítica a partir de ~100 usuarios simultáneos reales, haciendo imposible cumplir el SLO de p95 < 200 ms.

**Evidencia — throughput alcanzado en stress vs comportamiento esperado en producción:**

| Ambiente | VUs | p95 (ms) | Throughput | Errores |
|---------|-----|----------|-----------|---------|
| Mac mini M4 (laboratorio) | 250 | 7.324 | 1.247 req/s | 0.00% |
| Servidor producción estimado | 100 | ~150–300 ms | ~30–50 req/s | ~5% |

El delta entre ambiente local y producción estimado se debe exclusivamente a latencia de red y capacidad de I/O del servidor. El código no cambia; el cuello de botella se activa en el ambiente real.

**Causa probable:**  
`LogisticaRepositoryImpl.save(log)` se ejecuta síncronamente en el thread HTTP de Tomcat. El cliente espera el `INSERT` antes de recibir respuesta. Bajo concurrencia, los threads compiten por el write lock de H2 y se serializan en cola.

**Propuesta de mejora:**

1. **Corto plazo — escritura asíncrona del log:**
```java
// LogisticaUseCase.java
@Async("logExecutor")
public void guardarLog(CotizacionLog log) {
    repositoryPort.save(log);  // no bloquea el thread HTTP
}
```

2. **Mediano plazo — migrar a PostgreSQL con HikariCP:**
```properties
spring.datasource.hikari.maximum-pool-size=20
spring.datasource.hikari.connection-timeout=2000
```
PostgreSQL usa MVCC: múltiples escrituras concurrentes sin locks de tabla.

3. **Largo plazo — patrón event sourcing:** publicar evento `CotizacionRealizada` en Apache Kafka; consumidor independiente persiste el log sin afectar la latencia del endpoint.

---

## DR-03 — Ausencia de timeout y rate limiter en el endpoint /cotizacion

| Campo | Valor |
|-------|-------|
| **ID** | DR-03 |
| **Severidad** | Media |
| **Estado** | Abierto |
| **Escenario** | Stress Test y Spike Test |

**Descripción:**  
El endpoint `POST /cotizacion` no tiene configurado un timeout de respuesta ni un mecanismo de rate limiting. Bajo alta concurrencia, si un thread de Tomcat queda bloqueado (por ejemplo, esperando el write lock de H2 en producción), el cliente queda en espera indefinida sin recibir un error informativo. Adicionalmente, no existe protección ante clientes abusivos — ningún request en los 6 escenarios recibió un HTTP 429.

En el stress test con 250 VUs se generaron **972.770 requests** sin ningún rechazo ni limitación. En el spike test, el pico de 200 VUs generó **508.490 requests** con throughput de 1.753 req/s, completamente desprotegido ante un actor malicioso que podría reproducir este pico de forma intencionada.

**Evidencia:**
```
STRESS TEST  — 972.770 requests · 0 HTTP 429 · 0 errores · max 172.045 ms
SPIKE TEST   — 508.490 requests · 0 HTTP 429 · 0 errores · max 251.037 ms
Sin configuración de timeout en application.properties
Sin @RateLimiter en CotizacionController
```

**Causa probable:**  
Ausencia de `spring.mvc.async.request-timeout` en `application.properties`. Ausencia de dependencia Resilience4j y anotaciones `@TimeLimiter` / `@RateLimiter` en el Controller.

**Impacto:**  
En producción ante un ataque de denegación de servicio (DoS) o un pico de tráfico accidental, todos los 200 threads de Tomcat quedarían retenidos esperando I/O, llevando el servidor a thread starvation total. Sin timeout, el cliente espera indefinidamente en lugar de recibir un HTTP 503 o 408 rápido.

**Propuesta de mejora:**

1. **Corto plazo — timeout global:**
```properties
# application.properties
spring.mvc.async.request-timeout=3000
server.tomcat.connection-timeout=5000
server.tomcat.threads.max=400
```

2. **Mediano plazo — rate limiter con Resilience4j:**
```xml
<dependency>
    <groupId>io.github.resilience4j</groupId>
    <artifactId>resilience4j-spring-boot2</artifactId>
</dependency>
```
```java
@RateLimiter(name = "cotizacion", fallbackMethod = "rateFallback")
@TimeLimiter(name = "cotizacion")
public ResponseEntity<CotizacionResponse> cotizar(...) { ... }

public ResponseEntity<CotizacionResponse> rateFallback(Exception e) {
    return ResponseEntity.status(429)
        .body(new CotizacionResponse("LIMITE_EXCEDIDO", 0));
}
```

3. **Largo plazo — circuit breaker:** implementar `@CircuitBreaker` para desconectar el log de cotizaciones ante sobrecarga sostenida, manteniendo el servicio operativo aunque el audit log falle temporalmente.

---

## Resumen

| ID | Descripción | Escenario | Severidad | Evidencia real | Estado |
|----|-------------|-----------|-----------|---------------|--------|
| DR-01 | Picos de latencia máxima por pausas GC | Todos | Media | max=251ms (spike), 172ms (stress), 101ms (soak) | Abierto |
| DR-02 | H2 write lock latente en producción real | Stress 250 VUs | Alta | Arquitectural — no visible en Mac mini M4 | Abierto |
| DR-03 | Sin timeout ni rate limiter en /cotizacion | Stress / Spike | Media | 0 HTTP 429 en 1.481.260 requests totales | Abierto |
