"""Single-use loopback RPC. Mutual authentication, not encryption; no retries.

Both peers contribute a fresh nonce. Authenticate the listener before sending
commands, then bind each frame to its direction and the nonce pair.
"""
import base64
import hmac
import json
import secrets
import socket
import struct
import time

MAX_FRAME = 64 * 1024 * 1024
HANDSHAKE = 5


def key_from_token(token):
    try:
        key = bytes.fromhex(token)
    except (TypeError, ValueError):
        key = b''
    if not 16 <= len(key) <= 64:
        raise ValueError('invalid broker credential')
    return key


def _pack(value):
    # Tag all sequences, avoiding collisions with user lists and dict keys.
    if isinstance(value, bytes):
        return ['b', base64.b64encode(value).decode('ascii')]
    if isinstance(value, (tuple, list)):
        return ['t' if isinstance(value, tuple) else 'l', [_pack(v) for v in value]]
    if isinstance(value, dict):
        if not all(isinstance(k, str) for k in value):
            raise ValueError('broker keys must be strings')
        return {k: _pack(v) for k, v in value.items()}
    return value


def _unpack(value):
    if isinstance(value, dict):
        return {k: _unpack(v) for k, v in value.items()}
    if isinstance(value, list):
        tag, data = value
        if tag == 'b':
            return base64.b64decode(data, validate=True)
        if tag in ('t', 'l') and isinstance(data, list):
            return (tuple if tag == 't' else list)(map(_unpack, data))
        raise ValueError('invalid broker type')
    return value


def _read(sock, size, deadline):
    data = bytearray()
    while len(data) < size:
        left = deadline - time.monotonic()
        if left <= 0:
            raise TimeoutError('broker read timeout')
        sock.settimeout(left)
        chunk = sock.recv(min(size - len(data), 65536))
        if not chunk:
            raise ConnectionError('broker disconnected')
        data.extend(chunk)
    return data


def _mac(key, label, nonces, body=b''):
    digest = hmac.new(key, b'vb1:' + label + nonces, 'sha256')
    digest.update(body)
    return digest.digest()


def _verify(actual, expected):
    if not hmac.compare_digest(actual, expected):
        raise ConnectionError('broker authentication failed')


def handshake(sock, key, *, server):
    deadline = time.monotonic() + HANDSHAKE
    nonce = secrets.token_bytes(32)
    sock.settimeout(HANDSHAKE)
    if server:
        pair = bytes(_read(sock, 32, deadline)) + nonce
        sock.sendall(nonce + _mac(key, b'server', pair))
        _verify(_read(sock, 32, deadline), _mac(key, b'client', pair))
    else:
        sock.sendall(nonce)
        pair = nonce + bytes(_read(sock, 32, deadline))
        _verify(_read(sock, 32, deadline), _mac(key, b'server', pair))
        sock.sendall(_mac(key, b'client', pair))
    return pair


def send_frame(sock, key, pair, label, value):
    body = json.dumps(_pack(value), separators=(',', ':'), allow_nan=False).encode()
    if len(body) > MAX_FRAME:
        raise ValueError('broker message too large')
    sock.settimeout(30)
    sock.sendall(struct.pack('!I', len(body)) + _mac(key, label, pair, body))
    sock.sendall(body)


def receive_frame(sock, key, pair, label, timeout):
    deadline = time.monotonic() + timeout
    size, = struct.unpack('!I', _read(sock, 4, deadline))
    if not 0 < size <= MAX_FRAME:
        raise ValueError('invalid broker frame length')
    mac = _read(sock, 32, deadline)
    body = _read(sock, size, deadline)
    _verify(mac, _mac(key, label, pair, body))
    return _unpack(json.loads(body))


def call(port, token, config, method, args, kwargs):
    key = key_from_token(token)
    timeout = float(kwargs.get('timeout') or 3600) + float(config.get('connect_timeout') or 30) + 30
    with socket.create_connection(('127.0.0.1', int(port)), timeout=HANDSHAKE) as sock:
        pair = handshake(sock, key, server=False)
        send_frame(sock, key, pair, b'request', (config, method, args, kwargs))
        ok, result = receive_frame(sock, key, pair, b'reply', timeout)
    if not ok:
        if result == 'timeout':
            raise TimeoutError('broker operation timed out')
        raise RuntimeError('broker operation failed: ' + result)
    return result
