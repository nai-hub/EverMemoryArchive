"""Opt-in, local-only guest artwork. See examples/isle/CREDITS.md before use.

The source files are pinned to the four GLBs whose layouts are handled here.
Only --download contacts GitHub. Neither the game nor a normal build uses it.
"""
import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import struct
import subprocess
import sys

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / 'scripts'
CACHE = ROOT / 'dist/isle-spring/sources'
GALLERY = 'https://github.com/dora2114/ai-girls-3d/releases/download/v1.0.0/'
WHALE = 'https://github.com/PekolandBBQ/Deepseek-Dafeiyu-Chibi-3D-Model/releases/download/v1.0.2/'
MODELS = {
    'dafeiyu-maid': (WHALE, '54f8e2b295f8a0998ae42ff8b1a1e13632ec24f715d1aba284461570eb1634ab'),
    'chatgpt-chibi': (GALLERY, 'ed05cab1901e356135d0bfb3fbc0152d941155b5ab38d4280c165fc5e162cf65'),
    'claude-chibi': (GALLERY, 'e3456531e6b82852b395e872caad47206223d4d1a2b584456e7c73b48eaab404'),
    'gemini-chibi': (GALLERY, '168e04aae701f36d1870f9e54a8b8649d4cad20879671fa2dae0bdf4ce3e9e8e'),
}


def confirm(path, expected):
    digest = sha256()
    with path.open('rb') as file:
        for chunk in iter(lambda: file.read(1024*1024), b''):
            digest.update(chunk)
    if digest.hexdigest() != expected:
        raise ValueError(f'Unexpected GLB digest for {path.name}, please check the upstream release')


def obtain(name, url, digest, download):
    src = CACHE / (name+'.glb')
    if not src.exists():
        if not download:
            raise FileNotFoundError(f'Place {src.name} in {CACHE} or pass --download')
        partial = src.with_suffix('.part')
        subprocess.run(['curl', '--fail', '--location', '--proto', '=https', '--retry', '2',
                        '--connect-timeout', '20', '--max-time', '600', '--output', partial, url+src.name], check=True)
        confirm(partial, digest)
        partial.replace(src)
    else:
        confirm(src, digest)
    return src


def simplify(src):
    # Use the UV-weighted simplifier shared with the whale converter. Version
    # 0.2.30a0 needs the C ABI declaration before calling this Python binding.
    from ctypes import c_void_p as ptr, c_size_t as size, c_float, c_uint
    from meshoptimizer import simplify_with_attributes
    from meshoptimizer._loader import lib
    lib.meshopt_simplifyWithAttributes.argtypes = [ptr,ptr,size,ptr,size,size,ptr,size,ptr,size,ptr,size,c_float,c_uint,ptr]
    lib.meshopt_simplifyWithAttributes.restype = size
    with src.open('rb') as file:
        length = struct.unpack_from('<I', file.read(20), 12)[0]
        manifest = json.loads(file.read(length))
        file.read(8)
        start = file.tell()

        def chunk(i):
            view = manifest['bufferViews'][i]
            file.seek(start + view.get('byteOffset', 0))
            return file.read(view['byteLength'])

        def attribute(i, n, dtype='f'):
            raw = chunk(manifest['accessors'][i]['bufferView'])
            return np.frombuffer(raw, dtype=dtype).reshape(-1, n)

        pos, uv, idx = attribute(0,3), attribute(2,2), attribute(3,1,'<u4').ravel()
        img = Image.open(BytesIO(chunk(0)))
    dest = np.empty_like(idx)
    count = simplify_with_attributes(dest, idx, pos, uv, np.array([.1,.1], dtype='f'),
                                     target_index_count=36000*3, target_error=.05)
    unique, tri = np.unique(dest[:count], return_inverse=True)
    np.savez(src.with_suffix('.npz'), pos=pos[unique], uv=uv[unique], idx=tri)
    img.resize((1536,1536), Image.Resampling.LANCZOS).save(src.with_suffix('.webp'), quality=92, method=5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--download', action='store_true', help='Fetch missing GLBs from the two GitHub releases')
    parser.add_argument('--blender', default='blender', help='Blender executable on PATH or absolute path')
    args = parser.parse_args()
    CACHE.mkdir(exist_ok=True, parents=True)
    for name, (url, digest) in MODELS.items():
        src = obtain(name, url, digest, args.download)
        if url == WHALE:
            subprocess.run([args.blender, '-b', '--factory-startup', '--disable-autoexec', '--python-exit-code', '1',
                            '-P', SCRIPTS/'isle-whale-dump.py'], cwd=CACHE, check=True)
            subprocess.run([sys.executable, SCRIPTS/'isle-whale.py'], cwd=CACHE, check=True)
        else:
            simplify(src)
    subprocess.run([sys.executable, SCRIPTS/'isle-wardrobe.py', '--guests', CACHE], check=True)


if __name__ == '__main__':
    main()
