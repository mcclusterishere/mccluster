import bpy,addon_utils
print('@rigify',[m.__name__ for m in addon_utils.modules() if 'rigify' in m.__name__ or 'mpfb' in m.__name__])
bpy.ops.wm.open_mainfile(filepath="C:/Users/Mattm/AppData/Local/McCluster/Productions/get-it-back-60/blend/get-it-back-60.blend",load_ui=False,use_scripts=False)
s=bpy.context.scene
a=bpy.data.objects['Actor_matthew_floor6']; inv=a.matrix_world.inverted()
for c in a.children_recursive: print('@',c.name,c.type,[round(x,2) for x in (inv@c.matrix_world).translation],c.animation_data is not None and c.animation_data.action is not None)
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view as w
ms=sorted(s.timeline_markers,key=lambda m:m.frame)
for i,m in enumerate(ms):
    e=ms[i+1].frame-1 if i+1<len(ms) else s.frame_end
    s.frame_set((m.frame+e)//2)
    r=[]
    for o in bpy.data.objects:
        if o.name.startswith('Actor_matthew'):
            p=w(s,m.camera,o.matrix_world@Vector((0,0,1.7))); q=w(s,m.camera,o.matrix_world@Vector((0,0,.05)))
            if p.z>0 and 0<p.x<1 and 0<p.y<1.1 and p.z<60: r.append((o.name[14:],[round(x,2) for x in p],round(q.y,2)))
    print('@s',m.name,m.frame,e,r,'camanim',bool(m.camera.animation_data and m.camera.animation_data.action))
