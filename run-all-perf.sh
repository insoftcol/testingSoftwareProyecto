#!/usr/bin/env bash
# ──────────────────────────────────────────────────────────────────────────────
# run-all-perf.sh — Ejecutor maestro de pruebas de rendimiento
#
# Uso:
#   chmod +x run-all-perf.sh
#   ./run-all-perf.sh                      # todos los escenarios
#   ./run-all-perf.sh --scenario baseline  # solo baseline
#   ./run-all-perf.sh --skip-soak          # todos excepto soak (30 min)
#   ./run-all-perf.sh --url http://localhost:30080  # Kubernetes NodePort
#
# Requiere: k6 instalado localmente (https://grafana.com/docs/k6/latest/get-started/installation/)
#           O: Docker + docker compose (usa el servicio k6 del compose)
# ──────────────────────────────────────────────────────────────────────────────

set -euo pipefail

# ─── Configuración ────────────────────────────────────────────────────────────
BASE_URL="${BASE_URL:-http://localhost:8080}"
SCRIPTS_DIR="$(dirname "$0")/perf/scripts"
RESULTS_DIR="$(dirname "$0")/perf/results"
SKIP_SOAK=false
SCENARIO="all"
USE_DOCKER=false

# ─── Parsing de argumentos ────────────────────────────────────────────────────
while [[ $# -gt 0 ]]; do
  case "$1" in
    --url)        BASE_URL="$2";    shift 2 ;;
    --scenario)   SCENARIO="$2";   shift 2 ;;
    --skip-soak)  SKIP_SOAK=true;  shift   ;;
    --docker)     USE_DOCKER=true; shift   ;;
    *) echo "Argumento desconocido: $1"; exit 1 ;;
  esac
done

# ─── Colores para terminal ────────────────────────────────────────────────────
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
BLUE='\033[0;34m'
NC='\033[0m'

log()   { echo -e "${BLUE}[$(date +%H:%M:%S)]${NC} $1"; }
ok()    { echo -e "${GREEN}✓${NC} $1"; }
warn()  { echo -e "${YELLOW}⚠${NC} $1"; }
error() { echo -e "${RED}✗${NC} $1"; }

# ─── Función para ejecutar un escenario ──────────────────────────────────────
run_scenario() {
  local name="$1"
  local script="$2"
  local extra_args="${3:-}"

  log "Ejecutando: ${name}"
  echo "  Script : ${script}"
  echo "  URL    : ${BASE_URL}"
  echo ""

  mkdir -p "$RESULTS_DIR"

  local exit_code=0
  if command -v k6 &>/dev/null; then
    k6 run \
      --env BASE_URL="${BASE_URL}" \
      --out "json=${RESULTS_DIR}/${name}.json" \
      --summary-export="${RESULTS_DIR}/${name}_summary.json" \
      ${extra_args} \
      "${SCRIPTS_DIR}/${script}" || exit_code=$?
  else
    warn "k6 no encontrado en PATH. Usando Docker..."
    docker run --rm \
      -v "${SCRIPTS_DIR}:/scripts:ro" \
      -v "${RESULTS_DIR}:/results" \
      --network host \
      -e BASE_URL="${BASE_URL}" \
      grafana/k6:latest run \
      --out "json=/results/${name}.json" \
      --summary-export="/results/${name}_summary.json" \
      ${extra_args} \
      "/scripts/${script}" || exit_code=$?
  fi

  if [ $exit_code -eq 0 ]; then
    ok "${name} completado — resultados en ${RESULTS_DIR}/${name}_summary.json"
  else
    error "${name} FALLÓ (exit code: ${exit_code}) — revisar resultados"
  fi

  echo ""
  return $exit_code
}

# ─── Verificar que la app está corriendo ─────────────────────────────────────
log "Verificando conectividad con ${BASE_URL}/cotizacion ..."
if ! curl -sf --max-time 5 \
    -X POST "${BASE_URL}/cotizacion" \
    -H 'Content-Type: application/json' \
    -d '{"ciudadOrigen":"BOGOTA","ciudadDestino":"MEDELLIN","pesoKg":1.0,"tipoEnvio":"NORMAL"}' \
    > /dev/null 2>&1; then
  error "La API no está disponible en ${BASE_URL}"
  echo "  Verificar que la app esté corriendo:"
  echo "    mvn spring-boot:run  (en logistica-integracion/)"
  echo "    docker compose -f docker/docker-compose.yml up -d app"
  echo "    kubectl port-forward svc/logistica-svc 8080:8080 -n logistica-perf"
  exit 1
fi
ok "API disponible en ${BASE_URL}"
echo ""

# ─── Ejecutar escenarios ──────────────────────────────────────────────────────
echo "══════════════════════════════════════════════════"
echo " Pruebas de Rendimiento — logistica-integracion"
echo " Escenario: ${SCENARIO} | URL: ${BASE_URL}"
echo "══════════════════════════════════════════════════"
echo ""

FAILED=0

run_scenario_if() {
  local name="$1"
  local script="$2"
  local extra="${3:-}"
  if [[ "$SCENARIO" == "all" || "$SCENARIO" == "$name" ]]; then
    run_scenario "$name" "$script" "$extra" || FAILED=$((FAILED+1))
    sleep 5   # pausa entre escenarios para que la app se estabilice
  fi
}

run_scenario_if "baseline"   "baseline_test.js"
run_scenario_if "load"       "load_test.js"
run_scenario_if "stress"     "stress_test.js"
run_scenario_if "spike"      "spike_test.js"

if [[ "$SKIP_SOAK" == "false" ]]; then
  run_scenario_if "soak"     "soak_test.js"
else
  warn "Soak test omitido (--skip-soak)"
fi

run_scenario_if "regression" "regression_test.js"

# ─── Resumen final ────────────────────────────────────────────────────────────
echo ""
echo "══════════════════════════════════════════════════"
if [ $FAILED -eq 0 ]; then
  ok "Todos los escenarios completados exitosamente"
else
  error "${FAILED} escenario(s) fallaron — revisar resultados en ${RESULTS_DIR}/"
fi
echo "Resultados guardados en: ${RESULTS_DIR}/"
ls -lh "${RESULTS_DIR}/"*.json 2>/dev/null || true
echo "══════════════════════════════════════════════════"

exit $FAILED
