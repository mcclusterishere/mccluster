import trimesh,numpy as np
for n in ('full_walk_nobag','head_34left'):
    m=trimesh.load(f'character/out/triposr/{n}/mesh.obj',process=False); v=m.vertices; print(n,m.bounds.round(3).tolist())
    lo,hi=m.bounds[:,2]
    for f in np.linspace(.02,.98,25):
        s=v[abs(v[:,2]-(lo+f*(hi-lo)))<.012*(hi-lo)]
        ys=np.sort(s[:,1]); gaps=[(round(ys[i],3),round(ys[i+1],3)) for i in np.where(np.diff(ys)>.012)[0]]
        print(round(f,2),'z',round(lo+f*(hi-lo),3),'x',s[:,0].min().round(3),s[:,0].max().round(3),'y',ys[0].round(3),ys[-1].round(3),'gaps',gaps[:4])
