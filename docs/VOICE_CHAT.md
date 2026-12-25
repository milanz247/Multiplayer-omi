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
