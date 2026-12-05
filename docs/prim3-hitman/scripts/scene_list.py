import bpy,json,sys,os
out=[]
for f in sys.argv[sys.argv.index('--')+1:]:
    try:
        bpy.ops.wm.open_mainfile(filepath=f,load_ui=False,use_scripts=False)
        s=bpy.context.scene; hit=[o.name for o in bpy.data.objects if any(k in o.name.lower() for k in ('mccluster','placeholder','char_','mannequin','benji','matthew','hitman','matt'))]
        col=[c.name for c in bpy.data.collections if any(k in c.name.lower() for k in ('mccluster','char','cast','benji','matthew'))]
        out.append(dict(file=f,scenes=[(x.name,x.frame_start,x.frame_end,x.render.fps,x.render.engine,x.camera.name if x.camera else None) for x in bpy.data.scenes],n=len(bpy.data.objects),arm=[(o.name,o.animation_data.action.name if o.animation_data and o.animation_data.action else None) for o in bpy.data.objects if o.type=='ARMATURE'][:12],hits=hit[:25],cols=col[:20]))
    except Exception as e: out.append(dict(file=f,error=str(e)))
open('C:/Users/Mattm/prim3/character/scene_inspect.json','w').write(json.dumps(out,indent=1))
for x in out: print('##',json.dumps(x))
