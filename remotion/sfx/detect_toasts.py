import subprocess, re, json, glob, os
out = {}
for mp in sorted(glob.glob('raw/c*.mp4')):
    clip = os.path.basename(mp)[:-4]
    if clip == 'c11b_mobile': continue
    r = subprocess.run(['ffmpeg','-v','error','-i',mp,'-vf',"crop=iw*0.24:ih*0.14:iw*0.74:ih*0.84,scale=240:-1,select='gte(scene,0)',metadata=print:file=-",'-an','-f','null','-'],capture_output=True,text=True)
    pts=[];sc=[]
    for line in r.stdout.splitlines():
        m=re.search(r'pts_time:([\d.]+)',line)
        if m: pts.append(float(m.group(1)))
        m=re.search(r'lavfi.scene_score=([\d.]+)',line)
        if m: sc.append(float(m.group(1)))
    n=min(len(pts),len(sc)); ev=[]
    for t,s in zip(pts[:n],sc[:n]):
        if s>0.06 and (not ev or t-ev[-1]>2.5): ev.append(round(t,2))
    out[clip]=ev; print(clip,ev)
json.dump(out,open('sfx/toasts.json','w'))
