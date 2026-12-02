import bpy
bpy.ops.wm.open_mainfile(filepath='C:/Users/Mattm/prim3/work/S31-Ink-and-Clay_hitman.blend',load_ui=False)
o=bpy.data.objects['CallerHand']; o.hide_render=False; o.hide_viewport=False; bpy.ops.wm.save_mainfile(); print('@restored',not o.hide_render)
