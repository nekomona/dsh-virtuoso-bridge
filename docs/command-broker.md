# Sharing SSH command connections

New connections use **paramiko** as their **SSH backend** by default. Select
**openssh** on a connection to opt out, then restart its runtime. The plugin
does not convert existing OpenSSH profiles: their agent, proxy, certificate and
multiplexing behavior is unchanged. The daemon forward is still independent. A
resource watch needs no running Virtuoso instance.

One local broker per saved connection accepts authenticated loopback requests
from the API sidecar, script processes, and remote probes. Each destination has
its own Paramiko session with the configured channel limit. Different saved
connections never share the broker, even if the hosts match. Workdir instances
of one connection can share it. Users of the same script worker still have the
same local permissions as before. Confined scripts do not get a broker token.

The plugin passes a random capability over private child pipes/environment,
not in command lines or job files. RPC frames have mutual authentication and
integrity protection, not encryption; the listener is loopback-only. Host-key
verification still comes from the pinned SSH backend. Killing a caller cannot
guarantee a remote command stopped; reconcile its outcome before retrying.

## Checking reuse

The connection card and `commandBroker` status distinguish the command broker
from the tunnel. `ready` means the local process is listening, not that SSH has
authenticated. Counters update about every five seconds and reset when that
process is replaced. Compare `calls` (including probes) with `connections`
(successful target session establishments), `attempts`, `failures` and `backoffs`.
These are not server authentication log counts: jump hops, individual key
offers and the standalone tunnel can produce additional events.

* Run a resource watch for several periods alongside ordinary commands to the
  same host. Expect calls to increase with a stable connection count. Compare
  to server logs before attributing remaining events to a particular caller.
* Keepalives run every 30 seconds. After ten minutes without use, a session is
  retired even if its local broker remains alive. SSH failures trigger jittered
  exponential backoff up to five minutes. No uncertain command is replayed.
* Explicit connection tests, independent SSH subprocesses, tar streams and
  transfers above 47 MiB can authenticate separately. A broker message has a
  64 MiB encoded limit. For large results use file transfers instead of stdout.
* If the broker itself exits, restart affected runtimes. A subsequent resource
  probe can launch a fresh broker. To disable sharing, set connection `extraEnv`
  entry `VB_DISABLE_COMMAND_BROKER` to `1` and restart. A changed SSH route or
  identity invalidates the broker. For changes in place to external key/config
  files, restart the plugin to force a fresh read.

## Server-side check for root

On the SSH target, use the server UTC timestamps and the four fields from
`printenv SSH_CONNECTION` recorded by the test. Set `account`, `source`, and
`port` to the login name, first field (client IP), and **second** field (client
source port), not the SSH listening port. Include a minute on either side.

```sh
account='LOGIN'; source='CLIENT_IP'; port='CLIENT_PORT'
since='YYYY-MM-DD HH:MM:SS UTC'; until='YYYY-MM-DD HH:MM:SS UTC'
journalctl --utc --since "$since" --until "$until" --no-pager \
  -t sshd -t sshd-session -t sshd-auth |
  grep -F " for $account from $source port $port " | grep -E 'Accepted |Failed '
```

Expect **one** `Accepted` event for that source port, not one per command.
Repeat with `grep -F " for $account from $source port "` instead to check for
extra connections on other ports. Compare their timestamps with the test;
other runtimes and the independent forward can use the same account. PAM
session opens, channel opens and disconnects are not new authentications.
If the journal is empty, check the same interval in `/var/log/secure` or
`/var/log/auth.log` using server local time. No matching records means the
result is inconclusive, not that there were zero logins.

## Offline verification

Run `node --test tests/*.test.mjs` and, in a Python environment with the pinned
Lite dependencies and Paramiko, `python -B -m unittest discover -s tests -p "test_broker*.py"`.
The integration test needs `ssh -G` for local config parsing and uses a temporary
loopback SSH server, temporary keys and no Cadence installation.
