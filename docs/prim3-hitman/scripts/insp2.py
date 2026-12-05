import bpy
from mathutils import Vector
bpy.ops.wm.open_mainfile(filepath="C:/Users/Mattm/AppData/Local/McCluster/Productions/get-it-back-60/blend/get-it-back-60.blend",load_ui=False,use_scripts=False)
s=bpy.context.scene
for o in bpy.data.objects:
    if o.name.startswith('Actor_matthew'):
        ch=o.children_recursive; ps=[c.matrix_world@Vector(v) for c in ch if c.type=='MESH' for v in c.bound_box]
        lo=[round(min(p[i] for p in ps),2) for i in range(3)]; hi=[round(max(p[i] for p in ps),2) for i in range(3)]
        ad=o.animation_data; print('@',o.name,o.type,'rot',[round(x,2) for x in o.rotation_euler],'loc',[round(x,2) for x in o.matrix_world.translation],lo,hi,'kids',len(ch),'parent',o.parent,'anim',ad.action.name if ad and ad.action else None, 'hide',o.hide_render)
for m in sorted(s.timeline_markers,key=lambda m:m.frame): print('@m',m.frame,m.name,m.camera.name if m.camera else None)
