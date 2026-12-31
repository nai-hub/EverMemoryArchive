"""Extract the neutral standing pose from the supplied dafeiyu-maid.glb.

Run Blender in a private working directory containing v1.0.2 of the GLB.
Use --background --factory-startup --disable-autoexec --python-exit-code 1
--python /absolute/path/to/isle-whale-dump.py, then run isle-whale.py there.
"""
from hashlib import sha256
import json
from pathlib import Path

import bpy
import numpy as np


source = Path('dafeiyu-maid.glb').resolve()
if sha256(source.read_bytes()).hexdigest() != '54f8e2b295f8a0998ae42ff8b1a1e13632ec24f715d1aba284461570eb1634ab':
    raise ValueError('Expected the v1.0.2 maid GLB, see examples/isle/CREDITS.md')

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(source), import_pack_images=True, import_shading='NORMALS')
scene = bpy.context.scene
scene.frame_set(1)
bpy.context.view_layer.update()
graph = bpy.context.evaluated_depsgraph_get()


def values(data, name, width=1, kind='f'):
    flat = np.empty(len(data) * width, dtype=kind)
    data.foreach_get(name, flat)
    return flat.reshape(-1, width) if width > 1 else flat


def extract(mesh, transform):
    material = mesh.materials[0]
    nodes = material.node_tree.nodes if material.node_tree else ()
    tex = next((node.image.name for node in nodes if node.type == 'TEX_IMAGE' and node.image), None)
    mesh.calc_loop_triangles()
    positions = values(mesh.vertices, 'co', 3) @ np.asarray(transform)[:3, :3].T + np.asarray(transform.translation)
    corners = values(mesh.loop_triangles, 'loops', 3, 'i').ravel()
    vertices = values(mesh.loops, 'vertex_index', kind='i')[corners]
    uv = np.zeros((len(corners), 2), dtype='f')
    colors = np.ones((len(corners), 3), dtype='f')
    if tex:
        uv = values(mesh.uv_layers.active.data, 'uv', 2)[corners]
        uv[:, 1] = 1 - uv[:, 1]
    elif mesh.color_attributes:
        attr = mesh.color_attributes[0]
        colors = values(attr.data, 'color', 4)[vertices if attr.domain == 'POINT' else corners, :3]
    else:
        colors[:] = next((node.inputs['Base Color'].default_value[:3] for node in nodes
                          if node.type == 'BSDF_PRINCIPLED'), material.diffuse_color[:3])
    return tex, np.column_stack((positions[vertices], uv, colors)).astype('f')


# Inverted outlines need their own backface pass. Leave them and the props
# for other poses out of the combined, double-sided figure mesh.
parts = []
for obj in scene.objects:
    if obj.type != 'MESH' or not obj.material_slots or 'Ink' in obj.name:
        continue
    if obj.name.startswith(('BookCover', 'Page', 'CanBody', 'Spout', 'PaintStick', 'Graphite')):
        continue
    pose = obj.evaluated_get(graph)
    if min(abs(n) for n in pose.matrix_world.to_scale()) < .00001:
        continue
    tex, data = extract(pose.to_mesh(), pose.matrix_world)
    pose.to_mesh_clear()
    np.save(f'whale-part-{len(parts):03d}.npy', data)
    parts.append([obj.name, tex])
Path('whale-dump.json').write_text(json.dumps(parts))
print('Extracted', len(parts), 'parts')
