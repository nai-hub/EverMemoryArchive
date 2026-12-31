"""Pack the Q-version DeepSeek mesh for the offline Three.js figure viewer.

Requires NumPy, Pillow and meshoptimizer 0.2.30a0. Start in the directory
holding dafeiyu-maid.glb and the output of isle-whale-dump.py.
The local output adapts the design by 上善无形 and ZipZipPipe, modeled by
大肥鱼, https://github.com/PekolandBBQ/Deepseek-Dafeiyu-Chibi-3D-Model
(v1.0.2). Pose extraction, simplification, atlas packing and baked shading
remain subject to https://creativecommons.org/licenses/by-nc-sa/4.0/.
The DeepSeek mark on the apron remains subject to its own usage guidelines.
"""
import io
import json
import struct
from pathlib import Path
import numpy as np
from PIL import Image
from meshoptimizer import simplify_with_attributes
from meshoptimizer._loader import lib
from ctypes import c_void_p as ptr, c_size_t as size, c_float, c_uint

# meshoptimizer 0.2.30a0 lacks the ABI declaration on this one binding.
lib.meshopt_simplifyWithAttributes.argtypes = [ptr,ptr,size,ptr,size,size,ptr,size,ptr,size,ptr,size,c_float,c_uint,ptr]
lib.meshopt_simplifyWithAttributes.restype = size

# Actual PNG dimensions for the face, bonnet and locks, downsampled skirt.
# Image_1 through Image_4 are expressions outside the selected standing pose.
SIZE = (1664, 1664)
SLOTS = {0: (32, 32, 1536, 768), 5: (1104, 848, 512, 384),
         6: (1104, 1264, 224, 384), 7: (1360, 1264, 224, 384),
         8: (1600, 48, 61, 61), 9: (1600, 144, 61, 61),
         10: (1600, 248, 48, 400), 11: (32, 848, 1024, 768)}


def build_atlas():
    atlas = Image.new('RGB', SIZE, 'white')
    with open('dafeiyu-maid.glb', 'rb') as glb:
        length = struct.unpack_from('<I', glb.read(20), 12)[0]
        manifest = json.loads(glb.read(length))
        glb.read(8)
        start = glb.tell()
        for key, (x, y, w, h) in SLOTS.items():
            view = manifest['bufferViews'][manifest['images'][key]['bufferView']]
            glb.seek(start + view.get('byteOffset', 0))
            img = Image.open(io.BytesIO(glb.read(view['byteLength']))).convert('RGB')
            if key == 10:
                img = img.transpose(Image.Transpose.TRANSPOSE)
            img = img.resize((w, h), Image.Resampling.LANCZOS)
            # Duplicate border pixels into the gutter to protect the mip chain.
            atlas.paste(Image.fromarray(np.pad(np.asarray(img), ((12,12), (12,12), (0,0)), mode='edge')), (x-12, y-12))
    atlas.save('dafeiyu-fit.webp', quality=95, method=5)


def norms(p, tri):
    n = np.zeros_like(p)
    a,b,c = tri.reshape(-1,3).T
    face = np.cross(p[b] - p[a], p[c] - p[a])
    for indices in (a, b, c):
        np.add.at(n, indices, face)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def process(corners, texture):
    if not texture:
        corners[:, 3:5] = 0
    _, first, tri = np.unique(corners[:,:5].round(6), axis=0, return_inverse=True, return_index=True)
    v = corners[first]
    p = v[:,:3].copy()
    tri = np.ascontiguousarray(tri.reshape(-1), dtype=np.uint32)
    # Reorient mirrored fins and cuffs for consistent daylight.
    a,b,c = tri.reshape(-1,3).T
    if np.sum(np.cross(p[b]-p[a], p[c]-p[a]) * (p[a] - p.mean(0))) < 0:
        tri = tri.reshape(-1,3)[:,::-1].copy().ravel()
    n = norms(p, tri)
    # Preserve the seam and the eye artwork. Most triangles in the source
    # belong to much smaller, solid-colour accessories and curled locks.
    fraction = .30 if texture else .123
    dest = np.empty_like(tri)
    keep = simplify_with_attributes(dest, tri, p, v[:,3:].copy(), np.array([.16,.16,.08,.08,.08], dtype='f'),
                                    target_index_count=3*max(46, int(fraction * len(tri)/3)), target_error=.045)
    ids, idx = np.unique(dest[:keep], return_inverse=True)
    v = v[ids]
    n = n[ids]
    if texture:
        key = int(texture.split('_')[-1])
        x,y,w,h = SLOTS[key]
        uv = v[:,3:5] if key != 10 else v[:,[4,3]]
        v[:,3:5] = ((x+.5, y+.5) + uv*(w-1,h-1)) / SIZE
    else:
        v[:,3:5] = (1626/SIZE[0], 738/SIZE[1])
        # The viewer uses unlit materials. Bake very soft daylight only on
        # the untextured parts, retaining the artist's painted hair colours.
        light = n @ np.array([-.38,-.6,.7])
        v[:,5:] *= (.81 + .23*light[:,None]).clip(.59,1.0)
    return np.column_stack((v, n)), idx.reshape(-1)


def axes(vec):
    return (vec[:,[1,2,0]] * [-1,1,-1]).astype('f')


def main():
    build_atlas()
    chunks, indices, total = [], [], 0
    for i, (name, tex) in enumerate(json.loads(Path('whale-dump.json').read_text())):
        vertices, tri = process(np.load(f'whale-part-{i:03d}.npy'), tex)
        chunks.append(vertices)
        indices.append(tri+total)
        total += len(vertices)
    v = np.vstack(chunks)
    idx = np.concatenate(indices)
    pos = axes(v[:,:3])
    pos[:, 1] -= pos[:, 1].min()
    pos /= pos[:, 1].max()
    uv = v[:,3:5]
    assert np.isfinite(v).all() and 0 <= uv.min() <= uv.max() <= 1
    assert idx.min() == 0 and idx.max() < total < 65536
    np.savez('dafeiyu-fit.npz', pos=pos, nor=axes(v[:,8:]), uv=uv, idx=idx.astype('<u2'), rgb=v[:,5:8].clip(0,1))
    print(total, 'vertices,', len(idx)//3, 'triangles', pos.min(0), pos.max(0))


if __name__ == '__main__':
    main()
