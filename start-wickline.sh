#!/bin/sh
# Startet Wickline (Server) mit Einstellungen in einer Datei und oeffnet den Browser.
# Diese Datei in den Wickline-Ordner legen (dort, wo package.json liegt), ausfuehrbar machen
# (chmod +x start-wickline.sh) und starten (./start-wickline.sh). Strg+C beendet Wickline.

# ---  Modify settings here (or set at start, e.g. PORT=8080 ./start-wickline.sh) ---
DIR=$(cd "$(dirname "$0")" && pwd)
WICKLINE_SETTINGS_FILE=${WICKLINE_SETTINGS_FILE:-$DIR/wickline-settings.json}
PORT=${PORT:-5173}
# Browser: empty = standard browser.
# Otherwise command or path, e.g. brave-browser or firefox:
# BROWSER=brave-browser
BROWSER=${BROWSER:-}
# -----------------------------------------------------------------------------------------------
export WICKLINE_SETTINGS_FILE PORT

cd "$DIR" || exit 1
if [ ! -f package.json ]; then
  echo "package.json not found. Please place in wickline dir." >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js was not found. please install Node.js: https://nodejs.org" >&2
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "First start: installing dependencies ..."
  npm install || { echo "npm install failed." >&2; exit 1; }
fi

# start server in background. ctrl-C closes server
echo "Settings in: $WICKLINE_SETTINGS_FILE"
npm start &
SERVER_PID=$!

stop_server() {
  trap - INT TERM HUP EXIT
  if kill -0 "$SERVER_PID" 2>/dev/null; then
    command -v pkill >/dev/null 2>&1 && pkill -TERM -P "$SERVER_PID" 2>/dev/null
    kill -TERM "$SERVER_PID" 2>/dev/null
    wait "$SERVER_PID" 2>/dev/null
  fi
}
trap 'stop_server; exit 130' INT TERM HUP
trap stop_server EXIT

# wait for server (30 sec max)
answers() {
  if command -v curl >/dev/null 2>&1; then
    curl -s -o /dev/null "http://localhost:$PORT/api/health"
  elif command -v wget >/dev/null 2>&1; then
    wget -q -O /dev/null "http://localhost:$PORT/api/health" 2>/dev/null || [ $? -eq 8 ] # 8: der Server hat geantwortet (mit Fehlerstatus)
  else
    node -e "fetch('http://localhost:$PORT/api/health').then(()=>process.exit(0),()=>process.exit(1))"
  fi
}
tries=0
while [ "$tries" -lt 30 ]; do
  kill -0 "$SERVER_PID" 2>/dev/null || { echo "server was stopped." >&2; exit 1; }
  answers && break
  tries=$((tries + 1))
  sleep 1
done

# always start with localhost: only then settings file is used.
URL="http://localhost:$PORT"
if [ -n "$BROWSER" ]; then
  "$BROWSER" "$URL" >/dev/null 2>&1 &
elif command -v xdg-open >/dev/null 2>&1; then
  xdg-open "$URL" >/dev/null 2>&1 &
elif command -v gio >/dev/null 2>&1; then
  gio open "$URL" >/dev/null 2>&1 &
elif command -v open >/dev/null 2>&1; then
  open "$URL" >/dev/null 2>&1 &
else
  echo "No browser found. Please open $URL"
fi

echo "Wickline-reforged running at $URL  (ctrl+C stops)"
wait "$SERVER_PID"