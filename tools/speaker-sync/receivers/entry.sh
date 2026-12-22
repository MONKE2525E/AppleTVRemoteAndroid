#!/bin/sh
# entry.sh graph                       runs PipeWire with the three silent speakers
# entry.sh receiver <n> <stock|ntp>    runs one shairport-sync that plays into speaker <n>
set -e
export XDG_RUNTIME_DIR=/graph
mkdir -p /run/dbus
rm -f /run/dbus/dbus.pid /run/avahi-daemon/pid
dbus-uuidgen --ensure
dbus-daemon --system --fork
case "$1" in
  graph)
    export DBUS_SESSION_BUS_ADDRESS="$(dbus-daemon --session --fork --print-address)"
    rm -f /graph/pipewire-0*
    pipewire & sleep 1
    exec wireplumber ;;
  receiver)
    avahi-daemon --daemonize --no-chroot
    nqptp &
    cat > /etc/shairport-sync.conf <<CONF
general = { name = "Test Speaker $2"; output_backend = "pipewire"; ignore_volume_control = "yes"; };
pipewire = { sink_target = "speaker$2"; node_name = "receiver$2"; application_name = "receiver$2"; };
diagnostics = { log_verbosity = ${VERBOSITY:-1}; statistics = "yes"; };
CONF
    exec "/usr/local/bin/shairport-$3" -c /etc/shairport-sync.conf ;;
esac
