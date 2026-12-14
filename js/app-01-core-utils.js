"use strict";
/* ============================================================
   Tách 3D theo màu — xử lý 100% trong trình duyệt.
   Đọc 3MF / STL / OBJ, nhóm tam giác theo màu, xuất STL/3MF từng phần.
   ============================================================ */
var $ = function(id){ return document.getElementById(id); };
function fmtNum(n){ return n.toLocaleString("vi-VN"); }
function fmtSize(b){
  if (b == null) return "—";
  if (b < 1024) return b + " B";
  if (b < 1024*1024) return (b/1024).toFixed(1).replace(".", ",") + " KB";
  return (b/(1024*1024)).toFixed(2).replace(".", ",") + " MB";
}
function fmtMM(v){ return (Math.round(v*100)/100).toLocaleString("vi-VN") + " mm"; }
function clamp(v,a,b){ return Math.max(a, Math.min(b, v)); }
function slug(s){
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/đ/g,"d").replace(/Đ/g,"D")
    .replace(/[^a-zA-Z0-9]+/g,"_").replace(/^_+|_+$/g,"").slice(0,40) || "part";
}

/* ---------- Màu ---------- */
function hexToRgb(hex){
  var h = hex.replace("#","");
  if (h.length === 8) h = h.slice(0,6);
  if (h.length === 3) h = h[0]+h[0]+h[1]+h[1]+h[2]+h[2];
  var n = parseInt(h, 16);
  if (isNaN(n)) return null;
  return { r:(n>>16)&255, g:(n>>8)&255, b:n&255 };
}
function rgbToHex(r,g,b){
  function p(v){ v = clamp(Math.round(v),0,255); return (v<16?"0":"")+v.toString(16); }
  return ("#"+p(r)+p(g)+p(b)).toUpperCase();
}
function quantHex(hex){
  var c = hexToRgb(hex); if (!c) return "#B8BDC4";
  function q(v){ return clamp(Math.round(v/4)*4, 0, 255); }
  return rgbToHex(q(c.r), q(c.g), q(c.b));
}
var PART_PALETTE = ["#E8490F","#0E7C86","#2563EB","#B8860B","#7C3AED","#177245","#D6336C","#5B8C00",
  "#0F766E","#9333EA","#C2410C","#0369A1","#A16207","#BE185D","#3F6212","#1D4ED8","#B91C1C","#0E7490","#6D28D9","#854D0E"];

/* ---------- ZIP: đọc (STORE + DEFLATE qua DecompressionStream) ---------- */
var CRC_TABLES = (function(){
  var t0 = new Int32Array(256);
  for (var n=0;n<256;n++){ var c=n; for (var j=0;j<8;j++) c = (c&1) ? (0xEDB88320 ^ (c>>>1)) : (c>>>1); t0[n]=c; }
  var tables = [t0];
  for (var k=1;k<8;k++){
    var prev = tables[k-1], t = new Int32Array(256);
    for (var m=0;m<256;m++) t[m] = (prev[m]>>>8) ^ t0[prev[m] & 0xFF];
    tables.push(t);
  }
  return tables;
})();
function crc32(u8){
  var c = 0xFFFFFFFF, i = 0, len = u8.length;
  var T = CRC_TABLES;
  while (i + 8 <= len){
    var w = (c ^ (u8[i] | (u8[i+1]<<8) | (u8[i+2]<<16) | (u8[i+3]<<24))) >>> 0;
    c = T[7][w & 0xFF] ^ T[6][(w>>>8) & 0xFF] ^ T[5][(w>>>16) & 0xFF] ^ T[4][(w>>>24) & 0xFF] ^
        T[3][u8[i+4]] ^ T[2][u8[i+5]] ^ T[1][u8[i+6]] ^ T[0][u8[i+7]];
    i += 8;
  }
  while (i < len) c = T[0][(c ^ u8[i++]) & 0xFF] ^ (c>>>8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
async function inflateRaw(u8){
  if (typeof DecompressionStream === "undefined")
    throw new Error("Trình duyệt này chưa hỗ trợ giải nén file 3MF. Anh thử Chrome hoặc Edge bản mới nhé.");
  var ds = new DecompressionStream("deflate-raw");
  var stream = new Blob([u8]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
async function zipRead(buffer, keepEntry){
  var u8 = new Uint8Array(buffer);
  var dv = new DataView(buffer);
  var eocd = -1;
  for (var i = u8.length - 22; i >= Math.max(0, u8.length - 66000); i--){
    if (dv.getUint32(i, true) === 0x06054b50){ eocd = i; break; }
  }
  if (eocd < 0) throw new Error("Không đọc được cấu trúc ZIP của file.");
  var count = dv.getUint16(eocd + 10, true);
  var off = dv.getUint32(eocd + 16, true);
  var out = new Map();
  var dec = new TextDecoder();
  for (var e=0; e<count; e++){
    if (dv.getUint32(off, true) !== 0x02014b50) break;
    var method = dv.getUint16(off + 10, true);
    var compSize = dv.getUint32(off + 20, true);
    var nameLen = dv.getUint16(off + 28, true);
    var extraLen = dv.getUint16(off + 30, true);
    var commentLen = dv.getUint16(off + 32, true);
    var localOff = dv.getUint32(off + 42, true);
    var name = dec.decode(u8.subarray(off + 46, off + 46 + nameLen));
    var uncompSize = dv.getUint32(off + 24, true);
    if (keepEntry && !keepEntry(name, uncompSize)){
      off += 46 + nameLen + extraLen + commentLen;
      continue;
    }
    var lNameLen = dv.getUint16(localOff + 26, true);
    var lExtraLen = dv.getUint16(localOff + 28, true);
    var dataStart = localOff + 30 + lNameLen + lExtraLen;
    var comp = u8.subarray(dataStart, dataStart + compSize);
    var data;
    if (method === 0) data = new Uint8Array(comp);
    else if (method === 8) data = await inflateRaw(comp);
    else throw new Error("ZIP dùng kiểu nén lạ (method " + method + ").");
    out.set(name, data);
    off += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
/* ---------- ZIP: ghi (STORE, không nén — slicer đọc bình thường) ---------- */
function zipWrite(files){
  var enc = new TextEncoder();
  var entries = files.map(function(f){
    var data = f.data instanceof Uint8Array ? f.data : enc.encode(String(f.data));
    return { name: f.name, data: data, comp: data, method: 0 };
  });
  return zipWriteEntries(entries);
}
async function deflateRaw(u8){
  var cs = new CompressionStream("deflate-raw");
  var stream = new Blob([u8]).stream().pipeThrough(cs);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
/* ZIP có nén DEFLATE: file 3MF nhiều plate (XML lưới) nhỏ đi nhiều lần
   so với lưu thô, nhất là mô hình gần 1 triệu tam giác. */
async function zipWriteAsync(files){
  var enc = new TextEncoder();
  var entries = [];
  for (var i = 0; i < files.length; i++){
    var f = files[i];
    var data = f.data instanceof Uint8Array ? f.data : enc.encode(String(f.data));
    var comp = data, method = 0;
    if (typeof CompressionStream !== "undefined" && data.length > 1024){
      try {
        var deflated = await deflateRaw(data);
        if (deflated.length < data.length){ comp = deflated; method = 8; }
      } catch (err) { /* trình duyệt cũ: lưu thô như trước */ }
    }
    entries.push({ name: f.name, data: data, comp: comp, method: method });
  }
  return zipWriteEntries(entries);
}
function zipWriteEntries(entries){
  var enc = new TextEncoder();
  var chunks = [], central = [], offset = 0;
  entries.forEach(function(f){
    var nameBytes = enc.encode(f.name);
    var data = f.data, comp = f.comp;
    var crc = crc32(data);
    var lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true);
    lh.setUint16(8, f.method, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, comp.length, true); lh.setUint32(22, data.length, true);
    lh.setUint16(26, nameBytes.length, true);
    chunks.push(new Uint8Array(lh.buffer), nameBytes, comp);
    var ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
    ch.setUint16(10, f.method, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, comp.length, true); ch.setUint32(24, data.length, true);
    ch.setUint16(28, nameBytes.length, true); ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), nameBytes);
    offset += 30 + nameBytes.length + comp.length;
  });
  var cdSize = central.reduce(function(s,c){ return s + c.length; }, 0);
  var eo = new DataView(new ArrayBuffer(22));
  eo.setUint32(0, 0x06054b50, true);
  eo.setUint16(8, entries.length, true); eo.setUint16(10, entries.length, true);
  eo.setUint32(12, cdSize, true); eo.setUint32(16, offset, true);
  return new Blob(chunks.concat(central, [new Uint8Array(eo.buffer)]), { type: "application/zip" });
}
function downloadBlob(blob, filename){
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a); a.click();
  setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}

/* ============================================================
   Mô hình chuẩn hoá:
   { name, typeLabel, sizeBytes, positions: Float32Array (soup, 9 số / tam giác),
     triGroup: Uint32Array (chỉ số nhóm gốc / tam giác),
     groups: [{hex, name}], warnings: [..] }
   ============================================================ */
function ModelBuilder(){
  /* Mảng có kiểu, tự nhân đôi dung lượng — file gần 1 triệu tam giác vẫn nạp nhanh, không phình bộ nhớ như mảng số thường. */
  this._pos = new Float32Array(1 << 16);
  this._posLen = 0;
  this._tg = new Uint32Array(1 << 14);
  this._tgLen = 0;
  this.groups = [];
  this._gMap = new Map();
}
Object.defineProperty(ModelBuilder.prototype, "triCount", { get: function(){ return this._tgLen; } });
ModelBuilder.prototype.groupIndex = function(hex, name, exact){
  /* Màu filament / vật liệu khai rõ trong file thì giữ nguyên mã hex,
     chỉ làm tròn màu suy ra từ đỉnh/mặt để tránh nổ số nhóm. */
  var c = hexToRgb(hex);
  var q = exact && c ? rgbToHex(c.r, c.g, c.b) : quantHex(hex);
  var key = q + "|" + (name || "");
  if (this._gMap.has(key)) return this._gMap.get(key);
  var idx = this.groups.length;
  this.groups.push({ hex: q, name: name || ("Màu " + q) });
  this._gMap.set(key, idx);
  return idx;
};
ModelBuilder.prototype.addTri = function(ax,ay,az, bx,by,bz, cx,cy,cz, gi){
  if (this._posLen + 9 > this._pos.length){
    var np = new Float32Array(this._pos.length * 2); np.set(this._pos); this._pos = np;
  }
  if (this._tgLen + 1 > this._tg.length){
    var nt = new Uint32Array(this._tg.length * 2); nt.set(this._tg); this._tg = nt;
  }
  var o = this._posLen;
  this._pos[o]=ax; this._pos[o+1]=ay; this._pos[o+2]=az;
  this._pos[o+3]=bx; this._pos[o+4]=by; this._pos[o+5]=bz;
  this._pos[o+6]=cx; this._pos[o+7]=cy; this._pos[o+8]=cz;
  this._posLen += 9;
  this._tg[this._tgLen++] = gi;
};
ModelBuilder.prototype.build = function(meta){
  var m = meta || {};
  m.positions = this._pos.slice(0, this._posLen);
  m.triGroup = this._tg.slice(0, this._tgLen);
  m.groups = this.groups;
  m.warnings = m.warnings || [];
  return m;
};

/* ---------- STL ---------- */
function parseSTL(buffer, fileName){
  var u8 = new Uint8Array(buffer);
  var head = new TextDecoder().decode(u8.subarray(0, Math.min(512, u8.length)));
  var isAscii = /^\s*solid/i.test(head) && head.indexOf("facet") >= 0;
  var b = new ModelBuilder();
  var warnings = [];
  if (isAscii){
    var text = new TextDecoder().decode(u8);
    var solids = text.split(/\bsolid\b/i).slice(1);
    var anyFacet = false;
    solids.forEach(function(chunk, si){
      var nl = chunk.indexOf("\n");
      var sName = (nl >= 0 ? chunk.slice(0, nl) : "").trim();
      var gi = b.groupIndex(PART_PALETTE[si % PART_PALETTE.length], sName || ("Solid " + (si+1)));
      var verts = [];
      var re = /vertex\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)/g, m;
      while ((m = re.exec(chunk)) !== null) verts.push([parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3])]);
      for (var i=0;i+2<verts.length;i+=3){
        b.addTri(verts[i][0],verts[i][1],verts[i][2], verts[i+1][0],verts[i+1][1],verts[i+1][2], verts[i+2][0],verts[i+2][1],verts[i+2][2], gi);
        anyFacet = true;
      }
    });
    if (!anyFacet) throw new Error("File STL ASCII không có mặt tam giác nào đọc được.");
    if (solids.length > 1)
      warnings.push("STL ASCII có " + solids.length + " solid riêng — mỗi solid được tính là một phần và tô màu phân biệt để anh dễ nhìn (STL không lưu màu thật).");
    else
      warnings.push("STL không có màu — tô ở mục Tô màu.");
    return b.build({ name: fileName, typeLabel: "STL (ASCII)", warnings: warnings });
  }
  /* Binary */
  var dv = new DataView(buffer);
  if (buffer.byteLength < 84) throw new Error("File STL quá nhỏ hoặc hỏng.");
  var count = dv.getUint32(80, true);
  if (84 + count * 50 > buffer.byteLength) throw new Error("File STL binary bị cắt ngắn (khai " + fmtNum(count) + " tam giác nhưng dữ liệu không đủ).");
  var attrs = new Uint16Array(count);
  var raw = [];
  var anyAttr = false, topBit = 0;
  for (var i=0;i<count;i++){
    var o = 84 + i*50;
    var v = [];
    for (var k=0;k<9;k++) v.push(dv.getFloat32(o + 12 + k*4, true));
    raw.push(v);
    var at = dv.getUint16(o + 48, true);
    attrs[i] = at;
    if (at !== 0){ anyAttr = true; if (at & 0x8000) topBit++; }
  }
  var useMagics = !anyAttr || topBit >= count * 0.25;
  var singleGi = -1;
  for (var j=0;j<count;j++){
    var gi2;
    var at2 = attrs[j];
    if (anyAttr && at2 !== 0){
      var r5 = at2 & 31, g5 = (at2>>5) & 31, b5 = (at2>>10) & 31;
      if (!useMagics){ r5 = 31 - r5; g5 = 31 - g5; b5 = 31 - b5; }
      gi2 = b.groupIndex(rgbToHex(r5*255/31, g5*255/31, b5*255/31));
    } else {
      if (singleGi < 0) singleGi = b.groupIndex("#B8BDC4", "Không có màu (STL)");
      gi2 = singleGi;
    }
    var t = raw[j];
    b.addTri(t[0],t[1],t[2], t[3],t[4],t[5], t[6],t[7],t[8], gi2);
  }
  if (!anyAttr)
    warnings.push("STL không có màu — tô ở mục Tô màu.");
  else if (b.groups.length === 1)
    warnings.push("STL binary chỉ có một màu duy nhất ở các mặt, nên chỉ tách được một phần.");
  return b.build({ name: fileName, typeLabel: "STL (binary)", warnings: warnings });
}

/* ---------- OBJ (+ MTL) ---------- */
function parseMTL(text){
  var mats = {}, cur = null;
  text.split(/\r?\n/).forEach(function(line){
    var p = line.trim().split(/\s+/);
    if (p[0] === "newmtl"){ cur = p.slice(1).join(" "); mats[cur] = null; }
    else if (p[0] === "Kd" && cur && p.length >= 4){
      mats[cur] = rgbToHex(parseFloat(p[1])*255, parseFloat(p[2])*255, parseFloat(p[3])*255);
    }
  });
  return mats;
}
function parseOBJ(text, fileName, mtlText){
  var mats = mtlText ? parseMTL(mtlText) : {};
  var verts = [], vcols = [];
  var b = new ModelBuilder();
  var curMat = null, matCount = 0;
  var lines = text.split(/\r?\n/);
  function groupForCurrent(faceVerts){
    for (var i=0;i<faceVerts.length;i++){
      var vc = vcols[faceVerts[i]];
      if (vc) return b.groupIndex(vc);
    }
    if (curMat){
      var hex = mats[curMat];
      if (hex) return b.groupIndex(hex, curMat);
      return b.groupIndex(PART_PALETTE[(matCount-1) % PART_PALETTE.length], curMat);
    }
    return b.groupIndex("#B8BDC4", "Không có màu (OBJ)");
  }
  lines.forEach(function(line){
    var p = line.trim().split(/\s+/);
    if (p[0] === "v" && p.length >= 4){
      verts.push([parseFloat(p[1]), parseFloat(p[2]), parseFloat(p[3])]);
      if (p.length >= 7) vcols.push(rgbToHex(parseFloat(p[4])*255, parseFloat(p[5])*255, parseFloat(p[6])*255));
      else vcols.push(null);
    } else if (p[0] === "usemtl"){
      curMat = p.slice(1).join(" "); matCount++;
    } else if (p[0] === "f" && p.length >= 4){
      var idx = p.slice(1).map(function(tok){
        var n = parseInt(tok.split("/")[0], 10);
        return n < 0 ? verts.length + n : n - 1;
      }).filter(function(n){ return !isNaN(n) && n >= 0 && n < verts.length; });
      if (idx.length < 3) return;
      var gi = groupForCurrent(idx);
      for (var i=1;i+1<idx.length;i++){
        var A = verts[idx[0]], B = verts[idx[i]], C = verts[idx[i+1]];
        b.addTri(A[0],A[1],A[2], B[0],B[1],B[2], C[0],C[1],C[2], gi);
      }
    }
  });
  if (b.triCount === 0) throw new Error("File OBJ không có mặt (face) nào đọc được.");
  var warnings = [];
  var hasVcol = vcols.some(function(c){ return !!c; });
  if (!hasVcol && Object.keys(mats).length === 0 && matCount > 0)
    warnings.push("OBJ có khai vật liệu (usemtl) nhưng không có file .mtl kèm theo hoặc .mtl không có màu Kd — các vật liệu được tô màu phân biệt để tách phần, màu hiển thị không phải màu gốc.");
  if (!hasVcol && matCount === 0)
    warnings.push("OBJ này không có màu đỉnh cũng không có vật liệu — toàn bộ mô hình là một phần duy nhất.");
  return b.build({ name: fileName, typeLabel: "OBJ", warnings: warnings });
}
