"""Node-owned loopback SSH command broker; stdin EOF owns its lifetime."""
import json
import socketserver
import subprocess
import sys
import threading
import time

import vb_broker_ipc as ipc
from vb_broker_pool import BrokerConfigError, Pool

# Transfer methods exchange remote paths and data only. Never dispatch arbitrary
# attributes, filesystem helpers, or client-provided callables on the host.
METHODS = frozenset(('run_command', 'ensure_connected', 'test_connection',
                     'upload_text', 'download_file', 'stats'))
COUNTERS = ('endpoints', 'active', 'connections', 'attempts', 'failures',
            'backoffs', 'calls', 'expired')


class Handler(socketserver.BaseRequestHandler):
    def handle(self):
        sock, key = self.request, self.server.key
        pair = ipc.handshake(sock, key, server=True)
        config, method, args, kwargs = ipc.receive_frame(sock, key, pair, b'request', 30)
        if not (isinstance(config, dict) and isinstance(method, str) and method in METHODS
                and isinstance(args, (list, tuple)) and isinstance(kwargs, dict)):
            reply = False, 'invalid request'
        else:
            try:
                reply = True, self.server.pool.call(config, method, args, kwargs)
            except (TimeoutError, subprocess.TimeoutExpired):
                reply = False, 'timeout'
            except BrokerConfigError as exc:
                reply = False, exc.public_message
            except Exception as exc:
                # Backend messages may contain commands or credentials.
                reply = False, type(exc).__name__
        try:
            ipc.send_frame(sock, key, pair, b'reply', reply)
        except (ValueError, TypeError, RecursionError):
            ipc.send_frame(sock, key, pair, b'reply', (False, 'invalid or oversized result'))


class Server(socketserver.ThreadingTCPServer):
    daemon_threads = True
    request_queue_size = 32

    def __init__(self, key, pool):
        self.key, self.pool = key, pool
        self.slots = threading.BoundedSemaphore(16)
        self.next_sweep = time.monotonic() + 5
        self.previous = None
        super().__init__(('127.0.0.1', 0), Handler)

    def process_request(self, request, client_address):
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except Exception:
            self.slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()

    def handle_error(self, request, client_address):
        # Malformed, stale and unauthenticated frames: close without diagnostics.
        pass

    def service_actions(self):
        if time.monotonic() < self.next_sweep:
            return
        self.next_sweep = time.monotonic() + 5
        try:
            self.pool.sweep()
            raw = self.pool.stats()
            stats = {k: raw[k] for k in COUNTERS if type(raw.get(k)) is int}
            if stats != self.previous:
                print(json.dumps({'stats': stats}), flush=True)
                self.previous = stats
        except Exception:
            print('broker maintenance failed', file=sys.stderr, flush=True)


def main():
    key = ipc.key_from_token(json.loads(sys.stdin.buffer.readline(512))['token'])
    pool = Pool()
    try:
        with Server(key, pool) as server:
            thread = threading.Thread(target=server.serve_forever, args=(0.2,), daemon=True)
            thread.start()
            try:
                print(json.dumps({'port': server.server_address[1]}), flush=True)
                # Only the owning host can reset the pool, never an IPC client.
                for line in sys.stdin.buffer:
                    request = json.loads(line)
                    if 'reset' in request:
                        pool.reset()
                        server.previous = None  # publish even if the new counts match the old ones
                        print(json.dumps({'reset': request['reset'], 'stats': pool.stats()}), flush=True)
            finally:
                server.shutdown()
    finally:
        pool.close()


if __name__ == '__main__':
    try:
        main()
    except Exception:
        sys.exit('SSH broker unavailable')
