#!/bin/zsh

# Keep the user's existing Chrome maps at their original browser origin.
set -u
unsetopt BG_NICE
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
app_dir="${0:A:h}/AllMind"
app_url="http://127.0.0.1:3001"

fail() {
  print -r -- "$1"
  print "Press Return to close."
  read -r
  exit 1
}

is_ready() {
  local page
  page=$(/usr/bin/curl --noproxy '*' --fail --silent --max-time 2 "$app_url") || return 1
  [[ "$page" == *'<title>AllMind'* ]]
}

open_allmind() {
  /usr/bin/open -a "Google Chrome" "$app_url"
}

if is_ready; then
  print "AllMind is already running. Opening Chrome…"
  open_allmind
  exit 0
fi

cd "$app_dir" || fail "The AllMind app folder could not be found beside this launcher."
node_bin=$(command -v node) || fail "AllMind needs Node.js 22.13 or newer."
"$node_bin" -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 22 || (major === 22 && minor >= 13) ? 0 : 1)' || fail "AllMind needs Node.js 22.13 or newer."
[[ -f .output/server/index.mjs ]] || fail "AllMind needs a production build. In the AllMind app folder, run: npm run build"

print "Starting AllMind…"
"$node_bin" scripts/start.mjs &
server_pid=$!
# This launcher owns only the process it starts; never stop an existing server.
trap 'kill "$server_pid" 2>/dev/null' EXIT
trap 'exit 0' INT TERM HUP

for attempt in {1..50}; do
  if is_ready; then
    print "AllMind is ready at $app_url"
    print "Keep this Terminal window open while using AllMind. Press Control-C to stop."
    open_allmind
    wait "$server_pid"
    exit $?
  fi
  kill -0 "$server_pid" 2>/dev/null || fail "AllMind could not start. Check the message above for the cause."
  sleep 0.2
done

fail "AllMind did not become ready. Check whether another app is using port 3000 or 3001."
