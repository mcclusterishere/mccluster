#!/usr/bin/env python3
"""Local, bounded A/B benchmark. stdout/artifacts are private; only benchmark-summary.json is designed for owner review."""
import argparse, hashlib, json, os, pathlib, re, subprocess, tempfile, time, uuid, signal, sys

def digest(p):
    h=hashlib.sha256()
    with p.open("rb") as f:
        for b in iter(lambda:f.read(1048576),b""): h.update(b)
    return h.hexdigest()

def measured(args, timeout):
    # wait4 reports this direct process only; a stitcher’s ffmpeg child RSS is not included.
    with tempfile.TemporaryFile() as err:
        proc=subprocess.Popen([str(v) for v in args],stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=err,start_new_session=True)
        deadline=time.monotonic()+timeout
        while True:
            pid,status,usage=os.wait4(proc.pid,os.WNOHANG)
            if pid: break
            if time.monotonic()>deadline:
                try: os.killpg(proc.pid,signal.SIGKILL)
                except ProcessLookupError: pass
                _,status,_=os.wait4(proc.pid,0)
                proc.returncode=os.waitstatus_to_exitcode(status)
                raise subprocess.TimeoutExpired(args,timeout)
            time.sleep(.01)
        proc.returncode=os.waitstatus_to_exitcode(status)
        if proc.returncode:
            err.seek(0)
            raise subprocess.CalledProcessError(proc.returncode,args,stderr=err.read(65536).decode(errors="replace"))
        return usage.ru_maxrss if sys.platform=="darwin" else usage.ru_maxrss*1024

def main():
    a=argparse.ArgumentParser()
    a.add_argument("stage", choices=("encode","x5-stitch")); a.add_argument("--device", choices=("Ink","Hitman"), required=True)
    a.add_argument("--ffmpeg",required=True,type=pathlib.Path); a.add_argument("--out",required=True,type=pathlib.Path)
    a.add_argument("--source",type=pathlib.Path); a.add_argument("--approved-root",type=pathlib.Path)
    a.add_argument("--stitch",type=pathlib.Path); a.add_argument("--ffprobe",type=pathlib.Path); a.add_argument("--reverse",action="store_true")
    opt=a.parse_args(); os.umask(0o077)
    ff=str(opt.ffmpeg.resolve(strict=True)); fixture=opt.source is None
    if not fixture:
        if opt.approved_root is None: a.error("supply --approved-root with source")
        src=opt.source.resolve(strict=True); root=opt.approved_root.resolve(strict=True)
        if not src.is_relative_to(root) or not src.is_file(): a.error("source is outside its approved folder")
        if opt.out.resolve().is_relative_to(root): a.error("work output must be outside approved source")
        if src.stat().st_size>128*1024*1024: a.error("pilot input must be under 128 MiB")
    if opt.stage=="x5-stitch" and (fixture or src.suffix.lower()!=".insv" or not opt.stitch or not opt.ffprobe): a.error("x5-stitch needs a short approved INSV and explicit local binaries")
    run=opt.out.resolve() / uuid.uuid4().hex[:12]; run.mkdir(parents=True,mode=0o700)
    def invoke(args,deadline=35):
        return subprocess.run([str(s) for s in args],capture_output=True,text=True,check=True,timeout=deadline)
    if fixture:
        src=run/"fixture.mkv"
        invoke([ff,"-nostdin","-v","error","-f","lavfi","-i","testsrc2=size=320x180:rate=12:duration=2","-threads","1","-c:v","ffv1",src])
    else:
        probe=subprocess.run([ff,"-nostdin","-hide_banner","-i",str(src)],capture_output=True,text=True,timeout=8)
        m=re.search(r"Duration: (\d\d):(\d\d):([\d.]+)",probe.stderr)
        if not m or int(m[1]) or int(m[2]) or not 0<float(m[3])<=(1 if opt.stage=="x5-stitch" else 12): a.error("input duration is not within pilot limit")
    sha=(invoke([ff,"-nostdin","-v","error","-i",src,"-map","0:v:0","-f","hash","-hash","SHA256","-"]).stdout.strip().split("=")[1] if fixture else digest(src))
    names=("crf23","crf28") if opt.stage=="encode" else ("seam-off","seam-on")
    arms=[]; metrics={}
    for arm in (tuple(reversed(names)) if opt.reverse else names):
        dest=run/(arm+".mp4")
        if opt.stage=="encode":
            cmd=[ff,"-nostdin","-v","error","-threads","2","-i",src,"-map","0:v:0","-an","-c:v","libx264","-preset","veryfast","-threads","2","-crf",arm[3:],dest]
        else:
            cmd=[opt.stitch.resolve(strict=True),"video",src,dest,"--width","1024","--threads","2","--decoder-threads","1","--preset","ultrafast","--ffmpeg",ff,"--ffprobe",opt.ffprobe.resolve(strict=True)]
            if arm=="seam-off": cmd+=["--no-seam-flow"]
        start=time.monotonic(); row={"arm":arm,"status":"failed"}
        try:
            row["rss_bytes"]=measured(cmd,60)
            row["elapsed_ms"]=round((time.monotonic()-start)*1000)
            invoke([ff,"-nostdin","-v","error","-i",dest,"-map","0:v:0","-f","null","-"])
            row.update(status="passed",output_bytes=dest.stat().st_size,output_sha256=digest(dest))
            if opt.stage=="encode":
                compare=invoke([ff,"-nostdin","-hide_banner","-i",src,"-i",dest,"-lavfi","ssim","-f","null","-"])
                m=re.search(r"All:([0-9.]+)",compare.stderr)
                if m: row["ssim"]=round(float(m[1]),6)
        except (subprocess.SubprocessError,OSError) as e:
            row["elapsed_ms"]=round((time.monotonic()-start)*1000)
            row["status"]="failed"
            (run/(arm+".failure.txt")).write_text(str(getattr(e,"stderr",None) or type(e).__name__))
        arms.append(row)
    summary={"schema":"mccluster.pipeline-benchmark/1","run_id":run.name,"device":opt.device,"stage":opt.stage,"input_sha256":sha,"fixture":fixture,"arms":arms}
    (run/"benchmark-summary.json").write_text(json.dumps(summary,indent=2)+"\n")
    print(run/"benchmark-summary.json")
    return 0 if all(r["status"]=="passed" for r in arms) else 1
if __name__=="__main__": raise SystemExit(main())
