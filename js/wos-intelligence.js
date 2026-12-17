/* State 3475 — WoS Data Intelligence / local PCAP analyzer
 * v1.0.0 — classic PCAP (raw IPv4/Ethernet), TCP reassembly, MessagePack evidence scan.
 * Privacy: inspect only server->client TCP/30101. Never decode port 13321 (FPNN auth/chat).
 */
(function () {
  "use strict";

  var VERSION = "1.3.0";
  var SUPABASE_REST = "https://pwqkpeykjyujhnreleax.supabase.co/rest/v1";
  var SUPABASE_PUBLIC_KEY = "sb_publishable_5A9V83suqFzGiozuwEm5FA_yjk86Jbz";
  var publicPlayers = [], publicPlayerAlliances = [], publicAlliances = [];
  var BATTLE_KEYS = [
    "battle_type", "battlefield_id", "result", "side",
    "atk_uid", "def_uid", "atk_kid", "def_kid",
    "atk_nickName", "def_nickName", "atk_abbr", "def_abbr"
  ];
  var FILE_INPUT_ID = "wdiFiles";
  var latestResult = null;
  var wdiAuthToken = null;

  function u16(v, o, le) { return le ? v.getUint16(o, true) : v.getUint16(o, false); }
  function u32(v, o, le) { return le ? v.getUint32(o, true) : v.getUint32(o, false); }
  function readBytes(b, o, n) {
    if (o < 0 || n < 0 || o + n > b.length) throw new Error("Truncated MessagePack value");
    return b.subarray(o, o + n);
  }
  function decodeMsgPack(b, start, depth) {
    depth = depth || 0;
    if (depth > 20 || start >= b.length) throw new Error("MessagePack depth/bounds");
    var p = start, t = b[p++], n, i, key, value, arr, obj, len, dv;
    function need(x) { if (p + x > b.length) throw new Error("Truncated MessagePack value"); }
    function str(x) {
      need(x);
      var out = new TextDecoder("utf-8", { fatal: false }).decode(b.subarray(p, p + x));
      p += x; return out;
    }
    function bin(x) { need(x); var out = b.subarray(p, p + x); p += x; return out; }
    function numberBytes(x, signed) {
      need(x); dv = new DataView(b.buffer, b.byteOffset + p, x); p += x;
      if (x === 1) return signed ? dv.getInt8(0) : dv.getUint8(0);
      if (x === 2) return signed ? dv.getInt16(0, false) : dv.getUint16(0, false);
      if (x === 4) return signed ? dv.getInt32(0, false) : dv.getUint32(0, false);
      if (x === 8) {
        var big = signed ? dv.getBigInt64(0, false) : dv.getBigUint64(0, false);
        return Number(big);
      }
      throw new Error("Unsupported integer width");
    }
    function array(count) {
      if (count > 4096) throw new Error("Array limit");
      arr = [];
      for (i = 0; i < count; i++) { var a = decodeMsgPack(b, p, depth + 1); arr.push(a.value); p = a.offset; }
      return arr;
    }
    function map(count) {
      if (count > 4096) throw new Error("Map limit");
      obj = Object.create(null);
      for (i = 0; i < count; i++) {
        var k = decodeMsgPack(b, p, depth + 1); p = k.offset;
        var v = decodeMsgPack(b, p, depth + 1); p = v.offset;
        key = typeof k.value === "string" ? k.value : String(k.value);
        obj[key] = v.value;
      }
      return obj;
    }
    if (t <= 0x7f) value = t;
    else if (t >= 0xe0) value = t - 256;
    else if ((t & 0xf0) === 0x80) value = map(t & 15);
    else if ((t & 0xf0) === 0x90) value = array(t & 15);
    else if ((t & 0xe0) === 0xa0) value = str(t & 31);
    else {
      switch (t) {
        case 0xc0: value = null; break;
        case 0xc2: value = false; break;
        case 0xc3: value = true; break;
        case 0xca:
          need(4); dv = new DataView(b.buffer, b.byteOffset + p, 4); value = dv.getFloat32(0, false); p += 4; break;
        case 0xcb:
          need(8); dv = new DataView(b.buffer, b.byteOffset + p, 8); value = dv.getFloat64(0, false); p += 8; break;
        case 0xcc: value = numberBytes(1, false); break;
        case 0xcd: value = numberBytes(2, false); break;
        case 0xce: value = numberBytes(4, false); break;
        case 0xcf: value = numberBytes(8, false); break;
        case 0xd0: value = numberBytes(1, true); break;
        case 0xd1: value = numberBytes(2, true); break;
        case 0xd2: value = numberBytes(4, true); break;
        case 0xd3: value = numberBytes(8, true); break;
        case 0xc4: need(1); n = b[p++]; value = bin(n); break;
        case 0xc5: need(2); n = u16(new DataView(b.buffer, b.byteOffset + p, 2), 0, false); p += 2; value = bin(n); break;
        case 0xc6: need(4); n = u32(new DataView(b.buffer, b.byteOffset + p, 4), 0, false); p += 4; value = bin(n); break;
        case 0xd9: need(1); n = b[p++]; value = str(n); break;
        case 0xda: need(2); n = u16(new DataView(b.buffer, b.byteOffset + p, 2), 0, false); p += 2; value = str(n); break;
        case 0xdb: need(4); n = u32(new DataView(b.buffer, b.byteOffset + p, 4), 0, false); p += 4; if (n > 200000) throw new Error("String limit"); value = str(n); break;
        case 0xdc: need(2); n = u16(new DataView(b.buffer, b.byteOffset + p, 2), 0, false); p += 2; value = array(n); break;
        case 0xdd: need(4); n = u32(new DataView(b.buffer, b.byteOffset + p, 4), 0, false); p += 4; value = array(n); break;
        case 0xde: need(2); n = u16(new DataView(b.buffer, b.byteOffset + p, 2), 0, false); p += 2; value = map(n); break;
        case 0xdf: need(4); n = u32(new DataView(b.buffer, b.byteOffset + p, 4), 0, false); p += 4; value = map(n); break;
        case 0xc7: case 0xc8: case 0xc9:
          if (t === 0xc7) { need(2); n = b[p++]; p++; }
          else if (t === 0xc8) { need(3); n = u16(new DataView(b.buffer, b.byteOffset + p, 2), 0, false); p += 3; }
          else { need(5); n = u32(new DataView(b.buffer, b.byteOffset + p, 4), 0, false); p += 5; }
          need(n); p += n; value = null; break;
        case 0xd4: case 0xd5: case 0xd6: case 0xd7: case 0xd8:
          n = 1 << (t - 0xd4); need(1 + n); p += 1 + n; value = null; break;
        default: throw new Error("Unsupported MessagePack marker");
      }
    }
    return { value: value, offset: p };
  }

  function readPcap(buffer) {
    var b=new Uint8Array(buffer),v=new DataView(buffer);
    if(b.length<24) throw new Error("File terlalu pendek untuk PCAP/PCAPNG.");
    var packets=[],off=0,format="pcap",packetCount=0;
    var magic=Array.prototype.slice.call(b,0,4).map(function(x){return x.toString(16).padStart(2,"0");}).join("");
    var classic=["d4c3b2a1","a1b2c3d4","4d3cb2a1","a1b23c4d"];
    if(classic.indexOf(magic)>=0){
      var le=magic==="d4c3b2a1"||magic==="4d3cb2a1",linkType=u32(v,20,le);off=24;
      while(off+16<=b.length){
        var incl=u32(v,off+8,le);off+=16;
        if(incl>b.length-off) throw new Error("Paket PCAP terpotong; file tidak lengkap.");
        packets.push({data:b.subarray(off,off+incl),linkType:linkType});off+=incl;
      }
    }else if(magic==="0a0d0d0a"){
      format="pcapng";var interfaces=[],sectionLE=true,sections=0;
      while(off+12<=b.length){
        var isSection=b[off]===0x0a&&b[off+1]===0x0d&&b[off+2]===0x0d&&b[off+3]===0x0a;
        if(isSection){
          if(off+28>b.length) throw new Error("PCAPNG Section Header terpotong.");
          var bom=[b[off+8],b[off+9],b[off+10],b[off+11]].map(function(x){return x.toString(16).padStart(2,"0");}).join("");
          if(bom==="4d3c2b1a") sectionLE=true; else if(bom==="1a2b3c4d") sectionLE=false; else throw new Error("Byte-order magic PCAPNG tidak valid.");
          sections++;interfaces=[];
        }
        var view=new DataView(buffer,off,b.length-off);
        var type=isSection?0x0a0d0d0a:u32(view,0,sectionLE),blockLen=u32(view,4,sectionLE);
        if(blockLen<12||(blockLen&3)!==0||blockLen>b.length-off) throw new Error("Panjang blok PCAPNG tidak valid atau terpotong.");
        if(u32(view,blockLen-4,sectionLE)!==blockLen) throw new Error("Panjang blok PCAPNG tidak cocok.");
        if(type===1){
          if(blockLen<20) throw new Error("Interface Description Block tidak lengkap.");
          interfaces.push({linkType:u16(view,8,sectionLE)});
        }else if(type===6||type===2){
          if(blockLen<32) throw new Error("Packet Block PCAPNG tidak lengkap.");
          var iface=type===6?u32(view,8,sectionLE):u16(view,8,sectionLE);
          var capLen=u32(view,20,sectionLE);
          if(!interfaces[iface]||capLen>blockLen-32) throw new Error("Referensi interface atau panjang paket PCAPNG tidak valid.");
          packets.push({data:b.subarray(off+28,off+28+capLen),linkType:interfaces[iface].linkType});
        }
        off+=blockLen;
      }
      if(!sections) throw new Error("PCAPNG tidak memiliki Section Header yang valid.");
    }else throw new Error("Format tidak dikenali. Gunakan PCAP atau PCAPNG dari PCAPdroid.");
    var flows=Object.create(null),port30101Bytes=0,port13321Bytes=0,targetPackets=0;
    packets.forEach(function(item){
      var pkt=item.data,linkType=item.linkType;packetCount++;
      var ipOff=linkType===101?0:(linkType===1?14:-1);
      if(ipOff<0||pkt.length<ipOff+20)return;
      if(linkType===1){
        var ether=(pkt[12]<<8)|pkt[13];
        while((ether===0x8100||ether===0x88a8||ether===0x9100)&&ipOff+4<pkt.length){ether=(pkt[ipOff+2]<<8)|pkt[ipOff+3];ipOff+=4;}
        if(ether!==0x0800)return;
      }
      if((pkt[ipOff]>>4)!==4)return;
      var ihl=(pkt[ipOff]&15)*4;
      if(pkt[ipOff+9]!==6||ihl<20||pkt.length<ipOff+ihl+20)return;
      var tcpOff=ipOff+ihl,srcPort=(pkt[tcpOff]<<8)|pkt[tcpOff+1],dstPort=(pkt[tcpOff+2]<<8)|pkt[tcpOff+3];
      var seq=((pkt[tcpOff+4]*0x1000000)+(pkt[tcpOff+5]<<16)+(pkt[tcpOff+6]<<8)+pkt[tcpOff+7])>>>0;
      var tcpLen=(pkt[tcpOff+12]>>4)*4,payloadOff=tcpOff+tcpLen;if(payloadOff>pkt.length)return;
      var payload=pkt.subarray(payloadOff);
      var key=[pkt[ipOff+12],pkt[ipOff+13],pkt[ipOff+14],pkt[ipOff+15]].join(".")+":"+srcPort+">"+[pkt[ipOff+16],pkt[ipOff+17],pkt[ipOff+18],pkt[ipOff+19]].join(".")+":"+dstPort;
      if(!flows[key])flows[key]={key:key,srcPort:srcPort,dstPort:dstPort,segments:[]};
      if(srcPort===30101||dstPort===30101){targetPackets++;if(payload.length)port30101Bytes+=payload.length;if(payload.length&&srcPort===30101)flows[key].segments.push({seq:seq,data:payload});}
      else if(srcPort===13321||dstPort===13321){if(payload.length)port13321Bytes+=payload.length;/* FPNN/auth/chat payload intentionally not retained or inspected. */}
    });
    return {format:format,packets:packetCount,flows:flows,tcpFlowCount:Object.keys(flows).length,port30101Bytes:port30101Bytes,port13321Bytes:port13321Bytes,targetPackets:targetPackets};
  }

  function reassemble(segments) {
    segments.sort(function (a,b) { return a.seq - b.seq; });
    var chunks = [], end = null, total = 0;
    segments.forEach(function (s) {
      if (!s.data.length) return;
      var seq = s.seq, data = s.data;
      if (end === null) { chunks.push(data); end = seq + data.length; total += data.length; return; }
      if (seq + data.length <= end) return;
      if (seq <= end) {
        var tail = data.subarray(end - seq);
        if (tail.length) { chunks.push(tail); total += tail.length; end += tail.length; }
      } else {
        // A gap is not silently joined: keep a separator so parser won't cross missing bytes.
        chunks.push(new Uint8Array([0])); chunks.push(data); total += data.length + 1; end = seq + data.length;
      }
    });
    var out = new Uint8Array(total), pos = 0;
    chunks.forEach(function (c) { out.set(c, pos); pos += c.length; });
    return out;
  }

  // Observed signature from the two 11 Dec Foundry captures. Candidate values only:
  // little-endian uint16 values correlate with the screen figures supplied by the user.
  // This is not a verified server schema and cannot identify an opposing alliance.
  function scanFoundryScoreCandidates(stream,flowKey){
    var out=[],pattern=[0x4c,null,0xe9,0x16,0x54,0x06,0x03,0x20,0x54,0x05,0x0a,0x04,0x31,0x04,0x30,0xfe];
    for(var i=0;i<=stream.length-pattern.length;i++){
      var ok=true;for(var j=0;j<pattern.length;j++)if(pattern[j]!==null&&stream[i+j]!==pattern[j]){ok=false;break;}
      if(!ok)continue;
      out.push({evidence:"observed_foundry_score_signature",flow:flowKey,stream_offset:i,
        candidate_values:[stream[i+1]|(stream[i+2]<<8),stream[i+14]|(stream[i+15]<<8)],
        display_correlation:"user_supplied_two_capture_analysis",schema_status:"unconfirmed_binary_field_mapping"});
      i+=pattern.length-1;
    }return out;
  }

  function countBytes(haystack, needle) {
    var count = 0;
    if (!needle.length || needle.length > haystack.length) return count;
    for (var i = 0; i <= haystack.length - needle.length; i++) {
      if (haystack[i] !== needle[0]) continue;
      var match = true;
      for (var j = 1; j < needle.length; j++) {
        if (haystack[i + j] !== needle[j]) { match = false; break; }
      }
      if (match) { count++; i += needle.length - 1; }
    }
    return count;
  }
  function toSafeValue(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
    return null;
  }
  function scanBattleMaps(stream) {
    var records = [], seen = Object.create(null), fieldCounts = Object.create(null);
    var playerMapObservations = [], playerMapSeen = Object.create(null);
    BATTLE_KEYS.forEach(function (k) { fieldCounts[k] = countBytes(stream, new TextEncoder().encode(k)); });
    var checked = 0;
    for (var i = 0; i < stream.length; i++) {
      var marker = stream[i];
      if (!((marker & 0xf0) === 0x80 || marker === 0xde || marker === 0xdf)) continue;
      if (++checked > 25000) break;
      try {
        var decoded = decodeMsgPack(stream, i, 0), obj = decoded.value;
        if (!obj || Array.isArray(obj) || typeof obj !== "object") continue;
        var keys = Object.keys(obj), coverage = keys.filter(function (k) { return BATTLE_KEYS.indexOf(k) >= 0; });
        if (obj.mapobj_type === 1 && typeof obj.uid === "number" && obj.uid > 0 &&
            typeof obj.nickName === "string" && obj.nickName.length <= 96) {
          var mapFingerprint = [obj.uid, obj.nickName].join("|");
          if (!playerMapSeen[mapFingerprint]) {
            playerMapSeen[mapFingerprint] = true;
            playerMapObservations.push({
              player_uid: obj.uid, state_id: null, nickname: obj.nickName,
              alliance_tag: typeof obj.abbr === "string" ? obj.abbr : null,
              evidence_type: "map_object", source_offset: i
            });
          }
        }
        if (coverage.length < 6 || !("battle_type" in obj) || !("result" in obj)) continue;
        if (!("atk_uid" in obj || "def_uid" in obj)) continue;
        var record = {
          battlefield_id: toSafeValue(obj.battlefield_id),
          battle_type: toSafeValue(obj.battle_type),
          result: toSafeValue(obj.result),
          side: toSafeValue(obj.side),
          attacker_uid: toSafeValue(obj.atk_uid),
          defender_uid: toSafeValue(obj.def_uid),
          attacker_state_id: toSafeValue(obj.atk_kid),
          defender_state_id: toSafeValue(obj.def_kid),
          attacker_nickname: toSafeValue(obj.atk_nickName),
          defender_nickname: toSafeValue(obj.def_nickName),
          attacker_alliance: toSafeValue(obj.atk_abbr),
          defender_alliance: toSafeValue(obj.def_abbr),
          field_coverage: coverage,
          source_offset: i
        };
        var fingerprint = [record.battlefield_id,record.battle_type,record.result,record.side,
          record.attacker_uid,record.defender_uid,record.attacker_alliance,record.defender_alliance].join("|");
        if (!seen[fingerprint]) { seen[fingerprint] = true; records.push(record); }
      } catch (e) { /* Random binary offsets are expected during signature scanning. */ }
    }
    return { records:records, playerMapObservations:playerMapObservations,
      fieldCounts:fieldCounts, scannedOffsets:checked };
  }

  function buildEntityObservations(records, mapObjects) {
    var players = Object.create(null), alliances = Object.create(null);
    function addPlayer(uid, stateId, nickname, allianceTag, evidenceType, offset) {
      if (typeof uid !== "number" || uid <= 0) return;
      var fingerprint = [stateId, uid, nickname || "", allianceTag || ""].join("|");
      if (!players[fingerprint]) players[fingerprint] = {
        player_uid:uid, state_id:stateId, nickname:nickname,
        alliance_tag:allianceTag, evidence_type:evidenceType, source_offset:offset
      };
    }
    function addAlliance(stateId, tag, offset) {
      if (typeof stateId !== "number" || typeof tag !== "string" || !tag) return;
      var fingerprint = [stateId, tag].join("|");
      if (!alliances[fingerprint]) alliances[fingerprint] = {
        state_id:stateId, alliance_tag:tag, evidence_type:"battle_participant", source_offset:offset
      };
    }
    records.forEach(function (r) {
      addPlayer(r.attacker_uid, r.attacker_state_id, r.attacker_nickname,
        r.attacker_alliance, "battle_participant", r.source_offset);
      addPlayer(r.defender_uid, r.defender_state_id, r.defender_nickname,
        r.defender_alliance, "battle_participant", r.source_offset);
      addAlliance(r.attacker_state_id, r.attacker_alliance, r.source_offset);
      addAlliance(r.defender_state_id, r.defender_alliance, r.source_offset);
    });
    (mapObjects || []).forEach(function (p) {
      addPlayer(p.player_uid, p.state_id, p.nickname, p.alliance_tag, p.evidence_type, p.source_offset);
    });
    return { players:Object.keys(players).map(function(k){return players[k];}),
      alliances:Object.keys(alliances).map(function(k){return alliances[k];}) };
  }

  async function sha256Hex(buffer) {
    if (typeof crypto === "undefined" || !crypto.subtle) return null;
    var digest = await crypto.subtle.digest("SHA-256", buffer);
    return Array.prototype.map.call(new Uint8Array(digest), function (b) {
      return b.toString(16).padStart(2, "0");
    }).join("");
  }

  async function analyzeFile(file) {
    var buffer = await file.arrayBuffer();
    var fileSha256 = await sha256Hex(buffer);
    var parsed = readPcap(buffer), flows = Object.keys(parsed.flows), allRecords = [], allMapObjects = [], counts = Object.create(null), foundryCandidates = [];
    var msgpackFlows = 0, scanned = 0, payloadFromServer = 0;
    flows.forEach(function (key) {
      var flow = parsed.flows[key];
      if (flow.srcPort !== 30101 || !flow.segments.length) return;
      var stream = reassemble(flow.segments);
      if (!stream.length) return;
      payloadFromServer += stream.length;
      foundryCandidates = foundryCandidates.concat(scanFoundryScoreCandidates(stream, key));
      var scan = scanBattleMaps(stream);
      if (scan.records.length) msgpackFlows++;
      scanned += scan.scannedOffsets;
      scan.records.forEach(function (r) { allRecords.push(r); });
      (scan.playerMapObservations || []).forEach(function (p) { allMapObjects.push(p); });
      Object.keys(scan.fieldCounts).forEach(function (k) { counts[k] = (counts[k] || 0) + scan.fieldCounts[k]; });
    });
    var entities = buildEntityObservations(allRecords, allMapObjects);
    return {
      fileName:file.name, fileSize:file.size, fileSha256:fileSha256, captureFormat:parsed.format,
      packets:parsed.packets, tcpFlowCount:parsed.tcpFlowCount,
      targetPackets:parsed.targetPackets, port30101PayloadBytes:parsed.port30101Bytes,
      port30101ServerPayloadBytes:payloadFromServer, port13321PayloadBytes:parsed.port13321Bytes,
      candidateRecordCount:allRecords.length, msgpackFlows:msgpackFlows, scannedOffsets:scanned,
      fieldCounts:counts, records:allRecords, foundryScoreCandidates:foundryCandidates,
      playerObservations:entities.players, allianceObservations:entities.alliances,
      parserVersion:VERSION
    };
  }

  function esc(s) {
    return String(s === null || s === undefined ? "—" : s).replace(/[&<>"']/g, function (c) {
      return ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c];
    });
  }
  function fmt(n) { return Number(n || 0).toLocaleString("en-US"); }
  function renderResults(results) {
    var root = document.getElementById("wdiResults"), exportBtn = document.getElementById("wdiExport");
    if (!root) return;
    var totalPackets = 0, totalBytes = 0, totalCandidates = 0, totalFlows = 0, rows = "";
    results.forEach(function (r) {
      totalPackets += r.packets; totalBytes += r.port30101ServerPayloadBytes;
      totalCandidates += r.candidateRecordCount; totalFlows += r.tcpFlowCount;
      rows += '<tr><td>' + esc(r.fileName) + '</td><td>' + esc(r.captureFormat || "pcap") + '</td><td>' + fmt(r.packets) + '</td><td>' +
        fmt(r.tcpFlowCount) + '</td><td>' + fmt(r.port30101ServerPayloadBytes) + '</td><td>' +
        fmt(r.candidateRecordCount) + '</td></tr>';
    });
    var fields = Object.create(null);
    results.forEach(function (r) {
      Object.keys(r.fieldCounts).forEach(function (k) { fields[k] = (fields[k] || 0) + r.fieldCounts[k]; });
    });
    var fieldRows = Object.keys(fields).sort(function (a,b) { return fields[b] - fields[a]; }).map(function (k) {
      return "<tr><td><code>" + esc(k) + "</code></td><td>" + fmt(fields[k]) + "</td></tr>";
    }).join("");
    var players = Object.create(null), alliances = Object.create(null), battleRows = "";
    results.forEach(function (r) {
      (r.playerObservations || []).forEach(function (p) {
        var k = [p.state_id,p.player_uid,p.nickname || "",p.alliance_tag || ""].join("|");
        if (!players[k]) players[k] = p;
      });
      (r.allianceObservations || []).forEach(function (a) {
        var k = [a.state_id,a.alliance_tag].join("|");
        if (!alliances[k]) alliances[k] = a;
      });
      (r.records || []).forEach(function (b) {
        battleRows += '<tr><td>' + esc(b.battle_type) + '</td><td>' + esc(b.battlefield_id) +
          '</td><td>' + esc(b.attacker_nickname) + '<small class="wdi-cell-sub">' + esc(b.attacker_alliance) +
          ' · ' + esc(b.attacker_state_id) + '</small></td><td>' + esc(b.defender_nickname) +
          '<small class="wdi-cell-sub">' + esc(b.defender_alliance) + ' · ' + esc(b.defender_state_id) +
          '</small></td><td>' + esc(b.result) + '</td></tr>';
      });
    });
    var playerRows = Object.keys(players).map(function(k) {
      var p = players[k];
      return '<tr><td>' + esc(p.nickname) + '</td><td><code>' + esc(p.player_uid) +
        '</code></td><td>' + esc(p.state_id) + '</td><td>' + esc(p.alliance_tag) +
        '</td><td>' + esc(p.evidence_type) + '</td></tr>';
    }).join("");
    var allianceRows = Object.keys(alliances).map(function(k) {
      var a = alliances[k];
      return '<tr><td>' + esc(a.state_id) + '</td><td><b>' + esc(a.alliance_tag) + '</b></td><td>' +
        esc(a.evidence_type) + '</td></tr>';
    }).join("");
    var foundryRows="",foundryCount=0;
    results.forEach(function(r){(r.foundryScoreCandidates||[]).forEach(function(x){
      foundryCount++;foundryRows+='<tr><td>'+esc(r.fileName)+'</td><td>'+esc(x.flow)+'</td><td>'+fmt(x.candidate_values[0])+'</td><td>'+fmt(x.candidate_values[1])+'</td><td>Candidate · schema unconfirmed</td></tr>';
    });});
    var foundryPanel='<section class="wdi-data-section"><h4>Foundry pre-match evidence · signature candidates</h4>'+
      '<p class="wdi-note">Pola byte yang ditemukan pada capture dan berkorelasi dengan angka layar yang kamu berikan. Nilai ditampilkan sebagai kandidat uint16 little-endian, bukan field server terverifikasi. Identitas lawan dan roster tidak disimpulkan.</p>'+
      (foundryCount?'<div class="wdi-table-wrap"><table class="wdi-table"><thead><tr><th>Capture</th><th>TCP flow</th><th>Candidate A</th><th>Candidate B</th><th>Validation</th></tr></thead><tbody>'+foundryRows+'</tbody></table></div>':'<div class="wdi-empty">Signature kandidat Foundry belum ditemukan pada capture ini.</div>')+'</section>';
    root.innerHTML = foundryPanel +
      '<div class="wdi-metrics">' +
      '<div class="wdi-metric"><b>' + fmt(totalPackets) + '</b><span>Packets</span></div>' +
      '<div class="wdi-metric"><b>' + fmt(totalFlows) + '</b><span>TCP flows</span></div>' +
      '<div class="wdi-metric"><b>' + fmt(totalBytes) + '</b><span>Port 30101 server payload</span></div>' +
      '<div class="wdi-metric"><b>' + fmt(totalCandidates) + '</b><span>Battle-record candidates</span></div>' +
      '<div class="wdi-metric"><b>' + fmt(Object.keys(players).length) + '</b><span>Player observations</span></div>' +
      '<div class="wdi-metric"><b>' + fmt(Object.keys(alliances).length) + '</b><span>Alliance tags</span></div></div>' +
      '<div class="wdi-table-wrap"><table class="wdi-table"><thead><tr><th>Capture</th><th>Format</th><th>Packets</th><th>TCP flows</th><th>30101 bytes</th><th>Candidates</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<div class="wdi-subhead">Player observations <span class="wdi-inline-note">· identity fields only</span></div>' +
      '<div class="wdi-table-wrap"><table class="wdi-table"><thead><tr><th>Nickname</th><th>Player UID</th><th>State</th><th>Alliance</th><th>Evidence</th></tr></thead><tbody>' + playerRows + '</tbody></table></div>' +
      '<div class="wdi-subhead">Alliance tags observed <span class="wdi-inline-note">· not full member rosters</span></div>' +
      '<div class="wdi-table-wrap"><table class="wdi-table"><thead><tr><th>State</th><th>Alliance tag</th><th>Alliance observations</th><th>Known players</th><th>Alliance Power</th><th>Rank</th></tr></thead><tbody>' + allianceRows + '</tbody></table></div>' +
      '<div class="wdi-subhead">Battle / map event candidates</div>' +
      '<div class="wdi-table-wrap"><table class="wdi-table"><thead><tr><th>Type</th><th>Battlefield</th><th>Attacker</th><th>Defender</th><th>Result</th></tr></thead><tbody>' + battleRows + '</tbody></table></div>' +
      '<div class="wdi-subhead">Observed MessagePack fields</div>' +
      '<div class="wdi-table-wrap"><table class="wdi-table"><thead><tr><th>Field</th><th>Occurrences</th></tr></thead><tbody>' + fieldRows + '</tbody></table></div>' +
      '<p class="wdi-note">Player observations are extracted from visible battle participant maps and map objects. Repeated or conflicting names for one UID are retained as separate observations; no canonical profile or power value is inferred. Battle maps remain heuristic candidates pending protocol validation.</p>';
    if (exportBtn) exportBtn.disabled = !results.length;
  }

  function renderPublicExplorer() {
    var search = (document.getElementById("wdiPublicSearch") || {}).value || "";
    search = search.toLocaleLowerCase();
    var playerRoot = document.getElementById("wdiPublicPlayers");
    var allianceRoot = document.getElementById("wdiPublicAlliances");
    function joined(value) { return Array.isArray(value) && value.length ? value.join(", ") : "—"; }
    function metric(value) { return value === null || value === undefined ? "Not observed" : fmt(value); }
    var playerRows = publicPlayers.filter(function(p) {
      return [
        p.display_nickname, p.player_uid, p.state_id,
        joined(p.nicknames), joined(p.observed_alliances),
        joined(p.verified_aliases), joined(p.verified_alliances), p.profile_stats_status,
        p.hero_power, p.total_hero_power, p.player_rank
      ].join(" ").toLocaleLowerCase().indexOf(search) >= 0;
    }).map(function(p) {
      var aliases = joined(p.nicknames);
      var alliances = joined(p.observed_alliances);
      var verifiedAlliances = joined(p.verified_alliances);
      var evidenceLabel = p.is_user_verified ? "User confirmed" : "Capture observation";
      return '<tr><td><b>' + esc(p.display_nickname || "Unknown") + '</b>' +
        (p.is_user_verified ? '<small class="wdi-cell-sub">Verified identity</small>' : '') +
        '</td><td><code>' + esc(p.player_uid) + '</code></td><td>' + esc(p.state_id) +
        '</td><td>' + esc(aliases) + '</td><td>' + esc(alliances) +
        (verifiedAlliances !== "—" ? '<small class="wdi-cell-sub">Confirmed history: ' + esc(verifiedAlliances) + '</small>' : '') +
        '</td><td>' + esc(evidenceLabel) + '</td><td>' + fmt(p.evidence_count) +
        '</td><td>' + fmt(p.battle_participant_observations) + '</td><td>' + esc(metric(p.hero_power)) +
        '</td><td>' + esc(metric(p.total_hero_power)) + '</td><td>' + esc(metric(p.player_rank)) + '</td></tr>';
    }).join("");
    var membershipRows = publicPlayerAlliances.filter(function(a) {
      return [a.state_id, a.player_uid, a.alliance_tag].join(" ").toLocaleLowerCase().indexOf(search) >= 0;
    }).map(function(a) {
      var labels = [];
      if (a.is_observed) labels.push("Capture observation");
      if (a.is_user_verified) labels.push("User confirmed");
      return '<tr><td>' + esc(a.state_id) + '</td><td><code>' + esc(a.player_uid) +
        '</code></td><td><b>' + esc(a.alliance_tag) + '</b></td><td>' +
        esc(labels.join(" · ") || "—") + '</td><td>' + fmt(a.evidence_count) +
        '</td><td>' + esc(a.first_seen || "—") + '</td><td>' + esc(a.last_seen || "—") + '</td></tr>';
    }).join("");
    var allianceRows = publicAlliances.filter(function(a) {
      return [a.state_id,a.alliance_tag].join(" ").toLocaleLowerCase().indexOf(search) >= 0;
    }).map(function(a) {
      return '<tr><td>' + esc(a.state_id) + '</td><td><b>' + esc(a.alliance_tag) +
        '</b></td><td>' + fmt(a.alliance_observations) + '</td><td>' + fmt(a.known_player_count) +
        '</td><td>' + esc(a.alliance_power === null ? 'Not observed' : fmt(a.alliance_power)) +
        '</td><td>' + esc(a.alliance_rank === null ? 'Not observed' : fmt(a.alliance_rank)) + '</td></tr>';
    }).join("");
    if (playerRoot) playerRoot.innerHTML = playerRows
      ? '<div class="wdi-table-wrap"><table class="wdi-table"><thead><tr><th>Display name</th><th>UID</th><th>State</th><th>Nicknames / aliases</th><th>Observed alliances</th><th>Identity</th><th>Evidence</th><th>Battle observations</th><th>Hero Power</th><th>Total Hero Power</th><th>Rank</th></tr></thead><tbody>' + playerRows + '</tbody></table></div>'
      : '<div class="wdi-empty">Tidak ada identitas pemain yang cocok dengan pencarian.</div>';
    if (allianceRoot) allianceRoot.innerHTML =
      '<div class="wdi-subhead">Player alliance history <span class="wdi-inline-note">· observed or user-confirmed</span></div>' +
      (membershipRows ? '<div class="wdi-table-wrap"><table class="wdi-table"><thead><tr><th>State</th><th>UID</th><th>Alliance</th><th>Source</th><th>Evidence</th><th>First seen</th><th>Last seen</th></tr></thead><tbody>' + membershipRows + '</tbody></table></div>' : '<div class="wdi-empty">Tidak ada riwayat Alliance yang cocok.</div>') +
      '<div class="wdi-subhead">Alliance tags observed <span class="wdi-inline-note">· not full member rosters</span></div>' +
      (allianceRows ? '<div class="wdi-table-wrap"><table class="wdi-table"><thead><tr><th>State</th><th>Alliance tag</th><th>Alliance observations</th><th>Known players</th><th>Alliance Power</th><th>Rank</th></tr></thead><tbody>' + allianceRows + '</tbody></table></div>' : '<div class="wdi-empty">Tidak ada tag Alliance yang cocok.</div>');
  }

  async function loadPublicData() {
    var status = document.getElementById("wdiPublicStatus");
    var button = document.getElementById("wdiLoadPublicData");
    if (button) button.disabled = true;
    if (status) status.textContent = "Mengambil katalog pemain, statistik terverifikasi, dan riwayat Alliance dari Supabase…";
    try {
      var headers = { "apikey": SUPABASE_PUBLIC_KEY, "Accept": "application/json" };
      var urls = [
        SUPABASE_REST + "/wos_public_player_directory?select=state_id,player_uid,display_nickname,nicknames,observed_alliances,verified_aliases,verified_alliances,is_user_verified,evidence_count,first_seen,last_seen,battle_participant_observations,map_object_observations,total_observations,player_rank,hero_power,total_hero_power,furnace_level,profile_stats_status&order=state_id.asc,display_nickname.asc&limit=2000",
        SUPABASE_REST + "/wos_public_player_alliances?select=state_id,player_uid,alliance_tag,is_observed,is_user_verified,evidence_count,first_seen,last_seen&order=state_id.asc,player_uid.asc,alliance_tag.asc&limit=4000",
        SUPABASE_REST + "/wos_public_alliance_directory?select=state_id,alliance_tag,known_player_count,observed_player_count,verified_player_count,membership_observations,alliance_observations,first_seen,last_seen,alliance_rank,alliance_power,alliance_stats_status&order=state_id.asc,alliance_tag.asc&limit=1000"
      ];
      var responses = await Promise.all(urls.map(function(url) {
        return fetch(url, { method:"GET", headers:headers, cache:"no-store" });
      }));
      for (var i = 0; i < responses.length; i++) {
        if (!responses[i].ok) throw new Error("Supabase REST HTTP " + responses[i].status);
      }
      publicPlayers = await responses[0].json();
      publicPlayerAlliances = await responses[1].json();
      publicAlliances = await responses[2].json();
      renderPublicExplorer();
      var search = document.getElementById("wdiPublicSearch");
      if (search) search.disabled = false;
      var verifiedCount = publicPlayers.filter(function(p) { return p.is_user_verified; }).length;
      if (status) status.textContent = "Berhasil memuat " + fmt(publicPlayers.length) +
        " identitas pemain unik (" + fmt(verifiedCount) + " user-confirmed), " +
        fmt(publicPlayerAlliances.length) + " relasi pemain–Alliance, dan " +
        fmt(publicAlliances.length) + " tag Alliance. Power/rank tetap Not observed jika belum ada bukti.";
    } catch (error) {
      if (status) status.textContent = "Gagal memuat data publik: " +
        (error && error.message ? error.message : String(error));
    } finally {
      if (button) button.disabled = false;
    }
  }

  function getFiles() {
    var input = document.getElementById(FILE_INPUT_ID);
    return input && input.files ? Array.prototype.slice.call(input.files) : [];
  }
  async function runAnalysis() {
    var files = getFiles(), status = document.getElementById("wdiStatus");
    var btn = document.getElementById("wdiAnalyze");
    if (!files.length) { if (status) status.textContent = "Pilih satu atau lebih file .pcap atau .pcapng terlebih dahulu."; return; }
    if (btn) btn.disabled = true;
    if (status) status.textContent = "Menganalisis capture secara lokal…";
    try {
      var results = [];
      for (var i = 0; i < files.length; i++) results.push(await analyzeFile(files[i]));
      latestResult = results;
      renderResults(results);
      if (status) status.textContent = "Selesai. File tidak diunggah ke server.";
    } catch (err) {
      if (status) status.textContent = "Gagal membaca capture: " + (err && err.message ? err.message : String(err));
      var root = document.getElementById("wdiResults");
      if (root) root.innerHTML = '<div class="wdi-empty">Format tidak didukung atau file rusak. Gunakan PCAP/PCAPNG yang utuh dari PCAPdroid.</div>';
    } finally { if (btn) btn.disabled = false; }
  }
  function exportResults() {
    if (!latestResult) return;
    var payload = {
      product:"State 3475 WoS Data Intelligence",
      parserVersion:VERSION,
      generatedAt:new Date().toISOString(),
      privacy:{ rawPacketsStored:false, fpnnPort13321Decoded:false, chatOrAuthExported:false },
      captures:latestResult
    };
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type:"application/json" });
    var url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = "state-3475-wos-intelligence-analysis.json";
    document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
  }


  function wdiSetSignedIn(message) {
    var sync = document.getElementById("wdiApiSync"); if (sync) sync.disabled = !wdiAuthToken;
    var logout = document.getElementById("wdiApiLogout"); if (logout) logout.disabled = !wdiAuthToken;
    var load = document.getElementById("wdiApiLoad"); if (load) load.disabled = !wdiAuthToken;
    var login = document.getElementById("wdiApiLogin"); if (login) login.textContent = wdiAuthToken ? "Signed in with GitHub" : "Continue with GitHub";
    var status = document.getElementById("wdiApiStatus");
    if (status && message) status.textContent = message;
  }

  async function wdiSignIn() {
    var status = document.getElementById("wdiApiStatus");
    var button = document.getElementById("wdiApiLogin");
    if (button) button.disabled = true;
    if (status) status.textContent = "Mengarahkan ke GitHub untuk autentikasi Supabase…";
    try {
      var bytes = new Uint8Array(32);
      crypto.getRandomValues(bytes);
      var verifier = Array.prototype.map.call(bytes, function(b) { return b.toString(16).padStart(2, "0"); }).join("");
      var digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
      var challenge = btoa(String.fromCharCode.apply(null, Array.from(new Uint8Array(digest))))
        .split("+").join("-").split("/").join("_").replace(/=+$/g, "");
      sessionStorage.setItem("wdi_oauth_pkce_verifier", verifier);
      var redirectTo = window.location.origin + window.location.pathname;
      var authorize = "https://pwqkpeykjyujhnreleax.supabase.co/auth/v1/authorize" +
        "?provider=github&redirect_to=" + encodeURIComponent(redirectTo) +
        "&code_challenge=" + encodeURIComponent(challenge) + "&code_challenge_method=s256";
      window.location.assign(authorize);
    } catch (error) {
      if (status) status.textContent = "Tidak dapat memulai login GitHub: " + (error && error.message ? error.message : String(error));
      if (button) button.disabled = false;
    }
  }

  async function wdiHandleOAuthCallback() {
    var params = new URLSearchParams(window.location.search);
    var code = params.get("code");
    if (!code) return;
    var status = document.getElementById("wdiApiStatus");
    if (status) status.textContent = "Menyelesaikan autentikasi GitHub…";
    try {
      var verifier = sessionStorage.getItem("wdi_oauth_pkce_verifier");
      sessionStorage.removeItem("wdi_oauth_pkce_verifier");
      if (!verifier) throw new Error("PKCE verifier tidak ditemukan. Silakan ulangi login GitHub.");
      var response = await fetch("https://pwqkpeykjyujhnreleax.supabase.co/auth/v1/token?grant_type=pkce", {
        method:"POST",
        headers:{ "apikey":SUPABASE_PUBLIC_KEY, "Content-Type":"application/json" },
        body:JSON.stringify({ auth_code:code, code_verifier:verifier })
      });
      var result = await response.json();
      if (!response.ok || !result.access_token) throw new Error(result.msg || result.message || result.error_description || "OAuth callback gagal (HTTP " + response.status + ").");
      wdiAuthToken = result.access_token;
      wdiSetSignedIn("Login GitHub berhasil. Memuat snapshot State 3475…");
      await wdiLoadStats();
    } catch (error) {
      wdiAuthToken = null;
      if (status) status.textContent = "Login GitHub gagal: " + (error && error.message ? error.message : String(error));
      wdiSetSignedIn();
    } finally {
      params.delete("code");
      params.delete("state");
      var cleanUrl = window.location.pathname + (params.toString() ? "?" + params.toString() : "") + window.location.hash;
      window.history.replaceState({}, document.title, cleanUrl);
    }
  }

  function wdiSignOut() {
    wdiAuthToken = null;
    wdiSetSignedIn("Sesi login dihapus dari memori browser. Silakan login kembali jika ingin sinkronisasi.");
  }

  function wdiFmtValue(value) {
    if (value === null || value === undefined || value === "") return "—";
    if (typeof value === "number") return Number(value).toLocaleString("en-US");
    if (typeof value === "boolean") return value ? "Yes" : "No";
    return String(value);
  }
  function wdiMetric(label, value) {
    return '<div class="wdi-stat"><span>' + esc(label) + '</span><b>' + esc(wdiFmtValue(value)) + '</b></div>';
  }
  function wdiSection(title, content) {
    return '<section class="wdi-data-section"><h4>' + esc(title) + '</h4>' + content + '</section>';
  }
  function wdiRowsTable(headers, rows) {
    return '<div class="wdi-table-wrap"><table class="wdi-table"><thead><tr>' +
      headers.map(function(h){ return '<th>' + esc(h) + '</th>'; }).join("") +
      '</tr></thead><tbody>' + (rows.length ? rows.map(function(row) {
        return '<tr>' + row.map(function(cell){ return '<td>' + esc(wdiFmtValue(cell)) + '</td>'; }).join("") + '</tr>';
      }).join("") : '<tr><td colspan="' + headers.length + '">No entries available</td></tr>') +
      '</tbody></table></div>';
  }
  function wdiRenderStatsDashboard(result) {
    var output = document.getElementById("wdiApiResults");
    if (!output) return;
    var map = Object.create(null);
    (result.resources || []).forEach(function(item){ map[item.type] = item; });
    var playerWrap = map.player && map.player.payload || {};
    var player = playerWrap.player || {};
    var heroes = Array.isArray(playerWrap.heroes) ? playerWrap.heroes : [];
    var ranks = playerWrap.ranks || {};
    var gear = playerWrap.chief_gear || {};
    var troops = Array.isArray(playerWrap.troops) ? playerWrap.troops : [];
    var allianceItems = (result.resources || []).filter(function(item){ return item.type === "alliance"; });
    var allianceMemberTotal = allianceItems.reduce(function(sum,item){
      var payload = item.payload || {};
      return sum + (Number(payload.member_count) || (Array.isArray(payload.members) ? payload.members.length : 0));
    },0);
    var stateWrap = map.state && map.state.payload || {};
    var state = stateWrap.state || {};
    var personalWrap = map.personal_power_ranks && map.personal_power_ranks.payload || {};
    var allianceRankWrap = map.alliance_power_ranks && map.alliance_power_ranks.payload || {};
    function firstRows(payload) {
      var boards = Array.isArray(payload.boards) ? payload.boards : [];
      return boards.length && Array.isArray(boards[0].rows) ? boards[0].rows : [];
    }
    var personalRows = firstRows(personalWrap);
    var allianceRows = firstRows(allianceRankWrap);
    var freshCount = (result.resources || []).filter(function(x){ return x.fresh === true; }).length;
    var statusRows = (result.resources || []).map(function(x){
      return [x.type, x.key, x.fresh === null || x.fresh === undefined ? "Unknown" : (x.fresh ? "Fresh" : "Stale"), x.refresh || "—"];
    });
    var html = '<div class="wdi-metrics">' +
      wdiMetric("Saved resources", result.count || (result.resources || []).length) +
      wdiMetric("Fresh resources", freshCount) +
      wdiMetric("Alliance members", allianceMemberTotal) +
      wdiMetric("Personal Power entries", personalRows.length) +
      wdiMetric("Expedition profiles", result.expeditionCount || 0) +
      '</div>' +
      '<p class="wdi-note">ID mapping: TAL Game ID = Whiteout Stats chief_id/fid. The API uid is a separate internal identifier and must not be used as the in-game ID.</p>';
    html += wdiSection("Player profile · Internal UID 144877615",
      '<div class="wdi-stat-grid">' +
      wdiMetric("Nickname", player.nick_name) + wdiMetric("Chief ID", player.chief_id || player.fid) +
      wdiMetric("Power", player.power) + wdiMetric("Furnace", player.furnace_level) +
      wdiMetric("VIP", player.vip) + wdiMetric("Kills", player.kills) +
      wdiMetric("State", player.kid) + wdiMetric("Alliance", player.alliance && (player.alliance.abbr || player.alliance.name)) +
      '</div>');
    if (heroes.length) {
      html += wdiSection("Heroes · " + heroes.length + " recorded",
        wdiRowsTable(["Hero","Level","Stars","Power","Exclusive Gear"], heroes.slice(0,20).map(function(h){
          return [h.name, h.level, h.star_label || h.stars || h.star, h.power, h.exclusive_gear && (h.exclusive_gear.name + " Lv." + h.exclusive_gear.level)];
        })));
    }
    if (troops.length) {
      html += wdiSection("Expedition troops", wdiRowsTable(["Troop","Tier","Fire Crystal"], troops.map(function(t){
        return [t.type, "T" + t.tier, t.fire_crystal_level ? "FC" + t.fire_crystal_level : "—"];
      })));
    }
    var gearItems = Array.isArray(gear.items) ? gear.items : [];
    if (gearItems.length || gear.hidden) {
      html += wdiSection("Chief gear", gear.hidden ? '<p class="wdi-note">' + esc(gear.message || "Gear details are hidden.") + '</p>' :
        wdiRowsTable(["Slot","Quality","Tier","Star","Strength","Score"], gearItems.map(function(g){
          return [g.slot, g.quality, g.tier, g.star, g.strength_level, g.score];
        })));
    }
    if (allianceItems.length) {
      allianceItems.forEach(function(item) {
        var wrap = item.payload || {};
        var alliance = wrap.alliance || {};
        var members = Array.isArray(wrap.members) ? wrap.members : [];
        html += wdiSection("Alliance · " + (alliance.name || item.key),
          '<div class="wdi-stat-grid">' + wdiMetric("Tag", alliance.abbr || item.key) +
          wdiMetric("Alliance power", alliance.power) + wdiMetric("Power rank", alliance.power_rank) +
          wdiMetric("Leader", alliance.leader_name) + wdiMetric("Roster received", members.length || wrap.member_count) +
          '</div>' +
          wdiRowsTable(["Player","Game ID (Chief ID)","Internal UID","Power","Furnace","Alliance rank"], members.slice(0,20).map(function(m){
            return [m.nick_name, m.chief_id || m.fid, m.uid, m.power, m.furnace_level, m.alliance_rank_label || m.alliance_rank];
          })));
      });
    } else {
      html += wdiSection("Alliance roster", '<p class="wdi-note">No alliance roster snapshots are available yet.</p>');
    }
    html += wdiSection("State 3475",
      '<div class="wdi-stat-grid">' + wdiMetric("State name", state.name) +
      wdiMetric("Players", state.player_count) + wdiMetric("Located", state.located) +
      wdiMetric("Total power", state.power) + wdiMetric("Average power", state.avg_power) +
      wdiMetric("Alliance count", state.alliance_count) + wdiMetric("Power rank", state.power_rank) +
      wdiMetric("Activity rank", state.activity_rank) + '</div>');
    html += wdiSection("Personal Power · Top " + personalRows.length,
      wdiRowsTable(["Rank","Player","Game ID (Chief ID)","Internal UID","Power"], personalRows.slice(0,10).map(function(r){
        return [r.rank, r.nick_name, r.chief_id, r.uid, r.score];
      })));
    html += wdiSection("Alliance Power · Top " + allianceRows.length,
      wdiRowsTable(["Rank","Alliance","Power"], allianceRows.slice(0,10).map(function(r){
        return [r.rank, r.abbr || r.name, r.score];
      })));
    html += wdiSection("API freshness & refresh queue",
      wdiRowsTable(["Resource","Key","Freshness","Refresh"], statusRows));
    html += '<p class="wdi-note">Data diperbarui dari Whiteout Stats dan disajikan melalui Edge Function terautentikasi. Waktu snapshot: ' + esc(new Date().toLocaleString()) + '.</p>';
    output.innerHTML = html;
  }

  async function wdiLoadStats() {
    var status = document.getElementById("wdiApiStatus");
    var output = document.getElementById("wdiApiResults");
    if (!wdiAuthToken) { if (status) status.textContent = "Login Supabase terlebih dahulu."; return; }
    if (status) status.textContent = "Memuat snapshot privat State 3475 dari Supabase…";
    try {
      var response = await fetch("https://pwqkpeykjyujhnreleax.supabase.co/functions/v1/wos-stats-read", {
        method:"GET",
        headers:{ "apikey":SUPABASE_PUBLIC_KEY, "Authorization":"Bearer " + wdiAuthToken }
      });
      var result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || "Gagal membaca snapshot (HTTP " + response.status + ").");
      wdiRenderStatsDashboard(result);
      if (status) status.textContent = "Snapshot berhasil dimuat: " + result.count + " sumber data.";
    } catch (error) {
      if (status) status.textContent = "Gagal memuat data: " + (error && error.message ? error.message : String(error));
      if (output && !output.innerHTML) output.innerHTML = '<div class="wdi-empty">Data belum dapat dimuat.</div>';
    }
  }

  function wdiDelay(ms) {
    return new Promise(function(resolve){ setTimeout(resolve, Math.max(500, ms)); });
  }

  async function wdiSyncExpeditionTroops(status) {
    var endpoint = "https://pwqkpeykjyujhnreleax.supabase.co/functions/v1/wos-expedition-sync";
    var offset = 0, total = 0, synced = 0, remaining = null, resetAt = null, attempts = 0;
    while (attempts++ < 40) {
      var limit = remaining === null ? 50 : (remaining > 0 ? Math.min(50, remaining) : 50);
      var response = await fetch(endpoint, {
        method:"POST",
        headers:{ "apikey":SUPABASE_PUBLIC_KEY, "Authorization":"Bearer " + wdiAuthToken, "Content-Type":"application/json" },
        body:JSON.stringify({ offset:offset, limit:limit })
      });
      var result = await response.json();
      if (response.status === 429) {
        var retryMs = Math.max(2000, Number(result.retryAfter || 60) * 1000);
        if (status) status.textContent = "Batas API per menit tercapai. Melanjutkan otomatis dalam " + Math.ceil(retryMs / 1000) + " detik…";
        await wdiDelay(retryMs);
        remaining = null;
        continue;
      }
      if (!response.ok || !result.ok) {
        throw new Error(result.error || "Expedition sync gagal (HTTP " + response.status + ").");
      }
      total = Number(result.total) || total;
      offset = Number(result.nextOffset) || offset;
      synced += Number(result.synced) || 0;
      remaining = result.rateLimitRemaining == null ? null : Number(result.rateLimitRemaining);
      resetAt = result.rateLimitReset == null ? null : Number(result.rateLimitReset);
      if (status) status.textContent = "Sinkronisasi Expedition Troops: " + offset + "/" + total +
        " Game ID (Chief ID), " + synced + " profil tersimpan. UID internal tidak digunakan sebagai Game ID.";
      if (result.complete || offset >= total) {
        return { total:total, synced:synced };
      }
      if (remaining !== null && remaining <= 0) {
        var waitMs = resetAt ? (resetAt * 1000 - Date.now() + 1500) : 61000;
        if (status) status.textContent = "Data tersimpan " + offset + "/" + total +
          ". Menunggu reset kuota Whiteout Stats sebelum batch berikutnya…";
        await wdiDelay(Math.max(2000, waitMs));
        remaining = null;
      }
    }
    throw new Error("Batas batch Expedition Troops tercapai. Jalankan Sync kembali untuk melanjutkan.");
  }

  async function wdiSyncStats() {
    var status = document.getElementById("wdiApiStatus");
    var button = document.getElementById("wdiApiSync");
    if (!wdiAuthToken) { if (status) status.textContent = "Login Supabase terlebih dahulu."; return; }
    if (button) button.disabled = true;
    if (status) status.textContent = "Meminta pembaruan profil, lima roster aliansi, State 3475, dan dua leaderboard…";
    try {
      var response = await fetch("https://pwqkpeykjyujhnreleax.supabase.co/functions/v1/wos-stats-sync", {
        method:"POST",
        headers:{ "apikey":SUPABASE_PUBLIC_KEY, "Authorization":"Bearer " + wdiAuthToken, "Content-Type":"application/json" },
        body:JSON.stringify({ stateId:3475, playerUid:"144877615" })
      });
      var result = await response.json();
      if (!response.ok || !result.ok) {
        var detail = result.error || "Sync gagal (HTTP " + response.status + ")";
        if (result.providerErrors) detail += " — " + result.providerErrors.map(function(x) { return x.resource + ": HTTP " + x.status; }).join("; ");
        throw new Error(detail);
      }
      var queued = (result.resources || []).filter(function(x){ return x.refresh === "queued" || x.refresh === "running"; }).length;
      if (status) status.textContent = "Roster dan leaderboard tersimpan. Memulai sinkronisasi Expedition Troops untuk semua Game ID TAL…";
      var expedition = await wdiSyncExpeditionTroops(status);
      await wdiLoadStats();
      if (status) status.textContent = "Selesai. " + result.synced + " sumber utama + " + expedition.synced +
        "/" + expedition.total + " profil Expedition Troops tersimpan." +
        (result.duplicatePlayersSkipped ? " " + result.duplicatePlayersSkipped + " entri Game ID duplikat lintas aliansi dilewati." : "") +
        (result.previouslyRegisteredPlayersPreserved ? " " + result.previouslyRegisteredPlayersPreserved + " data pemain lama dipertahankan." : "") +
        (queued ? " " + queued + " sumber utama masih dalam antrean." : "");
    } catch (error) {
      if (status) status.textContent = "Sinkronisasi gagal: " + (error && error.message ? error.message : String(error));
    } finally { if (button) button.disabled = !wdiAuthToken; }
  }

  window.wdiAnalyze = runAnalysis;
  window.wdiExport = exportResults;
  document.addEventListener("DOMContentLoaded", function () {
    var input = document.getElementById(FILE_INPUT_ID);
    var analyze = document.getElementById("wdiAnalyze");
    var exportBtn = document.getElementById("wdiExport");
    var loadPublic = document.getElementById("wdiLoadPublicData");
    var publicSearch = document.getElementById("wdiPublicSearch");
    var apiLogin = document.getElementById("wdiApiLogin");
    var apiSync = document.getElementById("wdiApiSync");
    var apiLoad = document.getElementById("wdiApiLoad");
    var apiLogout = document.getElementById("wdiApiLogout");
    if (apiLogin) apiLogin.addEventListener("click", wdiSignIn);
    wdiHandleOAuthCallback();
    if (apiSync) apiSync.addEventListener("click", wdiSyncStats);
    if (apiLoad) apiLoad.addEventListener("click", wdiLoadStats);
    if (apiLogout) apiLogout.addEventListener("click", wdiSignOut);
    if (analyze) analyze.addEventListener("click", runAnalysis);
    if (exportBtn) exportBtn.addEventListener("click", exportResults);
    if (loadPublic) loadPublic.addEventListener("click", loadPublicData);
    if (publicSearch) publicSearch.addEventListener("input", renderPublicExplorer);
    if (input) input.addEventListener("change", function () {
      var label = document.getElementById("wdiFileLabel");
      if (label) label.textContent = input.files.length ? input.files.length + " file dipilih" : "Belum ada file dipilih";
      var status = document.getElementById("wdiStatus");
      if (status) status.textContent = "File diproses di browser ini; tidak dikirim ke server.";
    });
  });
})();