# HomePod Say

A [Homey](https://homey.app) app that speaks text on HomePods from a Flow. The voice runs on the Homey itself: no cloud, account or second server.

Needs a Homey Pro (2026). Not affiliated with Apple or Athom.

## Flow cards

- Say *message* on *HomePod*, at the volume the HomePod is set to
- Say *message* on *HomePod* at *volume*
- Say an important message: *message* on *HomePod* at *volume*, even in quiet hours. It also plays if the HomePod is in use. Don't rely on it as your only alarm.
- Set the chime to *chime*, or to no chime, for every message from then on
- And card: Quiet hours are (not) on

A message can be up to 200 characters, about 12 seconds of speech, counted after any tags are filled in. A longer one is not spoken and the card gives an error.

Pick one HomePod or "All HomePods" in the first box. The other three boxes are optional, for playing in more rooms at once. Several rooms play in step. A stereo pair plays on its lead speaker only.

If music is playing, the HomePod stops it for the message, and the app starts it again afterwards. Music that was paused, stopped or only queued is never started.

The last box, "If this HomePod is in use", is optional and has three choices:

- **Play anyway**: also what happens when the box is empty.
- **Skip it**: leaves out a HomePod that is playing anything, or whose Apple TV is being AirPlayed to.
- **Skip it only if AirPlaying to its Apple TV**: for HomePods that are the speakers of an Apple TV. A film on the Apple TV itself pauses and carries on, but AirPlay from a phone can't be started again by the app, so this leaves it alone. It also does so while the video is paused, and after it ends until the Apple TV goes off or plays something else.

The other HomePods still play. If all are in use, the Flow carries on without the message.

## Settings

- **Chime**: a soft chime, a doorbell, an alert, a cockerel or a dog's bark before each message. Off to begin with. Messages straight after one another on the same HomePods get one chime.
- **Quiet hours**: between the times you set, no message is louder than the volume you set. Quieter messages stay as they are. This covers every card except "Say an important message". Off to begin with.
- **Test**: plays a short message on the HomePod you choose, and shows the error if it can't.

## If a HomePod does not speak

Start with the Test button in the app's settings.


- **"did not let Homey connect"**: in Apple's Home app, open Home Settings, then Speakers & TV. Set Allow Speaker & TV Access to "Anyone on the Same Network" and turn off Require Password.
- **Not in the list**: the Homey and the HomePod must be on the same network.
- **"cannot run the voice"**: the voice needs the 4 GB of memory in a Homey Pro (2026). Other Homeys can install the app, but it can't speak on them.
- **"too low on memory"**: a short message needs about 200 MB free and a long sentence up to about 400 MB. The voice works one sentence at a time, so the longest sentence decides, not the whole message. The app can only count unused memory, so the figure can be lower than what Homey's own Memory screen suggests. Restarting Homey, or pausing an app you don't need, can help.

Tested so far with HomePod mini, alone and in stereo pairs. Reports about other models, radio and speaker groups are welcome.

## How it works

1. `lib/speech.js` starts a small program, `native/say.cc`, which turns the text into a WAV and exits, so its memory (100 to 300 MB for a few seconds) goes straight back to the Homey. eSpeak NG works out the pronunciation and ONNX Runtime runs the voice, Cori, a Piper voice made from public domain LibriVox recordings.
2. Finished messages are kept (up to 40 MB), so a repeated one starts sooner.
3. `lib/player.js` streams it to the HomePods with [apple-protocols](https://github.com/basmilius/apple-protocols).

## The compiled part

Homey apps are normally plain JavaScript. A natural voice needs more memory than an app may use, and is too slow without compiled code, so this app ships a separate arm64 Linux program. It does not load into Node.js, brings its own libraries, only writes one sound file and never uses the network.

`native/build.sh` builds all of it into `speech/` on an Apple silicon Mac. Every download is pinned to a version and checked against a SHA-256 checksum. The source of the program is `native/say.cc`. The other files come unmodified from Debian 12 and the ONNX Runtime release, except `libpcaudio.so.0`, an empty stand-in for an audio output library that is never used.

## Building

```bash
npm install            # also patches apple-protocols, see scripts/patch-library.js
npm run build:speech   # downloads about 95 MB the first time
npm test
homey app run --remote
```

## Licence

GNU General Public License, version 3 or later. See [LICENSE](LICENSE) and [THIRD-PARTY.md](THIRD-PARTY.md).
