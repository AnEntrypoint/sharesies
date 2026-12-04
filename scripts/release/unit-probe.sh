#!/bin/bash
export XDG_RUNTIME_DIR="/run/user/$(id -u)"
sudo loginctl enable-linger "$USER"
for i in $(seq 30); do systemctl --user show-environment > /dev/null 2>&1 && break; sleep 1; done
systemctl --user --version | head -1
sysctl kernel.apparmor_restrict_unprivileged_userns kernel.unprivileged_userns_clone 2>&1
mkdir -p "$HOME/probe-kept" && touch "$HOME/probe-secret"
look='echo "home: $(ls -A $HOME | tr "\n" " " | cut -c1-80)"; grep -E "^(CapEff|CapBnd|NoNewPrivs|Seccomp):" /proc/self/status | tr -s "\t\n" "  "; echo; echo "root: $(awk "\$5==\"/\"{o=\$6} END{print o}" /proc/self/mountinfo)"'
try() {
  local name=$1; shift
  local args=()
  for p in "$@"; do args+=(-p "$p"); done
  out=$(timeout 30 systemd-run --user --wait --pipe --collect --quiet --unit="probe-$name" "${args[@]}" /bin/bash -c "$look" 2>&1)
  echo "== $name: exit $?"
  echo "$out" | tail -4
  sudo journalctl "USER_UNIT=probe-$name.service" --no-pager -o cat -n 6 | grep -iv "^Started\|Consumed\|Deactivated" | tail -3
}
hide=(ProtectHome=tmpfs "BindPaths=$HOME/probe-kept" ProtectSystem=strict)
all=(NoNewPrivileges=yes PrivateTmp=yes PrivateDevices=yes ProtectKernelTunables=yes ProtectKernelModules=yes ProtectKernelLogs=yes ProtectControlGroups=yes ProtectClock=yes ProtectHostname=yes RestrictNamespaces=yes RestrictRealtime=yes RestrictSUIDSGID=yes LockPersonality=yes "RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK" SystemCallArchitectures=native SystemCallFilter=@system-service SystemCallErrorNumber=EPERM CapabilityBoundingSet= AmbientCapabilities= UMask=0077 MemoryMax=512M TasksMax=256)
round() {
  try "$1plain"
  try "$1hide" "${hide[@]}"
  try "$1hide-users" PrivateUsers=yes "${hide[@]}"
  try "$1full" "${hide[@]}" "${all[@]}"
  try "$1full-users" PrivateUsers=yes "${hide[@]}" "${all[@]}"
  for p in NoNewPrivileges=yes PrivateTmp=yes PrivateDevices=yes ProtectKernelTunables=yes ProtectKernelModules=yes ProtectKernelLogs=yes ProtectControlGroups=yes ProtectClock=yes ProtectHostname=yes CapabilityBoundingSet= SystemCallFilter=@system-service; do
    try "$1one-${p%%=*}" "$p"
    try "$1one-users-${p%%=*}" PrivateUsers=yes "$p"
  done
}
round ""
if [ "$(sysctl -n kernel.apparmor_restrict_unprivileged_userns 2>/dev/null)" = 1 ]; then
  echo "######## with the user namespace restriction off"
  sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
  try off-hide-users PrivateUsers=yes "${hide[@]}"
  try off-full-users PrivateUsers=yes "${hide[@]}" "${all[@]}"
fi
