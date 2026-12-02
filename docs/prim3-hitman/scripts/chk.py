import bpy
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view as wv
R='C:/Users/Mattm/prim3/character/export/mccluster_hitman'
for k,f in (('fbx',bpy.ops.import_scene.fbx),('obj',bpy.ops.wm.obj_import)):
    bpy.ops.wm.read_factory_settings(use_empty=True); f(filepath=R+'.'+k); print('@',k,[(o.name,o.type,len(o.data.polygons) if o.type=='MESH' else len(o.data.bones),[round(x,2) for x in o.dimensions]) for o in bpy.data.objects],[(i.name,list(i.size)) for i in bpy.data.images])
bpy.ops.wm.open_mainfile(filepath='C:/Users/Mattm/prim3/work/get-it-back-60_hitman.blend',load_ui=False); print('@60 libs',[l.filepath for l in bpy.data.libraries],'missing',[i.filepath for i in bpy.data.images if i.source=='FILE' and not i.has_data and not i.packed_file][:5])
a=bpy.data.objects['Actor_matthew_sickfilet']; s=bpy.context.scene
for f in (265,300,336): s.frame_set(f); c=[m.camera for m in s.timeline_markers if m.name=='x04'][0]; print('@',f,[round(x,3) for x in a.matrix_world.translation],round(a.rotation_euler.z,2),'cam',[round(x,2) for x in c.matrix_world.translation])
bpy.ops.wm.open_mainfile(filepath='C:/Users/Mattm/prim3/work/S31-Ink-and-Clay_hitman.blend',load_ui=False); s=bpy.context.scene; best=None
for c in [o for o in bpy.data.objects if o.type=='CAMERA']:
    for a in [o for o in bpy.data.objects if o.name.startswith('Actor_matthew')]:
        p=wv(s,c,a.matrix_world@Vector((0,0,1.7))); q=wv(s,c,a.matrix_world@Vector((0,0,1)))
        if .15<p.x<.85 and .4<p.y<1 and q.y>0 and 1.5<p.z<9 and (best is None or 'floor6' in a.name and 'floor6' not in best[1].name): best=(c,a)
print('@best',best)
if best: s.camera=best[0]; [s.timeline_markers.remove(m) for m in list(s.timeline_markers)]; s.render.engine='BLENDER_EEVEE'; s.render.resolution_x=854; s.render.resolution_y=480; s.render.resolution_percentage=100; s.render.use_sequencer=False; s.render.filepath='C:/Users/Mattm/prim3/character/shots/preview_S31-Ink-and-Clay_hitman.png'; bpy.ops.render.render(write_still=True)
