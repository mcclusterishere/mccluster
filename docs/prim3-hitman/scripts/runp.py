import subprocess,psutil,sys,time
p=subprocess.Popen([r'C:\Program Files\Blender Foundation\Blender 5.3\blender.exe','-b','--factory-startup','-P','C:/Users/Mattm/prim3/tmp/proof.py','--',sys.argv[1]],stdout=open(f'C:/Users/Mattm/prim3/tmp/proof_{sys.argv[1]}.log','w'),stderr=subprocess.STDOUT); pk=0
while p.poll() is None:
    try: pk=max(pk,psutil.Process(p.pid).memory_info().rss)
    except Exception: pass
    time.sleep(.3)
print(sys.argv[1],'exit',p.returncode,'peakMB',pk>>20)
