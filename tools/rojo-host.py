#!/usr/bin/env python3
# 籠城：Mac の見張り役（Chrome の拡張機能から、籠城の終わる時刻を受け取って ~/.rojo/lock-until に書く）
# ・書けるのは「今より長く」だけ。記録された籠城が終わるまでは、短くできない
#   → 新しい本体が何を言ってきても、籠城中の記録は消せない
import json, os, struct, sys, time

d = os.path.expanduser('~/.rojo')
os.makedirs(d, exist_ok=True)
path = os.path.join(d, 'lock-until')

def read_cur():
    try:
        return int(open(path).read().strip() or 0)
    except Exception:
        return 0

while True:
    raw = sys.stdin.buffer.read(4)
    if len(raw) < 4:
        break
    n = struct.unpack('<I', raw)[0]
    try:
        msg = json.loads(sys.stdin.buffer.read(n))
    except Exception:
        msg = {}
    until = int(msg.get('lockUntil') or 0)
    cur = read_cur()
    now = int(time.time() * 1000)
    if until > cur or cur < now:              # 延ばすか、前の籠城が終わっているときだけ書く
        if until > cur:
            open(path, 'w').write(str(until))
    out = json.dumps({'ok': True, 'until': read_cur()}).encode()
    sys.stdout.buffer.write(struct.pack('<I', len(out)) + out)
    sys.stdout.buffer.flush()
