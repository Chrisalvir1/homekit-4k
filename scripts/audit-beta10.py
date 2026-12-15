#!/usr/bin/env python3
"""Read Camera.UI logs without changing production files."""
import gzip, sys, datetime as dt
import collections
import glob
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
target = "0.8.4-beta.10"
version = json.load(open(pkg))["version"]
print("Paquete instalado:", version)
if version != target:
    sys.exit("Versión distinta de beta.10. Revisar instalación.")
utc = dt.timezone.utc
now = dt.datetime.now(utc)
floor = now - dt.timedelta(hours=6)
rows = []
decoder = json.JSONDecoder()
bad = 0
paths = sorted(glob.glob(base + "/volume/camera.ui.log*"), key=os.path.getmtime)
for path in paths:
    if os.path.getmtime(path) < floor.timestamp():
        continue
    try:
        with (gzip.open if path.endswith(".gz") else open)(path, "rt", errors="replace") as f:
            for line in f:
                if "[HOMEKIT 4K" not in line:
                    continue
                try:
                    d = decoder.raw_decode(line[line.index("{"):])[0]
                    t = dt.datetime.fromisoformat(d["timestamp"].replace("Z","+00:00"))
                    if not floor <= t <= now:
                        continue
                    rows.append((t,str(d.get("cameraId") or "")[:8],d.get("stage",""),d.get("details") or {},d.get("severity"),str(d.get("message",""))))
                except (ValueError,KeyError,TypeError,AttributeError):
                    bad += 1
    except (OSError,EOFError):
        print("Rotación ilegible:",os.path.basename(path))
rows.sort(key=lambda r:r[0])
markers = [(t,x["pluginVersion"]) for t,c,s,x,*_ in rows if s=="accessory-published" and x.get("pluginVersion")]
if markers and markers[-1][1] != target:
    sys.exit("Última versión observada distinta: "+str(markers[-1]))
previous = max([floor]+[t for t,v in markers if v!=target])
start = next((t for t,v in markers if v==target and t>previous),None)
if not start:
    start = max(floor,dt.datetime.fromtimestamp(os.stat(pkg).st_ctime,utc))
    print("SIN MARCADOR DE VERSIÓN. Ventana estimada por cambio de paquete, puede mezclar versiones.")
else:
    print("Versión observada en accessory-published. Se excluye el arranque anterior a esa marca.")
rows = [r for r in rows if r[0]>=start]
def stamp(t):
    return t.astimezone(dt.timezone(dt.timedelta(hours=-6))).strftime("%d/%m %H:%M:%S")
print("Costa Rica",stamp(start),"a",stamp(now),"registros",len(rows),"ilegibles",bad)
stats = collections.defaultdict(collections.Counter)
recent = collections.defaultdict(lambda:collections.deque(maxlen=14))
errors = collections.defaultdict(dict)
opened=set()
peak=0
for t,c,s,x,level,msg in rows:
    if s=="startup":
        print("Plugin listo",stamp(t))
    if c not in CAMERAS:
        if level=="ERROR" and not c:
            stats["GLOBAL"][s]+=1
        continue
    a=stats[c]
    if "Repeated diagnostic" in msg:
        a["resúmenes"]+=1
        continue
    a[s]+=1
    detail=""
    if s=="visual-event":
        a["vis."+str(x.get("eventType","?"))]+=1
        continue
    if s=="motion-state":
        a["ON" if x.get("active") else "OFF"]+=1
        detail="activo=%s sensor=%s eventos=%s"%(x.get("active"),x.get("hostSensorActive"),x.get("activeEvents"))
    elif s=="hds-stream-start":
        opened.add((c,x.get("streamId")))
        peak=max(peak,len(opened))
    elif s=="hds-stream-end":
        opened.discard((c,x.get("streamId")))
        n=x.get("emittedFragments")
        if isinstance(n,int):
            a["conVideo" if n else "sinVideo"]+=1
            a["fragmentos"]+=n
        detail="frag=%s bytes=%s final=%s abort=%s"%(n,x.get("emittedBytes"),x.get("finalized"),x.get("aborted"))
    elif s=="buffer-upload":
        a["cmd"+str(x.get("command"))]+=1
        detail=str(x.get("command"))
    elif s=="hds-stream-closed":
        detail="reason="+str(x.get("reason"))
    if level in ("ERROR","WARN"):
        a[level]+=1
        safe=re.sub(r"(?i)\w+://\S+|\S*(?:password|token|secret|authorization)\S*.*","[oculto]",msg)
        errors[c][s]=stamp(t)+" "+safe[:140]
    if detail or level=="ERROR" or s in ("clip-uploaded","hds-source-ready","first-fragment","hds-stream-start","media-init","cmaf-retry-scheduled","session-retry-scheduled","audio-input-fallback","motion-event-stale-release","host-motion-stale-release"):
        recent[c].append(stamp(t)+" "+s+" "+detail)
print("Pico HDS estimado",peak,"sin cierre observado",sorted(c for c,i in opened),"errores globales",dict(stats["GLOBAL"]))
keys="accessory-published visual-event ON OFF motion-event-stale-release host-motion-stale-release hds-source-ready hds-stream-start hds-stream-end conVideo sinVideo fragmentos buffer-activity cmd1 cmd3 clip-start clip-uploaded audio-input-fallback session-retry-scheduled cmaf-retry-scheduled media-init fragment-rejected fragment-skipped ERROR WARN resúmenes".split()
for c,name in CAMERAS.items():
    a=stats[c]
    print("\n==",name,c,"==")
    print(" ".join(k+"="+str(a[k]) for k in keys+sorted(k for k in a if k.startswith("vis.")) if a[k]) or "Sin señales relevantes")
    for s,e in errors[c].items():
        print("!",s,e)
    for line in recent[c]:
        print(line)
