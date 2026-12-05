import sys,time,psutil,os,torch,numpy as np,gc
sys.path.insert(0,'C:/Users/Mattm/prim3/TripoSR')
from PIL import Image
from tsr.system import TSR
from tsr.utils import resize_foreground
R='C:/Users/Mattm/prim3/character/'
m=TSR.from_pretrained('stabilityai/TripoSR',config_name='config.yaml',weight_name='model.ckpt'); m.renderer.set_chunk_size(8192); gc.collect()
for n in sys.argv[1:]:
    t=time.time(); im=resize_foreground(Image.open(R+f'refs/clean/{n}.png').convert('RGBA'),.85); a=np.array(im).astype(np.float32)/255; a=a[:,:,:3]*a[:,:,3:]+(1-a[:,:,3:])*.5
    with torch.no_grad():
        c=m([Image.fromarray((a*255).astype(np.uint8))],device='cpu'); me=m.extract_mesh(c,True,resolution=256)[0]
    os.makedirs(R+f'out/triposr/{n}',exist_ok=True); me.export(R+f'out/triposr/{n}/mesh.obj')
    parts=me.split(only_watertight=False); print(n,len(me.vertices),len(me.faces),'parts',len(parts),'watertight',me.is_watertight,'extents',me.extents.round(2),'s',round(time.time()-t),'peakMB',psutil.Process().memory_info().peak_wset>>20,flush=True)
