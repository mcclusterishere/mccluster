import bpy,sys,math
from mathutils import Vector
R='C:/Users/Mattm/prim3/character/'
bpy.ops.wm.read_factory_settings(use_empty=True); s=bpy.context.scene; s.render.engine='BLENDER_WORKBENCH'; s.display.shading.light='STUDIO'; s.display.shading.color_type='VERTEX'; s.render.resolution_x=1600; s.render.resolution_y=800; s.view_settings.view_transform='Standard'
names=sys.argv[sys.argv.index('--')+1:]
for j,n in enumerate(names):
    for k,ang in enumerate((0,180)):
        bpy.ops.wm.obj_import(filepath=R+f'out/triposr/{n}/mesh.obj',forward_axis='Y',up_axis='Z'); o=bpy.context.selected_objects[0]; o.location=(j*1.1,0,-k*1.1); o.rotation_euler=(0,0,math.radians(ang)); print('##',n,[round(v,2) for v in o.dimensions])
c=bpy.data.objects.new('c',bpy.data.cameras.new('c')); s.collection.objects.link(c); s.camera=c; c.data.type='ORTHO'; c.data.ortho_scale=1.1*len(names)+.3 if len(names)>3 else 4.5; c.location=(1.1*(len(names)-1)/2+6,0,-.55); c.rotation_euler=(math.radians(90),0,math.radians(90)); c.location=(10,0,-.55)
for o in s.objects:
    if o.type=='MESH': o.location=(0,o.location.x-1.1*(len(names)-1)/2,o.location.z)
s.render.filepath=R+'out/candidates.png'; bpy.ops.render.render(write_still=True)
