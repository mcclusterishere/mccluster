import bpy
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view as wv
bpy.ops.wm.open_mainfile(filepath='C:/Users/Mattm/prim3/work/S31-Ink-and-Clay_hitman.blend',load_ui=False); s=bpy.context.scene
dg=bpy.context.evaluated_depsgraph_get(); n=[]
for a in [o for o in bpy.data.objects if o.name.startswith('Actor_matthew')]:
    b=a.matrix_world.translation
    kids=set(a.children_recursive)
    for o in bpy.data.objects:
        if o.type in('EMPTY','CAMERA','LIGHT','ARMATURE') or o.hide_render: continue
        c=o.matrix_world@(sum((Vector(x) for x in o.bound_box),Vector())/8)
        near=(c.xy-b.xy).length<.75 and .3<c.z-b.z<2 and max(o.dimensions)<.75
        par=o.parent; own=o in kids
        if own or (near and par is None and any(k in o.name.lower() for k in('matthew','eye','lip','mouth','brow','hand','hair','iris','lash','face'))): o.hide_render=True; o.hide_viewport=True; n.append((o.name,o.type))
        elif near: print('@near kept',a.name,o.name,o.type,par.name if par else None)
print('@hid',n)
bpy.ops.wm.save_mainfile()
s.camera=bpy.data.objects['Cam_s37']; [s.timeline_markers.remove(m) for m in list(s.timeline_markers)]; s.render.engine='BLENDER_EEVEE'; s.render.resolution_x=854; s.render.resolution_y=480; s.render.resolution_percentage=100; s.render.use_sequencer=False; s.render.filepath='C:/Users/Mattm/prim3/character/shots/preview_S31-Ink-and-Clay_hitman.png'; bpy.ops.render.render(write_still=True)
