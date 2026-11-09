#!/usr/bin/env python3
# TURN（coturn）の疎通確認: Allocate（TURN REST API の時限クレデンシャル）→ 指定した宛先ごとに CreatePermission を試す。
# 使い方: python3 -I scripts/turn-check.py <username> <password> [peer-ip ...]   （JITSI-EC2.md §6-3）
# 環境変数 TURN_HOST / TURN_PORT で接続先を変えられる（既定 18.181.207.71:443、TCP）。外部ライブラリ不要
import socket, os, struct, hmac, hashlib, sys, zlib
host, port, user, pw = os.environ.get("TURN_HOST","18.181.207.71"), int(os.environ.get("TURN_PORT","443")), sys.argv[1], sys.argv[2]
COOKIE = 0x2112A442
def attr(t, v): return struct.pack("!HH", t, len(v)) + v + b"\x00" * ((4 - len(v) % 4) % 4)
def parse(d):
    mtype, mlen = struct.unpack("!HH", d[:4]); p, out = 20, {}
    while p + 4 <= 20 + mlen:
        at, al = struct.unpack("!HH", d[p:p+4]); out.setdefault(at, []).append(d[p+4:p+4+al]); p += 4 + ((al + 3) & ~3)
    return mtype, out
def xaddr(v):
    fam, xp = struct.unpack("!BH", v[1:4]); ip = ".".join(str(b ^ c) for b, c in zip(v[4:8], b"\x21\x12\xa4\x42")); return ip, xp ^ 0x2112
def build(mtype, attrs, key=None):
    tid = os.urandom(12); body = b"".join(attrs)
    if key:
        hdr = struct.pack("!HHI", mtype, len(body) + 24, COOKIE) + tid
        mi = hmac.new(key, hdr + body, hashlib.sha1).digest(); body += attr(0x0008, mi)
    hdr = struct.pack("!HHI", mtype, len(body), COOKIE) + tid
    return hdr + body
def rx(s):
    h = s.recv(20); mlen = struct.unpack("!H", h[2:4])[0]; b = b""
    while len(b) < mlen: b += s.recv(mlen - len(b))
    return h + b
s = socket.create_connection((host, port), timeout=8)
s.sendall(build(0x0003, [attr(0x0019, struct.pack("!I", 17 << 24))]))  # Allocate, REQUESTED-TRANSPORT=UDP
t, a = parse(rx(s)); print("1st allocate -> type=0x%04x" % t, "error=" + str(a.get(0x0009, [b""])[0][2:4].hex()) if 0x0009 in a else "")
realm = a[0x0014][0]; nonce = a[0x0015][0]
key = hashlib.md5((user + ":" + realm.decode() + ":" + pw).encode()).digest()
s.sendall(build(0x0003, [attr(0x0019, struct.pack("!I", 17 << 24)), attr(0x0006, user.encode()), attr(0x0014, realm), attr(0x0015, nonce)], key))
t, a = parse(rx(s))
if t == 0x0103:
    print("2nd allocate -> SUCCESS relayed=", xaddr(a[0x0016][0]), "mapped=", xaddr(a[0x0020][0]), "lifetime=", struct.unpack("!I", a[0x000D][0])[0])
else:
    e = a.get(0x0009, [b"\0\0\0\0"])[0]; print("2nd allocate -> type=0x%04x error=%d%02d %s" % (t, e[2], e[3], e[4:].decode(errors="replace")))

# CreatePermission を複数の宛先で試す（403 Forbidden IP は coturn の denied-peer-ip か external-ip 置換による拒否）
def xpeer(ip, port=10000):
    b = bytes(int(x) for x in ip.split(".")); x = bytes(a ^ c for a, c in zip(b, b"\x21\x12\xa4\x42"))
    return attr(0x0012, struct.pack("!BBH", 0, 1, port ^ 0x2112) + x)
for ip in sys.argv[3:]:
    s.sendall(build(0x0008, [xpeer(ip), attr(0x0006, user.encode()), attr(0x0014, realm), attr(0x0015, nonce)], key))
    t, a = parse(rx(s))
    if t == 0x0108: print("CreatePermission", ip, "-> OK")
    else:
        e = a.get(0x0009, [b"\0\0\0\0"])[0]; print("CreatePermission", ip, "-> error %d%02d %s" % (e[2], e[3], e[4:].decode(errors="replace")))
