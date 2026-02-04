#!/usr/bin/env bash

set -euo pipefail

# Simple helper script with example curl commands to exercise the system.
# It does NOT start server/agent for you; run them in separate terminals first.
#
# Usage:
#   chmod +x test-scenarios.sh
#   ./test-scenarios.sh basic
#   ./test-scenarios.sh crash-agent
#   ./test-scenarios.sh restart-server

SERVER_URL=${SERVER_URL:-http://localhost:3000}

basic_flow() {
  echo "== BASIC FLOW: DELAY and HTTP_GET_JSON =="

  echo "Creating DELAY command..."
  delay_id=$(curl -s -X POST "$SERVER_URL/commands" \
    -H 'Content-Type: application/json' \
    -d '{"type":"DELAY","payload":{"ms":3000}}' | jq -r '.commandId')
  echo "DELAY commandId: $delay_id"

  echo "Creating HTTP_GET_JSON command..."
  http_id=$(curl -s -X POST "$SERVER_URL/commands" \
    -H 'Content-Type: application/json' \
    -d '{"type":"HTTP_GET_JSON","payload":{"url":"https://jsonplaceholder.typicode.com/todos/1"}}' | jq -r '.commandId')
  echo "HTTP_GET_JSON commandId: $http_id"

  echo "Polling both commands until COMPLETED..."
  while true; do
    d=$(curl -s "$SERVER_URL/commands/$delay_id")
    h=$(curl -s "$SERVER_URL/commands/$http_id")
    echo "DELAY: $d"
    echo "HTTP_GET_JSON: $h"
    if [[ "$d" == *"COMPLETED"* && "$h" == *"COMPLETED"* ]]; then
      break
    fi
    sleep 1
  done
}

crash_agent_mid_delay() {
  echo "== CRASH AGENT MID-DELAY =="
  echo "Ensure agent is started with --kill-after=5 in another terminal."

  delay_id=$(curl -s -X POST "$SERVER_URL/commands" \
    -H 'Content-Type: application/json' \
    -d '{"type":"DELAY","payload":{"ms":20000}}' | jq -r '.commandId')
  echo "Long DELAY commandId: $delay_id"

  echo "Polling status (expect PENDING -> RUNNING, then stuck RUNNING after agent exits)..."
  for i in {1..20}; do
    curl -s "$SERVER_URL/commands/$delay_id"
    echo
    sleep 1
  done

  echo "Wait ~60s for lease timeout, then re-run:"
  echo "  curl $SERVER_URL/commands/$delay_id"
  echo "Then restart agent (without kill-after) and watch it complete."
}

restart_server_while_running() {
  echo "== RESTART SERVER WHILE RUNNING COMMAND =="
  echo "1) With agent running normally, create a 20000ms DELAY:"
  echo "   curl -X POST $SERVER_URL/commands -H 'Content-Type: application/json' -d '{\"type\":\"DELAY\",\"payload\":{\"ms\":20000}}'"
  echo "2) Start a watch:"
  echo "   commandId=<ID>; while true; do curl -s $SERVER_URL/commands/\$commandId; echo; sleep 1; done"
  echo "3) While status is RUNNING, stop the server (Ctrl+C) and then start it again."
  echo "4) Observe that on restart, status returns to PENDING and then goes back to RUNNING/COMPLETED."
}

case "${1:-}" in
  basic)
    basic_flow
    ;;
  crash-agent)
    crash_agent_mid_delay
    ;;
  restart-server)
    restart_server_while_running
    ;;
  *)
    echo "Usage: $0 {basic|crash-agent|restart-server}"
    ;;
esac


