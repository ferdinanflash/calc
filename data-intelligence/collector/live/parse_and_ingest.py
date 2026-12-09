#!/usr/bin/env python3
"""Parse filtered WoS PCAP locally and optionally ingest sanitized observations."""
from __future__ import annotations
import argparse, getpass, hashlib, json, os, re, socket, struct, subprocess, sys, urllib.error, urllib.request
from pathlib import Path
import msgpack

VERSION = "1.5.0"
EDGE_URL = "https://pwqkpeykjyujhnreleax.supabase.co/functions/v1/wos-intelligence-ingest"
BATTLE_KEYS = ["battle_type","battlefield_id","result","side","atk_uid","def_uid","atk_kid","def_kid","atk_nickName","def_nickName","atk_abbr","def_abbr"]
MAGICS = {b"\xd4\xc3\xb2\xa1":"<",b"\xa1\xb2\xc3\xd4":">",b"\x4d\x3c\xb2\xa1":"<",b"\xa1\xb2\x3c\x4d":">"}

def parse_packet(packet, linktype):
    off=0
    if linktype==1:
        if len(packet)<14: return None
        et=struct.unpack_from(">H",packet,12)[0]; off=14
        while et in (0x8100,0x88A8,0x9100):
            if len(packet)<off+4: return None
            et=struct.unpack_from(">H",packet,off+2)[0]; off+=4
        if et!=0x0800: return None
    elif linktype!=101: return None
    if len(packet)<off+20 or packet[off]>>4!=4: return None
    ihl=(packet[off]&15)*4
    if ihl<20 or len(packet)<off+ihl+20 or packet[off+9]!=6: return None
    total=struct.unpack_from(">H",packet,off+2)[0]
    ip_end=min(len(packet),off+total) if total>=ihl else len(packet)
    tcp=off+ihl
    if ip_end<tcp+20: return None
    sp,dp,seq=struct.unpack_from(">HHI",packet,tcp)
    thl=(packet[tcp+12]>>4)*4; po=tcp+thl
    if thl<20 or po>ip_end: return None
    return socket.inet_ntoa(packet[off+12:off+16]),sp,socket.inet_ntoa(packet[off+16:off+20]),dp,seq,packet[po:ip_end]

def read_pcap(path):
    data=path.read_bytes()
    if len(data)<24: raise ValueError("PCAP file is too short")
    endian=MAGICS.get(data[:4])
    if endian is None:
        if data[:4]==b"\x0a\x0d\x0d\x0a": raise ValueError("PCAPNG is unsupported; export classic PCAP")
        raise ValueError("Unsupported PCAP magic")
    _,_,_,_,snap,link=struct.unpack(endian+"HHIIII",data[4:24])
    if not 0<snap<=16*1024*1024: raise ValueError("Invalid PCAP snaplen")
    flows={}; packets=target_packets=target_bytes=0; off=24
    while off+16<=len(data):
        _,_,incl,_=struct.unpack_from(endian+"IIII",data,off); off+=16
        if incl>snap or incl>len(data)-off: raise ValueError("Truncated or oversized packet")
        packet=data[off:off+incl]; off+=incl; packets+=1
        x=parse_packet(packet,link)
        if not x: continue
        sip,sp,dip,dp,seq,payload=x
        if sp!=30101 and dp!=30101: continue
        target_packets+=1; target_bytes+=len(payload)
        flow_key=(sip,sp,dip,dp)
        flows.setdefault(flow_key,[])
        if sp==30101 and payload: flows[flow_key].append((seq,payload))
    return data,packets,target_packets,target_bytes,flows

def reassemble(parts):
    parts.sort(key=lambda x:x[0]); out=[]; end=None
    for seq,b in parts:
        if not b: continue
        if end is None: out.append(b); end=seq+len(b)
        elif seq+len(b)<=end: continue
        elif seq<=end:
            tail=b[end-seq:]
            if tail: out.append(tail); end+=len(tail)
        else: out.extend((b"\0",b)); end=seq+len(b)
    return b"".join(out)

def make_record_fingerprint(record):
    # Stable event identity excludes mutable nicknames and alliance labels.
    fields = ("battlefield_id","battle_type","result","side",
              "attacker_state_id","attacker_uid","defender_state_id","defender_uid")
    identity = "|".join("~" if record.get(k) is None else str(record.get(k)) for k in fields)
    return hashlib.sha256(identity.encode("utf-8")).hexdigest()[:32], identity


def flatten_safe(obj, prefix="", depth=0):
    out = {}
    if not isinstance(obj, dict) or depth > 4:
        return out
    for k, v in obj.items():
        if not isinstance(k, str) or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,63}", k):
            continue
        if re.search(r"(token|auth|password|passwd|secret|cookie|credential|chat|message|session|ticket|signature|sign|private|phone|email)", k, re.I):
            continue
        path = prefix + "." + k if prefix else k
        if isinstance(v, dict):
            out.update(flatten_safe(v, path, depth + 1))
        elif v is None or isinstance(v, (bool, int, float)):
            out[path] = v
        elif isinstance(v, str):
            out[path] = v[:160]
        elif isinstance(v, list):
            out[path] = [x[:96] if isinstance(x, str) else x for x in v[:50] if x is None or isinstance(x, (str, int, float, bool))]
    return out


def pick_int(fields, aliases):
    for key, value in fields.items():
        leaf = re.sub(r"[^a-z0-9]", "", key.lower().split(".")[-1])
        if leaf in aliases and isinstance(value, int) and not isinstance(value, bool) and value >= 0:
            return value, key
    return None, None


def scan(stream):
    records=[]; seen=set(); maps=[]; map_seen=set(); objects=[]; object_seen=set(); player_profiles=[]; alliance_profiles=[]
    counts={k:stream.count(k.encode()) for k in BATTLE_KEYS}
    key_counts={}; shape_counts={}; scanned=0
    sensitive_key=re.compile(r"(token|auth|password|passwd|secret|cookie|credential|chat|message|session|ticket|signature|sign|private|phone|email)",re.I)
    key_pattern=re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
    for off,marker in enumerate(stream):
        if not ((marker&0xF0)==0x80 or marker in (0xDE,0xDF)): continue
        scanned+=1
        if scanned>25000: break
        try:
            up=msgpack.Unpacker(raw=False,strict_map_key=False,max_buffer_size=2000000); up.feed(stream[off:]); obj=up.unpack()
            if not isinstance(obj,dict): continue
            safe_keys=sorted(k for k in obj.keys() if isinstance(k,str) and key_pattern.fullmatch(k) and not sensitive_key.search(k))
            for key in safe_keys:
                key_counts[key]=key_counts.get(key,0)+1
            if safe_keys:
                shape="|".join(safe_keys)
                shape_counts[shape]=shape_counts.get(shape,0)+1
            uid=obj.get("uid"); nick=obj.get("nickName")
            markers = {"uid", "player", "from_uid", "mapobj_type", "build_type", "target_type", "targetid", "battlefield_id", "abbr", "nickName"}
            if markers.intersection(obj.keys()):
                fields = flatten_safe(obj)
                fingerprint = hashlib.sha256(json.dumps(fields, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
                if fields and fingerprint not in object_seen and len(objects) < 2000:
                    object_seen.add(fingerprint)
                    objects.append({"source_offset": off, "field_values": fields})
                uid_value, uid_field = pick_int(fields, {"uid", "playeruid"})
                state_value, state_field = pick_int(fields, {"kid", "stateid"})
                rank, rank_field = pick_int(fields, {"playerrank", "rank"})
                hero_power, hero_field = pick_int(fields, {"heropower"})
                total_hero_power, total_hero_field = pick_int(fields, {"totalheropower", "heropowertotal"})
                furnace, furnace_field = pick_int(fields, {"furnacelevel", "furnacelv", "furnacelevelnum"})
                if uid_value and state_value and any(v is not None for v in (rank, hero_power, total_hero_power, furnace)):
                    player_profiles.append({"state_id": state_value, "player_uid": uid_value, "player_rank": rank, "hero_power": hero_power, "total_hero_power": total_hero_power, "furnace_level": furnace, "source_field_names": [x.split(".")[-1] for x in (rank_field, hero_field, total_hero_field, furnace_field) if x], "source_offset": off})
                alliance_tag = next((v for k, v in fields.items() if k.lower().split(".")[-1] in ("abbr", "alliance_tag", "alliancetag") and isinstance(v, str) and 0 < len(v) <= 24), None)
                alliance_power, alliance_power_field = pick_int(fields, {"alliancepower", "totalalliancepower"})
                alliance_rank, alliance_rank_field = pick_int(fields, {"alliancerank"})
                if state_value and alliance_tag and (alliance_power is not None or alliance_rank is not None):
                    alliance_profiles.append({"state_id": state_value, "alliance_tag": alliance_tag, "alliance_rank": alliance_rank, "alliance_power": alliance_power, "source_field_names": [x.split(".")[-1] for x in (alliance_rank_field, alliance_power_field) if x], "source_offset": off})
            if obj.get("mapobj_type")==1 and isinstance(uid,int) and uid>0 and isinstance(nick,str) and len(nick)<=96:
                fp=(uid,nick)
                if fp not in map_seen:
                    map_seen.add(fp); maps.append({"player_uid":uid,"state_id":None,"nickname":nick,"alliance_tag":obj.get("abbr") if isinstance(obj.get("abbr"),str) else None,"evidence_type":"map_object","source_offset":off})
            coverage=[k for k in BATTLE_KEYS if k in obj]
            if len(coverage)<6 or "battle_type" not in obj or "result" not in obj or not ("atk_uid" in obj or "def_uid" in obj): continue
            def safe(v): return v if v is None or isinstance(v,(str,int,float,bool)) else None
            r={"battlefield_id":safe(obj.get("battlefield_id")),"battle_type":safe(obj.get("battle_type")),"result":safe(obj.get("result")),"side":safe(obj.get("side")),"attacker_uid":safe(obj.get("atk_uid")),"defender_uid":safe(obj.get("def_uid")),"attacker_state_id":safe(obj.get("atk_kid")),"defender_state_id":safe(obj.get("def_kid")),"attacker_nickname":safe(obj.get("atk_nickName")),"defender_nickname":safe(obj.get("def_nickName")),"attacker_alliance":safe(obj.get("atk_abbr")),"defender_alliance":safe(obj.get("def_abbr")),"field_coverage":coverage,"source_offset":off}
            r["record_fingerprint"], fp = make_record_fingerprint(r)
            if fp not in seen: seen.add(fp); records.append(r)
        except Exception: continue
    key_counts=dict(sorted(key_counts.items(), key=lambda item:(-item[1],item[0]))[:250])
    shape_counts=dict(sorted(shape_counts.items(), key=lambda item:(-item[1],item[0]))[:80])
    return records,maps,counts,scanned,key_counts,shape_counts,objects,player_profiles,alliance_profiles

def make_entities(records,maps):
    players={}; alliances={}
    def addp(uid,state,nick,tag,evidence,off):
        if isinstance(uid,int) and uid>0: players.setdefault((state,uid,nick or "",tag or ""),{"player_uid":uid,"state_id":state,"nickname":nick,"alliance_tag":tag,"evidence_type":evidence,"source_offset":off})
    def adda(state,tag,off):
        if isinstance(state,int) and isinstance(tag,str) and tag: alliances.setdefault((state,tag),{"state_id":state,"alliance_tag":tag,"evidence_type":"battle_participant","source_offset":off})
    for r in records:
        addp(r["attacker_uid"],r["attacker_state_id"],r["attacker_nickname"],r["attacker_alliance"],"battle_participant",r["source_offset"])
        addp(r["defender_uid"],r["defender_state_id"],r["defender_nickname"],r["defender_alliance"],"battle_participant",r["source_offset"])
        adda(r["attacker_state_id"],r["attacker_alliance"],r["source_offset"]); adda(r["defender_state_id"],r["defender_alliance"],r["source_offset"])
    for p in maps: addp(p["player_uid"],p["state_id"],p["nickname"],p["alliance_tag"],p["evidence_type"],p["source_offset"])
    return list(players.values()),list(alliances.values())

def analyze(path):
    raw,packets,tp,tb,flows=read_pcap(path); records=[]; maps=[]; objects=[]; player_profiles=[]; alliance_profiles=[]; counts={}; key_counts={}; shape_counts={}; mpflows=scanned=server_bytes=0
    for parts in flows.values():
        stream=reassemble(parts)
        if not stream: continue
        server_bytes+=len(stream); rec,mp,cnt,n,keys,shapes,objs,profiles,alliance_snaps=scan(stream)
        player_profiles.extend(profiles); alliance_profiles.extend(alliance_snaps)
        objects.extend(objs)
        for k,v in keys.items(): key_counts[k]=key_counts.get(k,0)+v
        for k,v in shapes.items(): shape_counts[k]=shape_counts.get(k,0)+v
        if rec: mpflows+=1
        records.extend(rec); maps.extend(mp); scanned+=n
        for k,v in cnt.items(): counts[k]=counts.get(k,0)+v
    players,alliances=make_entities(records,maps)
    return {"fileName":path.name,"fileSize":len(raw),"fileSha256":hashlib.sha256(raw).hexdigest(),"packets":packets,"tcpFlowCount":len(flows),"targetPackets":tp,"port30101PayloadBytes":tb,"port30101ServerPayloadBytes":server_bytes,"port13321PayloadBytes":0,"candidateRecordCount":len(records),"msgpackFlows":mpflows,"scannedOffsets":scanned,"fieldCounts":counts,"safeMessagePackKeyCounts":dict(sorted(key_counts.items(), key=lambda item:(-item[1],item[0]))[:250]),"safeMessagePackMapShapes":dict(sorted(shape_counts.items(), key=lambda item:(-item[1],item[0]))[:80]),"records":records,"playerObservations":players,"allianceObservations":alliances,"playerProfileObservations":player_profiles,"allianceProfileObservations":alliance_profiles,"gameObjectObservations":objects,"parserVersion":VERSION}

def load_saved_dpapi_token():
    """Load the current Windows user's DPAPI-protected ingestion credential."""
    if os.name != "nt":
        return ""
    appdata = os.environ.get("APPDATA")
    if not appdata:
        return ""
    credential = Path(appdata) / "State3475WoS" / "service-role.dpapi"
    if not credential.is_file():
        return ""
    ps = r"""
$ErrorActionPreference = 'Stop'
$encrypted = Get-Content -LiteralPath $env:WOS_DPAPI_FILE -Raw
$secure = ConvertTo-SecureString -String $encrypted
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
"""
    env = os.environ.copy()
    env["WOS_DPAPI_FILE"] = str(credential)
    result = subprocess.run(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", ps],
        capture_output=True, text=True, env=env, check=True,
    )
    return result.stdout.strip()


def main():
    ap=argparse.ArgumentParser(description=__doc__); ap.add_argument("--pcap",required=True,type=Path); ap.add_argument("--json-out",type=Path); ap.add_argument("--no-ingest",action="store_true"); args=ap.parse_args()
    if not args.pcap.is_file(): ap.error("PCAP file does not exist")
    cap=analyze(args.pcap); payload={"product":"State 3475 WoS Data Intelligence","parserVersion":VERSION,"generatedAt":__import__("datetime").datetime.now(__import__("datetime").timezone.utc).isoformat(),"privacy":{"rawPacketsStored":False,"fpnnPort13321Decoded":False,"chatOrAuthExported":False},"captures":[cap]}
    out=args.json_out or args.pcap.with_suffix(".analysis.json"); out.write_text(json.dumps(payload,ensure_ascii=False,indent=2),encoding="utf-8")
    print("Packets:",cap["packets"],"| candidate records:",cap["candidateRecordCount"],"| players:",len(cap["playerObservations"]),"| alliances:",len(cap["allianceObservations"])); print("Sanitized JSON:",out); print("Raw PCAP stays local; port 13321 is never decoded.")
    if not args.no_ingest:
        token=os.environ.get("WOS_SERVICE_ROLE_JWT","").strip() or load_saved_dpapi_token() or getpass.getpass("Supabase service-role JWT (hidden input): ").strip()
        if not token: raise RuntimeError("No JWT supplied; JSON saved but not uploaded.")
        ingest_payload = json.loads(json.dumps(payload))
        for capture in ingest_payload["captures"]:
            capture.pop("gameObjectObservations", None)
        body=json.dumps(ingest_payload,ensure_ascii=False,separators=(",",":")).encode()
        if len(body)>4_800_000:
            raise RuntimeError("Sanitized payload exceeds the safe ingestion limit; shorten the capture session and retry.")
        req=urllib.request.Request(EDGE_URL,data=body,method="POST",headers={"Authorization":"Bearer "+token,"apikey":token,"Content-Type":"application/json","Accept":"application/json"})
        try:
            with urllib.request.urlopen(req,timeout=90) as response: print(json.dumps(json.loads(response.read().decode()),ensure_ascii=False,indent=2))
        except urllib.error.HTTPError as exc: raise RuntimeError(f"Ingestion HTTP {exc.code}: {exc.read().decode(errors='replace')}") from exc

if __name__=="__main__":
    try: main()
    except KeyboardInterrupt: sys.exit(130)
    except Exception as exc: print("ERROR:",exc,file=sys.stderr); sys.exit(1)
