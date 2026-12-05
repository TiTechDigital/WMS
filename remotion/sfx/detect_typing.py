# Finds typing bursts (key-by-key screen updates ~70ms apart) in each raw clip.
import subprocess, re, json, glob, os
out = {}
for mp in sorted(glob.glob('raw/c*.mp4')):
    clip = os.path.basename(mp)[:-4]
    if clip.startswith('_'): continue
    r = subprocess.run(['ffmpeg','-v','error','-i',mp,'-vf',"scale=480:-1,select='gte(scene,0)',metadata=print:file=-",'-an','-f','null','-'],capture_output=True,text=True)
    pts=[];sc=[]
    for line in r.stdout.splitlines():
        m=re.search(r'pts_time:([\d.]+)',line)
        if m: pts.append(float(m.group(1)))
        m=re.search(r'lavfi.scene_score=([\d.]+)',line)
        if m: sc.append(float(m.group(1)))
    n=min(len(pts),len(sc)); pts=pts[:n]; sc=sc[:n]
    ev=[t for t,s in zip(pts,sc) if 0.00005<s<0.02]   # small, localized changes
    runs=[];cur=[]
    for t in ev:
        if cur and 0.05<=t-cur[-1]<=0.14: cur.append(t)
        elif cur and t-cur[-1]<0.05: continue
        else:
            if len(cur)>=5: runs.append(cur)
            cur=[t]
    if len(cur)>=5: runs.append(cur)
    out[clip]=[[round(x,2) for x in r] for r in runs]
    print(clip,[(round(r[0],1),len(r)) for r in runs])
json.dump(out,open('sfx/typing.json','w'))
