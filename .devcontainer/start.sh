# Run in a terminal the visitor can see, each time they come in. Started in the background after the
# container was up, it wasn't running by the time they looked, and the tab was blank (#273).
if curl -s -o /dev/null http://127.0.0.1:3000; then
  echo 'sallimmang is already running.'
  exit 0
fi

cat <<'WORDS'

  sallimmang is starting, and opens in a new tab.
  Leave Name empty. The password is demo-sallimmang

  No tab? Click Ports, then the globe next to sallimmang.
  Keep this terminal open: closing it stops sallimmang.

WORDS
exec npm start
