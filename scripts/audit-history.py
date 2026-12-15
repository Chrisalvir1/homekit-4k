#!/usr/bin/env python3
"""Read Camera.UI logs without changing production files."""
import gzip, sys, datetime as dt
import collections
import hashlib
import json
import os
import re

CAMERAS = {
    "25237d2a": "GYM-HEVC", "5715a9d4": "RECAMARA-HEVC",
    "af880e8a": "SALA-HEVC", "c0abed4c": "OFICINA-HEVC",
    "c47abc56": "JARDIN-HEVC", "ee06ecea": "NOOIE-HEVC",
    "ffd37848": "COCHERA-HEVC",
    "ec110a11": "TAPO-C120-H264", "4661fae4": "EZVIZ-PATIO-H264",
    "cba17b87": "WYZE-PATIO-H264",
    "5019a1a4": "RING-LAVANDERIA-H264", "f9922b88": "RING-COCINA-H264",
    "c39aa73d": "EZVIZ-VISITA-H264", "5b61c0dc": "TAPO-C402-H264",
}


base = os.path.expanduser("~/Library/Application Support/camera.ui/camera.ui")
pkg = base + "/plugins/@chrisalvir1/camera-ui-homekit-4k/package.json"
print("Instalado ahora", json.load(open(pkg))["version"])
utc = dt.timezone.utc
now = dt.datetime.now(utc)
compare = "--comparar" in sys.argv
if compare: sys.argv.remove("--comparar")
floor = dt.datetime.fromisoformat(sys.argv[1] if len(sys.argv)>1 else "2026-12-14T17:40:00-06:00")
rows = []
decoder = json.JSONDecoder()
bad = 0
paths = []
for root, dirs, files in os.walk(base + "/volume"):
    dirs[:] = [d for d in dirs if d.lower() not in {"recordings", "media", "node_modules", "hap", "snapshots", "thumbnails"}]
    for name in files:
        path = os.path.join(root, name)
        if ("camera.ui" in name.lower() or "camera-ui-homekit-4k" in path.lower()) and ".log" in name.lower() and not os.path.islink(path):
            paths.append(path)
seen = set()
summaries = collections.defaultdict(list)
for path in paths:
    try:
        if os.path.getmtime(path) < floor.timestamp():
            continue
        print("Archivo",os.path.basename(path))
        with (gzip.open if path.endswith(".gz") else open)(path, "rt", errors="replace") as f:
            for line in f:
                if "[HOMEKIT 4K" not in line and not ("camera-ui-homekit-4k" in path and '"stage"' in line):
                    continue
                try:
                    d = decoder.raw_decode(line[line.index("{"):])[0]
                    t = dt.datetime.fromisoformat(d["timestamp"].replace("Z","+00:00"))
                    if not floor <= t <= now:
                        continue
                    if not isinstance(d.get("details"),dict): d["details"]={}
                    digest = hashlib.sha256(json.dumps(d, sort_keys=True).encode()).digest()
                    if digest in seen: continue
                    seen.add(digest)
                    if "Repeated diagnostic" in str(d.get("message","")):
                        x=d["details"]
                        stage=str(d.get("stage",""))
                        cid=str(d.get("cameraId") or "")[:8]
                        if cid in CAMERAS and stage.startswith(("detection.","sensor-value.")) and isinstance(x.get("occurrences"),int) and x.get("first"):
                            key=(cid,stage,str(d.get("component","")),str(d.get("sourceId","")),str(x["first"]))
                            summaries[key].append((t,x["occurrences"]))
                        continue
                    rows.append((t,str(d.get("cameraId") or "")[:8],d.get("stage",""),d.get("details") or {},d.get("severity"),str(d.get("message",""))))
                except (ValueError,KeyError,TypeError,AttributeError):
                    bad += 1
    except (OSError,EOFError):
        print("Rotación ilegible:",os.path.basename(path))
rows.sort(key=lambda r:r[0])
cr = dt.timezone(dt.timedelta(hours=-6))
def stamp(t):
    return t.astimezone(cr).strftime("%Y-%m-%d %H:%M:%S")
print("Solicitado CR",stamp(floor),"hasta",stamp(now),"ilegibles",bad)
if summaries:
    print("Camera.UI: variación de contadores acumulados entre resúmenes del mismo grupo. No equivale a movimientos independientes.")
    for (cid,stage,_,_,_),samples in sorted(summaries.items()):
        samples.sort()
        delta=sum(max(0,b[1]-a[1]) for a,b in zip(samples,samples[1:]))
        print(CAMERAS[cid],stage,stamp(samples[0][0]),"a",stamp(samples[-1][0]),"incremento",delta if len(samples)>1 else "sin segunda muestra")
if not rows:
    sys.exit("Sin registros retenidos para esa ventana")
print("Disponible",stamp(rows[0][0]),"a",stamp(rows[-1][0]))
if compare:
    # Arrival time is not presentation time. Do not infer object attribution from proximity.
    for c in sorted({r[1] for r in rows if r[2]=="accessory-published"}):
        if c and c not in CAMERAS and c not in ("5199854c","b78626ee") and re.fullmatch("[a-f0-9]{8}",c):
            CAMERAS[c] = "ID pendiente de identificar " + c
    by_camera = collections.defaultdict(list)
    for row in rows:
        if row[1] in CAMERAS: by_camera[row[1]].append(row)
    print("Resumen de la ventana. ACK indica recepción HDS, no reproducción verificada.")
    for cid,name in CAMERAS.items():
        events = by_camera[cid]
        if not events:
            print(name, "solo resúmenes del SDK" if any(key[0]==cid for key in summaries) else "sin registros")
            continue
        totals = collections.Counter()
        last = {}
        stages = collections.Counter()
        closed_at = None
        next_cue = None
        for t,_,s,x,level,_ in events:
            stages[s]+=1
            if s=="visual-event":
                cue=x.get("eventType")
                if cue=="segment-end":
                    closed_at=t
                    next_cue=None
                elif closed_at is not None and cue in ("start","segment-start","segment-update","update"):
                    next_cue=cue
            if s=="motion-state" and x.get("active") and closed_at is not None:
                if (t-closed_at).total_seconds()<=2:
                    totals["reactivación_2s."+str(next_cue or "sin-señal-visual")]+=1
                closed_at=None
            if s in ("motion-stale-held","motion-stale-rearmed","h264-producer-stall"):
                totals[s+"."+str(x.get("reason",x.get("eventType","observado")))]+=1
            if s=="cmaf-put": totals["PUT."+str(x.get("status","?"))]+=1
            if s=="hds-stream-closed":
                reasons={0:"NORMAL",1:"NOT_ALLOWED",2:"BUSY",3:"CANCELLED",4:"UNSUPPORTED",
                         5:"UNEXPECTED_FAILURE",6:"TIMEOUT",7:"BAD_DATA",8:"PROTOCOL_ERROR",9:"INVALID_CONFIGURATION"}
                totals["cierre."+reasons.get(x.get("reason"),"otro")]+=1
            if s=="visual-event":
                totals["vis."+str(x.get("eventType","?"))]+=1
            if s=="motion-state":
                totals["ON" if x.get("active") else "OFF"]+=1
            if s=="buffer-activity":
                totals[{1:"grabar",2:"descartar"}.get(x.get("activity"),"desconocido")]+=1
            if s=="hds-stream-end":
                n=x.get("emittedFragments")
                if isinstance(n,int):
                    totals["fragmentos"]+=n
                    totals["conVideo" if n else "vacío"]+=1
                if x.get("finalized"): totals["finalizado"]+=1
                if x.get("aborted"): totals["abortado"]+=1
            if s=="hds-stream-acknowledged": totals["ACK"]+=1
            if s=="buffer-upload": totals["cmd"+str(x.get("command"))]+=1
            if s in ("accessory-published","hds-stream-start","hds-source-ready","motion-aggregate-ignored",
                     "motion-event-stale-release","host-motion-stale-release","h264-stalled-on-request",
                     "clip-uploaded","audio-input-fallback","session-retry-scheduled","fragment-rejected"):
                totals[s]+=1
            if s in ("clip-uploaded","motion-state","hds-stream-end","hds-stream-acknowledged","recording-active","motion-stale-rearmed","h264-producer-stall","hds-source-ready"):
                last[s]=stamp(t)
            if level=="ERROR":
                totals["ERROR."+s]+=1
                last["error"]=stamp(t)
        if totals:
            print(name, dict(totals), "últimos",last)
        else:
            print(name,"sin actividad de grabación observada. Otras etapas",stages.most_common(6))
    for cid in CAMERAS:
        print("\n", CAMERAS[cid], "hora de recepción CR")
        groups = []
        for t,c,s,x,level,msg in by_camera[cid]:
            if s == "visual-event":
                labels = x.get("categories") or msg.partition("Camera.UI visual event: ")[2].split(",")
                if isinstance(labels,str): labels = labels.split(",")
                if not isinstance(labels,list): labels = []
                categories = sorted({str(k).strip() for k in labels} & {"person","animal","vehicle","package"})
                value = str(x.get("eventType","?"))+" "+(",".join(categories) or "?")
            elif s == "buffer-activity":
                value = {1:"SHOULD_RECORD",2:"SHOULD_NOT_RECORD"}.get(x.get("activity"),"?")
            elif s in ("motion-state","hds-stream-start","hds-stream-end","buffer-upload","clip-uploaded","motion-event-stale-release","recording-active","accessory-published","media-init",
                       "motion-aggregate-ignored","motion-stale-held","motion-stale-rearmed","h264-producer-stall","host-motion-stale-release","h264-stalled-on-request","hds-source-ready",
                       "hds-stream-closed","hds-stream-acknowledged","session-retry-scheduled","audio-input-fallback") or level=="ERROR":
                value = " ".join(k+"="+str(x[k]) for k in ("active","hostSensorActive","activeEvents","emittedFragments","command","pluginVersion","videoCodec","width","height","streamId","emittedBytes","finalized","aborted","reason","gapMs","idleMs","uptimeMs","ring","established","triggerCount","signatureChanged","movingOrStart") if k in x)
            else: continue
            if groups and s in ("visual-event","buffer-activity") and groups[-1][2:4]==[s,value] and (t-groups[-1][1]).total_seconds()<10:
                groups[-1][1]=t
                groups[-1][4]+=1
            else:
                groups.append([t,t,s,value,1])
        if not groups: print("Sin eventos recuperados")
        for first,end,stage,value,n in groups:
            print(stamp(first),stage,value,("x%d hasta %s"%(n,stamp(end)) if n>1 else ""))
    sys.exit(0)
stats=collections.defaultdict(collections.Counter)
last={}
timeline=collections.defaultdict(lambda:collections.deque(maxlen=45))
versions={}
for t,c,s,x,level,msg in rows:
    if s=="startup":
        print(stamp(t),"inicio")
    if c not in CAMERAS: continue
    if s=="accessory-published" and x.get("pluginVersion"):
        versions[c]=x["pluginVersion"]
    name=CAMERAS[c]
    key=(name,stamp(t)[:13],versions.get(c,"?"))
    a=stats[key]
    if s=="visual-event":
        a["vis."+str(x.get("eventType","?"))]+=1
        if x.get("eventType") not in ("segment-start","segment-end"): continue
    if s=="buffer-activity":
        activity = {1:"SHOULD_RECORD",2:"SHOULD_NOT_RECORD"}.get(x.get("activity"),"unknown")
        a[activity]+=1
        continue
    if s=="motion-state": a["ON" if x.get("active") else "OFF"]+=1
    if s=="buffer-upload": a["cmd"+str(x.get("command"))]+=1
    if s=="hds-stream-end":
        a["frag"]+=int(x.get("emittedFragments") or 0)
        if x.get("emittedFragments")==0: a["sinVideo"]+=1
    if level=="ERROR": a["err."+s]+=1
    if s in ("clip-uploaded","clip-start","hds-stream-start","hds-stream-end","media-init","audio-input-fallback","motion-event-stale-release","host-motion-stale-release","fragment-rejected","hds-source-ready"):
        a[s]+=1
    if s=="clip-uploaded": last[name]=stamp(t)
    if s=="paired-source-mode-change-deferred":
        print(name,stamp(t),s,x.get("previousMode"),x.get("nextMode"))
    if (level=="ERROR" or s in ("motion-state","visual-event","hds-stream-start","hds-stream-end","buffer-upload","clip-start","clip-uploaded","hds-source-ready","media-init","recording-active","publishing-point","client-certificate")):
        fields=" ".join(k+"="+str(x[k]) for k in ("eventType","active","hostSensorActive","activeEvents","command","emittedFragments","emittedBytes","finalized","aborted","installed","configured") if k in x)
        timeline[name].append((stamp(t),s,fields))
for name in CAMERAS.values():
    print("\n",name,"última subida observada "+last.get(name,"—") if "HEVC" in name else "HDS")
    for (n,h,v),a in sorted(stats.items()):
        if n==name and a: print(h,v,dict(a))
    for entry in timeline[name]: print(*entry)
