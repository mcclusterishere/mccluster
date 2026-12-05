import bpy,bmesh,math,addon_utils,traceback
from mathutils import Vector,Matrix
R='C:/Users/Mattm/prim3/character/'
bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.preferences.addon_enable(module='rigify'); s=bpy.context.scene
def load(n):
    bpy.ops.wm.obj_import(filepath=R+f'out/triposr/{n}/mesh.obj',forward_axis='Y',up_axis='Z'); o=bpy.context.selected_objects[0]; o.data.transform(o.matrix_world); o.matrix_world=Matrix(); return o
def big(o,cut,keepabove):
    b=bmesh.new(); b.from_mesh(o.data); seen=set(); comps=[]
    for v in b.verts:
        if v in seen: continue
        st=[v]; seen.add(v); c=[]
        while st:
            x=st.pop(); c.append(x)
            for e in x.link_edges:
                y=e.other_vert(x)
                if y not in seen: seen.add(y); st.append(y)
        comps.append(c)
    comps.sort(key=len); [bmesh.ops.delete(b,geom=c,context='VERTS') for c in comps[:-1]]
    g=bmesh.ops.bisect_plane(b,geom=b.verts[:]+b.edges[:]+b.faces[:],plane_co=(0,0,cut),plane_no=(0,0,1),clear_outer=not keepabove,clear_inner=keepabove)
    bmesh.ops.holes_fill(b,edges=[e for e in b.edges if e.is_boundary],sides=0); bmesh.ops.triangulate(b,faces=b.faces[:]); bmesh.ops.recalc_face_normals(b,faces=b.faces[:]); b.to_mesh(o.data); b.free()
def dec(o,n):
    k=len(o.data.polygons)
    if k>n:
        m=o.modifiers.new('d','DECIMATE'); m.ratio=n/k; bpy.context.view_layer.objects.active=o; bpy.ops.object.modifier_apply(modifier='d')
body=load('full_walk_nobag'); big(body,.374,False); head=load('head_34left'); big(head,-.285,True); dec(body,18000); dec(head,28000)
head.data.transform(Matrix.Translation((.0,0,.412))@Matrix.Rotation(math.radians(20),4,'Z')@Matrix.Scale(.15,4)@Matrix.Translation((-.03,-.0,0)))
nb=len(body.data.vertices)
for o in (body,head): o.select_set(True)
bpy.context.view_layer.objects.active=body; bpy.ops.object.join(); o=body; o.name='mccluster_hitman'; o.data.name='mccluster_hitman'
zs=[v.co.z for v in o.data.vertices]; H=1.86/(max(zs)-min(zs)); z0=min(zs)
o.data.transform(Matrix.Rotation(math.radians(-90),4,'Z')@Matrix.Scale(H,4)@Matrix.Translation((0,0,-z0)))
for p in o.data.polygons: p.use_smooth=True
print('##faces',len(o.data.polygons),'dim',[round(x,2) for x in o.dimensions],'cols',[c.name for c in o.data.color_attributes],o.data.color_attributes[0].data_type)
for d in o.data.color_attributes[0].data: d.color=[min(1,x*1.9) for x in d.color[:3]]+[1]
bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active=o
bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.smart_project(island_margin=.002); bpy.ops.object.mode_set(mode='OBJECT')
mat=bpy.data.materials.new('mccluster_hitman_mat'); mat.use_nodes=True; nt=mat.node_tree; o.data.materials.clear(); o.data.materials.append(mat)
bs=nt.nodes['Principled BSDF']; bs.inputs['Specular IOR Level'].default_value=.15; bs.inputs['Roughness'].default_value=.75; ca=nt.nodes.new('ShaderNodeVertexColor'); ca.layer_name=o.data.color_attributes[0].name; em=nt.nodes.new('ShaderNodeEmission'); nt.links.new(ca.outputs[0],em.inputs[0]); out=nt.nodes['Material Output']; nt.links.new(em.outputs[0],out.inputs[0])
img=bpy.data.images.new('mccluster_hitman_diffuse',2048,2048); t=nt.nodes.new('ShaderNodeTexImage'); t.image=img; nt.nodes.active=t; t.select=True
s.render.engine='CYCLES'; s.cycles.device='CPU'; s.cycles.samples=1; bpy.ops.object.bake(type='EMIT',margin=6)
img.filepath_raw=R+'export/mccluster_hitman_diffuse.png'; img.file_format='PNG'; img.save(); nt.links.new(t.outputs[0],bs.inputs['Base Color']); nt.links.new(bs.outputs[0],out.inputs[0]); nt.nodes.remove(em); nt.nodes.remove(ca)
# rig
status='none'
try:
    pass; bpy.ops.object.armature_basic_human_metarig_add(); ar=bpy.context.object; ar.name='metarig_hitman'
    bpy.ops.object.mode_set(mode='EDIT'); eb=ar.data.edit_bones; k=1.86/.971
    # source measurements (x fwd,y side,z) -> blender (-Y fwd): X=y, Y=-x
    def P(x,y,z): return Vector((y*k,-x*k,(z+.481)*k))

    def seg(n,a,b): 
        if n in eb: eb[n].head=a; eb[n].tail=b
    sp=[P(-.0,0,z) for z in (-.04,.05,.13,.22,.315,.345,.375,.49)]
    for i,n in enumerate(('spine','spine.001','spine.002','spine.003','spine.004','spine.005','spine.006')): seg(n,sp[i],sp[i+1])
    for sd,g in (('.L',1),('.R',-1)):
        hip=P(.02,g*.05+.005,-.07); fx=.085 if g>0 else .085
        fwd=g<0  # which leg leads is approximate: one shared fit per side
        kn=P(.02 if fwd else .035,g*.05,-.27); an=P(.0 if fwd else -.09,g*.035,-.43)
        seg('thigh'+sd,hip,kn); seg('shin'+sd,kn,an); toe=P(an_x:=(.07 if fwd else -.03),g*.035,-.465); tip=P(an_x+.035,g*.035,-.468); seg('foot'+sd,an,toe); seg('toe'+sd,toe,tip)
        if 'heel.02'+sd in eb: seg('heel.02'+sd,an+Vector((-.03,.04,-.07)),an+Vector((.03,.04,-.07)))
        sh=P(-.02,g*.11,.31); el=P(-.02,g*.142,.13); wr=P(.01,g*.148,-.015); seg('shoulder'+sd,P(0,g*.015,.325),sh); seg('upper_arm'+sd,sh,el); seg('forearm'+sd,el,wr); seg('hand'+sd,wr,P(.02,g*.145,-.07))
        if 'pelvis'+sd in eb: seg('pelvis'+sd,sp[0],P(.03,g*.06,.02))
        if 'breast'+sd in eb: seg('breast'+sd,P(.0,g*.05,.2),P(.05,g*.05,.2))
    bpy.ops.object.mode_set(mode='OBJECT'); bpy.ops.pose.rigify_generate(); rig=bpy.context.object
    rig=ar.data.rigify_target_rig if getattr(ar.data,'rigify_target_rig',None) else rig; rig.name='rig_mccluster_hitman'; ar.hide_render=True; ar.hide_viewport=True
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); rig.select_set(True); bpy.context.view_layer.objects.active=rig; bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    un=sum(1 for v in o.data.vertices if not any(g.weight>.01 for g in v.groups)); tot=len(o.data.vertices); print('##rig',rig.name,len(rig.data.bones),'unweighted',un,'of',tot)
    # head island is rigid on the head bone
    hz=sp[6].z-.02; hb='DEF-spine.006'
    if hb not in o.vertex_groups: o.vertex_groups.new(name=hb)
    hv=[v.index for v in o.data.vertices if v.index>=nb]
    for g in o.vertex_groups: g.remove(hv)
    o.vertex_groups[hb].add(hv,1,'REPLACE')
    if un>tot*.5 :
        segs=[(b.name,b.head_local.copy(),b.tail_local.copy()) for b in rig.data.bones if b.name.startswith('DEF-')]
        for v in o.data.vertices:
            if v.index>=nb: continue
            def d(q):
                a=q[1];ab=q[2]-a;u=max(0,min(1,(v.co-a).dot(ab)/max(ab.length_squared,1e-9)));return (v.co-a-ab*u).length
            near=sorted(segs,key=d)[:3]; w=[1/max(d(q),.005)**4 for q in near]
            for q,x in zip(near,w): (o.vertex_groups.get(q[0]) or o.vertex_groups.new(name=q[0])).add([v.index],x/sum(w),'REPLACE')
        print('##fallback nearest-bone weights')
    status='ok'
except Exception: traceback.print_exc(); print('##rigfail')
print('##status',status)
bpy.ops.file.pack_all(); bpy.ops.wm.save_as_mainfile(filepath=R+'mccluster_hitman.blend')
bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active=o
bpy.ops.wm.obj_export(filepath=R+'export/mccluster_hitman.obj',export_selected_objects=True,path_mode='COPY')
if status=='ok': rig.select_set(True)
bpy.ops.export_scene.fbx(filepath=R+'export/mccluster_hitman.fbx',use_selection=True,path_mode='COPY',embed_textures=True,add_leaf_bones=False,use_armature_deform_only=True)
# review renders
s.render.engine='BLENDER_WORKBENCH'; s.display.shading.light='STUDIO'; s.display.shading.color_type='TEXTURE'; s.view_settings.view_transform='Standard'; s.render.resolution_x=500; s.render.resolution_y=900
w=bpy.data.worlds.new('w'); s.world=w; s.display.shading.background_type='VIEWPORT'; s.display.shading.background_color=(.35,.35,.35); s.render.film_transparent=False
c=bpy.data.objects.new('c',bpy.data.cameras.new('c')); s.collection.objects.link(c); s.camera=c; c.data.type='ORTHO'
def shot(n,a,z=.95,sc=2.1):
    a=math.radians(a); c.location=(math.sin(a)*6,-math.cos(a)*6,z); c.rotation_euler=(math.radians(90),0,a); c.data.ortho_scale=sc; s.render.filepath=R+f'shots/{n}.png'; bpy.ops.render.render(write_still=True)
if status=='ok': rig.hide_render=True
shot('front',0); shot('threequarter',40); shot('back',180); shot('face',0,1.7,.45)
if status=='ok':
    pb=rig.pose.bones
    for p,n in (('upper_arm_parent.L','FK'),('upper_arm_parent.R','FK')): 
        if n: pb[p]['IK_FK']=1.0
    for n,x in (('upper_arm_fk.L',-50),('upper_arm_fk.R',35),('head',0)):
        pb[n].rotation_mode='XYZ'; pb[n].rotation_euler=(math.radians(x),0,math.radians(25) if n=='head' else 0)
    bpy.context.view_layer.update(); shot('posetest',30)
