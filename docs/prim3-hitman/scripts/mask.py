from PIL import Image; import numpy as np
p='C:/Users/Mattm/prim3/character/refs/clean/'
a=np.array(Image.open(p+'full_walk.png')); h,w=a.shape[:2]; y,x=np.mgrid[0:h,0:w]
a[...,3][(x<.285*w)&(y>.585*h)]=0; a[...,3][(x<.13*w)]=0; a[...,3][a[...,3]<100]=0
Image.fromarray(a).save(p+'full_walk_nobag.png')
