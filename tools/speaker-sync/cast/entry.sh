#!/bin/sh
# entry.sh receiver <n>              runs one Cast receiver on eth0 that plays into speaker <n>
# entry.sh send <ip[:port]> <file>   self check: streams a video file to a receiver
# VERBOSITY=1 adds the receiver's debug log, including every frame's play-out time.
set -e
case "$1" in
  receiver)
    n=$2
    # The PipeWire socket is in the volume shared with the graph container.
    export XDG_RUNTIME_DIR=/graph SDL_AUDIODRIVER=pipewire
    # There is no display. SDL draws the video window into memory.
    export SDL_VIDEODRIVER=dummy SDL_RENDER_DRIVER=software
    # Each receiver needs its own name, or WirePlumber sends them all to one sink.
    export PIPEWIRE_NODE="speaker$n" SDL_AUDIO_DEVICE_APP_NAME="cast$n"
    export PIPEWIRE_PROPS="{ node.name = cast$n application.name = cast$n }"
    v=; [ "${VERBOSITY:-0}" = 0 ] || v=-v
    # -x turns mDNS off. Senders connect to the address on port 8010.
    exec cast_receiver -x $v -f "Test Speaker $n" \
      -p /certs/generated_root_cast_receiver.key -d /certs/generated_root_cast_receiver.crt eth0 ;;
  send)
    exec cast_sender -d /certs/generated_root_cast_receiver.crt "$2" "$3" ;;
  *) sed -n 2,4p "$0"; exit 2 ;;
esac
