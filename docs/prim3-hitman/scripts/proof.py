import bpy,time,sys
mode=sys.argv[-1]; R='C:/Users/Mattm/prim3/character/proof/'
bpy.ops.wm.open_mainfile(filepath='C:/Users/Mattm/prim3/work/get-it-back-60_hitman.blend',load_ui=False,use_scripts=False); s=bpy.context.scene
s.render.engine='BLENDER_EEVEE'; s.render.resolution_x=854; s.render.resolution_y=480; s.render.resolution_percentage=100; s.render.use_sequencer=False; s.render.image_settings.file_format='PNG'; s.render.fps=24
try: s.eevee.taa_render_samples=32
except Exception: pass
s.frame_start=265; s.frame_end=336
if mode!='frames':
    m=bpy.data.materials.new('pass_'+mode); m.use_nodes=True; nt=m.node_tree
    if mode=='clay': nt.nodes['Principled BSDF'].inputs['Base Color'].default_value=(.5,.5,.5,1); nt.nodes['Principled BSDF'].inputs['Roughness'].default_value=.9
    else:
        c=nt.nodes.new('ShaderNodeCameraData'); r=nt.nodes.new('ShaderNodeMapRange'); r.inputs[1].default_value=1; r.inputs[2].default_value=12; r.inputs[3].default_value=1; r.inputs[4].default_value=0; e=nt.nodes.new('ShaderNodeEmission'); nt.links.new(c.outputs['View Z Depth'],r.inputs[0]); nt.links.new(r.outputs[0],e.inputs[0]); nt.links.new(e.outputs[0],nt.nodes['Material Output'].inputs[0]); s.view_settings.view_transform='Raw'; s.world=None
    s.view_layers[0].material_override=m
    # override is per layer; linked meshes are covered too
s.render.filepath=R+mode+'/'; t=time.time(); bpy.ops.render.render(animation=True); n=72; print('##',mode,'sec/frame',round((time.time()-t)/n,2),'total',round(time.time()-t))
