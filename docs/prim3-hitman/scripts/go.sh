cd /c/Users/Mattm/prim3
"/c/Program Files/Blender Foundation/Blender 5.3/blender.exe" -b --factory-startup -P tmp/build.py > tmp/build.log 2>&1; grep -E '^##|Error|Traceback|line [0-9]+, in' tmp/build.log | grep -v KeyError | tail -14
venv/Scripts/python - <<'P'
from PIL import Image
import os
R='C:/Users/Mattm/prim3/character/'; L=[R+'refs/full_walk.png']+[R+f'shots/{n}.png' for n in('front','threequarter','back','posetest','face')]+[R+'refs/closeup.jpg']
S=Image.new('RGB',(2100,600))
for i,f in enumerate(L):
    if os.path.exists(f):
        a=Image.open(f).convert('RGB'); a.thumbnail((300,600)); S.paste(a,(i*300,0))
S.save(R+'shots/compare.png')
P
