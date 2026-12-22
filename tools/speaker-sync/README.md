# Speaker sync rig

Plays one stream to three software AirPlay or Cast receivers with this repository's own
sender, records what each one plays on a single clock, and reports how far apart
they are.

You need Podman, `tc`, Java 17, Python and [uv](https://docs.astral.sh/uv/).
Nothing leaves the machine and nothing is audible.

```sh
tools/speaker-sync/run.sh build                    # once
tools/speaker-sync/run.sh up                       # receivers on 10.89.77.11, .12 and .13
(cd android && ./gradlew :protocol:speakerRig)     # the sender

rig=android/protocol/build/speaker-rig
tools/speaker-sync/run.sh exec java -cp "$rig/classes:$rig/lib/*" \
  dev.atvremote.protocol.audio.SyncRigKt airplay 70 0 10.89.77.11 10.89.77.12 10.89.77.13 &
sleep 4
tools/speaker-sync/run.sh record 60 /tmp/speakers.wav; wait
tools/speaker-sync/measure.py /tmp/speakers.wav
tools/speaker-sync/run.sh down
```

For Cast, use `build-cast`, `up cast` and `SyncRigKt cast`. That image compiles Open
Screen's receiver, which takes a while and about 10 GB.

The sender takes the system, the seconds to play, how wrong its clock is in parts per million,
then the receivers. `+20@host` joins 20 seconds in, `-20@host` leaves then, and
`host:classic` uses AirPlay 1. `run.sh network 2 20 5 1` gives speaker 2 a delay of
20 ms, 5 ms of jitter and 1% loss in each direction.

## What it measured

AirPlay, with shairport-sync:

| Test | Furthest any speaker was from speaker 1 |
|---|---|
| Eight clean starts | 0.02 to 0.07 ms |
| Joining mid-song | 0.3 to 0.6 ms |
| One speaker off the network for 30 s, then back | 0.02 ms after it rejoined by itself; the others did not move |
| Jitter and loss, 90 s | 4.9 ms in the first 5 s, then medians of 0.09 and 2.02 ms |
| Sender's clock wrong by 20 ppm, 4 min | 1.9 ms |
| Sender's clock wrong by 100 ppm | 17.6 ms |
| Jitter, loss and 20 ppm, 25 min | 95% within 7.6 ms, 15.5 ms at worst |

The 25-minute run shared the machine with builds. Its worst moment lasted about
6 seconds.

Cast, with Open Screen's receiver:

| Test | Furthest any speaker was from speaker 1 |
|---|---|
| Four clean starts | 1.3 ms |
| Joining mid-song | 0.9 ms once settled |
| One speaker off the network for 30 s, then back | 0.7 ms after it rejoined by itself; the others did not move |
| 16 starts with 20 ms of delay, 5 ms of jitter and 1% loss on one speaker | 11 ms at worst, half within 4.2 ms |
| The same without measuring the delay first | 18 to 24 ms |
| Delay, jitter, loss and 20 ppm, 5 min | 2.0 ms |

Cast devices assume that timing reports arrive instantly, so a speaker on slow Wi-Fi
plays late. The sender measures the round trip before any sound and corrects for it.

## What it does not show

- Shairport-sync only accepts AirPlay 2 timed by PTP, whose ports an Android app
  can't open. The rig patches it to accept NTP (`receivers/shairport-ntp.patch`).
  Passing here is not proof that a real speaker accepts the same session. One HomePod
  mini on OS 27.3 did.
- Open Screen's test player only corrects itself after drifting 100 ms, so the Cast
  results say little about how real speakers follow a clock.
- It measures when samples leave each receiver, not speaker hardware or the room.
- All containers share one computer's clock. The ppm argument stands in for the
  difference between real clocks.
