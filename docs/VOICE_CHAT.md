# All-player voice chat

During an online match, tap Voice and allow microphone access. All four players
can join and speak simultaneously. Use the microphone button to mute your own
audio, the speaker button to mute incoming voice, or the red leave button to
release your microphone. The player ring indicates detected speech. The voice
counter shows the number of connected participants including you, not the
number of occupied game seats. Practice bots do not join voice.

Voice is opt-in for each match. No audio is recorded or stored. The browser
sends encrypted WebRTC media directly between players or through a configured
TURN relay. The authenticated game WebSocket transports only temporary
signaling; voice messages do not change game versions or persist in MySQL.
Room membership and ephemeral voice sessions are checked by the server.
Disconnects stop outgoing audio until the connection is restored; leaving the
match or finishing it releases the microphone. A peer may learn another peer's
public IP through direct WebRTC; TURN can relay where direct connectivity fails.

## Deployment

HTTPS is required for microphone access on deployed Android/iOS browsers.
The existing Go binary embeds the voice UI; the existing CI/CD and reverse
proxy remain unchanged. STUN is enabled by default, which allows direct
connections on many networks. STUN alone cannot guarantee connections through
restrictive NAT, mobile carriers, or firewalls.

For reliable cross-network calls provision a TURN service, for example a
dedicated coturn instance or a compatible managed service that supports
time-limited shared-secret credentials. Configure its REST authentication
shared secret and public relay addresses, then set these on the VPS in the
existing protected deployment .env:

```dotenv
VOICE_STUN_URLS=stun:stun.l.google.com:19302
VOICE_TURN_URLS=turn:turn.example.com:3478?transport=udp,turn:turn.example.com:3478?transport=tcp
VOICE_TURN_SECRET=<shared server-side secret of at least 32 characters>
```

Use the actual relay domain and secret; never commit the secret. The backend
issues short-lived HMAC credentials only to authenticated room members.
Open only the relay's configured listener and relay ports; restrict relay
access to private/internal destinations, enforce quotas and monitor bandwidth.
When using Cloudflare, TURN DNS must point directly to the relay (DNS-only,
not an ordinary HTTP proxy). Apply the environment change via the existing
deployment procedure so the backend is recreated. A TURN service is separate
from the embedded web app. No TURN server is automatically provisioned.

## Acceptance checks

- Four real browser profiles join the same online match from separate devices.
- Allow microphone access and join voice from all four, wait for 4/4.
- Speak simultaneously; verify every other device hears the speaker.
- Mute/unmute, mute incoming voice, and leave/rejoin voice individually.
- Disconnect and reconnect Wi-Fi/mobile data; verify recovery while gameplay
  remains authoritative.
- Verify an unrelated room receives no voice signaling, and finishing a match
  releases microphones.
- Test Android Chrome, iPhone Safari and the installed iOS PWA, including
  different mobile networks and a TURN-relayed connection.

## Multiplayer release checks

Tap the voice count to adjust incoming volume, mute an individual or select
hold-to-talk. Releasing the mic button or losing connectivity stops a held
transmission. Some mobile browsers control output volume through the device.
President permits up to nine remote humans per device. A bot takeover removes
that seat from the active voice roster. Returning users can join again.

For a dedicated public IPv4 relay, install coturn and adapt
[scripts/turnserver.conf.example](../scripts/turnserver.conf.example). Use a
DNS-only hostname, its certificate chain and key, and a fresh shared secret
generated with openssl rand -hex 32. Keep the populated config outside Git,
readable only by the operator and service. Open UDP/TCP 3478, TCP 5349 and
UDP 49160–49260. Restrict relay egress to public destinations. Renew the
certificate and reload coturn before expiry. Configure VOICE_TURN_URLS with
the UDP and TCP URLs above plus turns:turn.example.com:5349?transport=tcp,
using the actual hostname. Set VOICE_TURN_SECRET and redeploy. The deployment
log shows configuration presence only.

On staging, force relay transport on both browsers, check the selected ICE
pair is relay and confirm inbound audio bytes increase in both directions.
Repeat with normal transport over Wi-Fi and cellular on Android, iOS Safari
and both installed PWAs. Test handover, interruption, headset removal, mute,
background recovery, leaving and rejoining. Record packet loss, jitter and
end-to-end recovery time. Retest with ten humans before certifying capacity.

Scrape the protected /metrics endpoint privately. Track p95 bot commit time
with histogram_quantile(0.95, sum by (le) (rate(omi_president_bot_commit_seconds_bucket[5m]))).
Compare rate(omi_heap_alloc_bytes_total[5m]) with omi_heap_live_bytes and
rate(omi_gc_cycles_total[5m]) under the same workload. omi_voice_turn_urls
counts configured endpoints. Verify actual audio independently.
