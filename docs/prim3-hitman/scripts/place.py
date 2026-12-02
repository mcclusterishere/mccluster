import bpy,math,sys
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view as wv
src,out=sys.argv[sys.argv.index('--')+1:]
bpy.ops.wm.open_mainfile(filepath=src,load_ui=False,use_scripts=False); s=bpy.context.scene
bpy.ops.wm.save_as_mainfile(filepath=out,relative_remap=True)
with bpy.data.libraries.load('//../character/mccluster_hitman.blend',link=True,relative=True) as (a,b): b.collections=['mccluster_hitman']
col=b.collections[0]; acts=[o for o in bpy.data.objects if o.name.startswith('Actor_matthew')]
for a in acts:
    n=0
    for c in a.children_recursive:
        if c.type=='MESH': c.hide_render=True; c.hide_viewport=True; n+=1
    e=bpy.data.objects.new('mccluster_hitman_'+a.name[14:],None); e.instance_type='COLLECTION'; e.instance_collection=col; (a.users_collection[0]).objects.link(e); e.parent=a; e.rotation_euler=(0,0,math.radians(90)); print('##placed',a.name,'hid',n)
ms=sorted((m for m in s.timeline_markers if m.camera),key=lambda m:m.frame); best=None
for i,m in enumerate(ms):
    if m.frame<s.frame_start-1 or m.frame>s.frame_end: continue
    e=ms[i+1].frame-1 if i+1<len(ms) else s.frame_end; f=(m.frame+e)//2; s.frame_set(f)
    for a in acts:
        p=wv(s,m.camera,a.matrix_world@Vector((0,0,1.7))); q=wv(s,m.camera,a.matrix_world@Vector((0,0,.9)))
        if .15<p.x<.85 and .4<p.y<.95 and 0<q.y and 1.5<p.z<12:
            k=p.y-q.y
            if best is None or k>best[0]: best=(k,f,m.name,a.name)
print('##best',best); f=best[1] if best else s.frame_start; s.frame_set(f)
for m in ms:
    if m.name==(best[2] if best else ''): s.camera=m.camera
bpy.ops.wm.save_mainfile()
s.render.engine='BLENDER_EEVEE'; s.render.resolution_x=854; s.render.resolution_y=480; s.render.resolution_percentage=100; s.render.use_sequencer=False; s.render.image_settings.file_format='PNG'
import os; s.render.filepath='C:/Users/Mattm/prim3/character/shots/preview_'+os.path.basename(out)[:-6]+'.png'; bpy.ops.render.render(write_still=True)
