# How a HomePod shows that it is in use

HomePods and Apple TVs describe themselves at `http://<address>:7000/info`, a binary plist. Asking opens no session and interrupts nothing. Its `statusFlags` change with use. Apple does not document this: these are measurements from one home in December 2026 (HomePod mini on OS 27.3, Apple TV 4K first generation on tvOS 26), and an update may change them.

| Situation | HomePod pair of an Apple TV | The Apple TV |
|---|---|---|
| Apple TV off | 0xbac04 | 0x18644 |
| Film in the Apple TV's own app | 0x1bac04 | 0x118644 |
| iPhone AirPlaying video to the Apple TV | 0x5bac04 | 0x538644 |
| The same, paused | 0x4bac04 | 0x438644 |
| AirPlay ended, Apple TV on its home screen for 2 minutes | 0x4bac04 | 0x438644 |

- `0x100000`: sound is playing now.
- `0x400000`: a phone is AirPlaying to the Apple TV. Seen with Fitness and YouTube. It stays on while paused, and after the end until the Apple TV plays something else or goes off.
- `0x20000`: something holds a connection to the speaker. It is always on for HomePods that belong to an Apple TV, so it does not mean busy.

An idle single HomePod gives 0x98404.

Not measured: screen mirroring, music sent straight to a HomePod, a HomePod playing its own music, other HomePod models.

Separate measurements on one HomePod mini agree about `0x100000` and `0x20000`: https://github.com/phranck/AirplayKit/issues/10

## Who may play to it

With Apple Home's Allow Speaker & TV Access set to "Only People Sharing This Home", two HomePod minis announced `acl=1` and `act=1` in their `_airplay._tcp` record, and one refused this app when it was tried. Before that, on a setting that let the app in, they announced `acl=0`.
