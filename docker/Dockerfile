# ─────────────────────────────────────────────
# Stage 1: Build — compila el JAR de la app
# Compatible arm64 (Mac mini M4) y amd64 (VPS)
# ─────────────────────────────────────────────
FROM maven:3.8.7-eclipse-temurin-17-alpine AS builder
LABEL maintainer="insoftcol"

WORKDIR /build

# Descargar dependencias primero (cache friendly)
COPY pom.xml .
RUN mvn dependency:go-offline -B 2>/dev/null; true

# Copiar fuentes y compilar
COPY src ./src
RUN mvn clean package -DskipTests -B

# ─────────────────────────────────────────────
# Stage 2: Runtime — imagen mínima
# eclipse-temurin:17-jre-alpine: ~87 MB,
# soporte oficial arm64 y amd64
# ─────────────────────────────────────────────
FROM eclipse-temurin:17-jre-alpine AS runtime
LABEL project="logistica-integracion-perf"
LABEL course="TYVS-2026"

WORKDIR /app

# Variables de JVM ajustadas para carga moderada
ENV JAVA_OPTS="-Xms256m -Xmx512m \
  -XX:+UseG1GC \
  -XX:MaxGCPauseMillis=200 \
  -Djava.security.egd=file:/dev/./urandom \
  -Dspring.profiles.active=perf"

COPY --from=builder /build/target/logistica-integracion-*.jar app.jar

EXPOSE 8080

# Health check para Kubernetes readiness probe
HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --retries=3 \
  CMD wget -qO- http://localhost:8080/actuator/health || exit 1

ENTRYPOINT ["sh", "-c", "java $JAVA_OPTS -jar app.jar"]
