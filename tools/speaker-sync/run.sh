#!/usr/bin/env bash
# Starts three software AirPlay or Cast receivers on their own network. See README.md.
#   run.sh build | build-cast
#   run.sh up [ntp|stock|cast]
#   run.sh network <n> <delay ms> <jitter ms> <loss %>    makes one speaker's network worse, both ways
#   run.sh record <seconds> <file.wav>
#   run.sh exec <command>    runs a command that can reach the receivers
#   run.sh logs <n> | down
set -euo pipefail
cd "$(dirname "$0")"
net=speaker-sync subnet=10.89.77
case "${1:-}" in
  build) podman build -t speaker-sync receivers ;;
  build-cast) podman build -t speaker-sync-cast cast ;;
  up)
    podman network exists $net || podman network create --subnet $subnet.0/24 $net >/dev/null
    podman volume exists speaker-graph || podman volume create speaker-graph >/dev/null
    podman run -d --rm --name speaker-graph -v speaker-graph:/graph speaker-sync graph >/dev/null
    sleep 3
    for n in 1 2 3; do
      image=speaker-sync
      [ "${2:-ntp}" != cast ] || image=speaker-sync-cast
      podman run -d --name "speaker$n" --network $net --ip $subnet.1$n --cap-add NET_ADMIN,NET_RAW,NET_BIND_SERVICE \
        -e VERBOSITY="${VERBOSITY:-1}" \
        -v speaker-graph:/graph $image receiver "$n" "${2:-ntp}" >/dev/null
    done
    # The last receivers had the same addresses on other hardware.
    podman unshare --rootless-netns ip neigh flush all
    echo "receivers: $subnet.11 $subnet.12 $subnet.13" ;;
  network)
    peer=$(podman exec "speaker$2" cat /sys/class/net/eth0/iflink)
    podman unshare --rootless-netns sh -euc '
      veth=$(ip -o link | sed -n "s/^$1: \([^@:]*\).*/\1/p")
      tc qdisc replace dev "$veth" root netem delay "$2ms" "$3ms" distribution normal loss "$4%"' - "$peer" "$3" "$4" "$5"
    pid=$(podman inspect -f "{{.State.Pid}}" "speaker$2")
    podman unshare nsenter -t "$pid" -n tc qdisc replace dev eth0 root netem delay "$3ms" "$4ms" distribution normal loss "$5%" ;;
  record)
    podman exec -e XDG_RUNTIME_DIR=/graph speaker-graph sh -c '
      pw-record --target 0 -P "{ node.name = capture node.group = speakers }" --rate 44100 --channels 6 \
        --channel-map FL,FR,RL,RR,FC,LFE --format s16 /graph/out.wav & r=$!
      sleep 1
      set -- $(pw-link -i | grep "^capture:")
      for n in 1 2 3; do for c in FL FR; do pw-link "speaker$n:monitor_$c" "$1"; shift; done; done
      sleep '"$2"'; kill -INT $r; wait $r || true'
    podman cp speaker-graph:/graph/out.wav "$3" ;;
  exec) shift; podman unshare --rootless-netns "$@" ;;
  logs) podman logs "speaker$2" ;;
  down) podman rm -f -t 0 speaker1 speaker2 speaker3 speaker-graph >/dev/null 2>&1 || true ;;
  *) sed -n 2,9p "$0"; exit 2 ;;
esac
