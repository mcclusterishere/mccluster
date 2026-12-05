import bpy
f='C:/Users/Mattm/prim3/character/mccluster_hitman.blend'; bpy.ops.wm.open_mainfile(filepath=f); s=bpy.context.scene
c=bpy.data.collections.get('mccluster_hitman') or bpy.data.collections.new('mccluster_hitman')
if c.name not in s.collection.children: s.collection.children.link(c)
for n in ('mccluster_hitman','rig_mccluster_hitman'):
    o=bpy.data.objects[n]
    for k in list(o.users_collection): k.objects.unlink(o)
    c.objects.link(o)
bpy.ops.wm.save_mainfile()
