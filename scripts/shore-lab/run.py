"""Linux-only, fresh private evidence root; never attach to a running service."""
import ctypes as c
import errno
import os
from pathlib import Path
import socket
import sys
import tempfile

if len(sys.argv) != 2:
    sys.exit('usage: python3 -I scripts/shore-lab/run.py /path/to/Godot_v4.8-stable_linux.x86_64')
godot = Path(sys.argv[1]).resolve(strict=True)
lab = Path(__file__).resolve().parent
os.umask(0o077)
root = Path(tempfile.mkdtemp(prefix='ema-shore-'))
print('Shore Lab:', root, flush=True)
for folder in ('home', 'tmp', 'run'):
    (root / folder).mkdir()
os.chdir(root)
os.environ.clear()
os.environ.update(PATH='/usr/bin:/bin', HOME=str(root/'home'), TMPDIR=str(root/'tmp'),
                  XDG_RUNTIME_DIR=str(root/'run'), LANG='C.UTF-8', TZ='Asia/Shanghai')
# Same fail-closed network boundary as scripts/s5-browser-ui.mjs. Inherited by Godot.
lib = c.CDLL('libseccomp.so.2')
lib.seccomp_init.restype = c.c_void_p
ctx = c.c_void_p(lib.seccomp_init(0x7fff0000)) # SCMP_ACT_ALLOW
class Compare(c.Structure):
    _fields_ = [('arg',c.c_uint), ('op',c.c_uint), ('value',c.c_uint64), ('hi',c.c_uint64)]
not_unix = Compare(0, 1, socket.AF_UNIX, 0) # SCMP_CMP_NE
for call in (b'socket', b'socketpair'):
    nr = lib.seccomp_syscall_resolve_name(call)
    if not ctx or nr < 0 or lib.seccomp_rule_add_array(ctx, 0x50000 | errno.EPERM, nr, 1, c.byref(not_unix)):
        sys.exit('BLOCKED: socket filter unavailable')
if lib.seccomp_load(ctx): sys.exit('BLOCKED: seccomp unavailable')
for family in (socket.AF_INET, socket.AF_INET6):
    try: socket.socket(family)
    except PermissionError: continue
    sys.exit('BLOCKED: network not isolated')
os.execv('/usr/bin/node', ['node', str(lab/'run.mjs'), str(godot)])
