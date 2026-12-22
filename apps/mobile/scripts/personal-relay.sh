# Only copy the public address and expiry, never the pairing credentials.
relay="$HOME/Library/Application Support/Core-iPhone/GoogleRelay/relay.json"
export EXPO_PUBLIC_CORE_RELAY_ORIGIN="" EXPO_PUBLIC_CORE_RELAY_UNTIL=""
if [[ -r "$relay" ]]; then
  EXPO_PUBLIC_CORE_RELAY_ORIGIN="$(node -e 'const {origin}=require(process.argv[1]);if(new URL(origin).origin===origin && origin.startsWith("https://"))process.stdout.write(origin)' "$relay")"
  EXPO_PUBLIC_CORE_RELAY_UNTIL="$(node -e 'const {until}=require(process.argv[1]);if(Number.isSafeInteger(until))process.stdout.write(String(until))' "$relay")"
fi
