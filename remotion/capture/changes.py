import json, subprocess, re, glob, os
out = {}
for mp in sorted(glob.glob('src/marks/*.marks.json')):
    clip = os.path.basename(mp).replace('.marks.json','')
    marks = json.load(open(mp))
    r = subprocess.run(['ffmpeg','-v','error','-i',f'raw/{clip}.mp4','-vf',"scale=320:-1,select='gte(scene,0)',metadata=print:file=-",'-an','-f','null','-'],capture_output=True,text=True)
    pts=[];sc=[]
    for line in r.stdout.splitlines():
        m=re.search(r'pts_time:([\d.]+)',line)
        if m: pts.append(float(m.group(1)))
        m=re.search(r'lavfi.scene_score=([\d.]+)',line)
        if m: sc.append(float(m.group(1)))
    n=min(len(pts),len(sc)); pts=pts[:n]; sc=sc[:n]
    res={}
    prev=-1
    for m in marks:
        lo,hi=max(m['t']-4.5,prev+0.4),m['t']+0.3
        pick=None
        for thr in (0.02,0.004):
            best=(0,None)
            for t,s in zip(pts,sc):
                if lo<=t<=hi and s>best[0]: best=(s,t)
            if best[1] is not None and best[0]>=thr: pick=best[1]; break
        res[m['label']]=round(pick,2) if pick else None
        if pick: prev=pick
    out[clip]=res
    print(clip,{k:(v,) for k,v in res.items()})
json.dump(out,open('src/changes.json','w'),indent=1)
