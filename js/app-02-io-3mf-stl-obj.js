"use strict";
/* ---------- 3MF ----------
   File project của Bambu Studio / OrcaSlicer dùng Production extension:
   3D/3dmodel.model gần như trống, chỉ chứa <component p:path="/3D/Objects/object_1.model">
   trỏ tới file chứa lưới thật + paint_color từng tam giác. Vì vậy phải đọc
   MỌI file .model trong gói và lần theo p:path, nếu không sẽ mất lưới và mất màu.
   Lưới có thể gần 1 triệu tam giác (XML ~80 MB) nên parse bằng regex quét
   thẳng thay vì DOMParser để tránh đơ / hết bộ nhớ. */
function nextFrame(){ return new Promise(function(r){ requestAnimationFrame(function(){ setTimeout(r, 0); }); }); }
function getAttr(tag, name){
  var m = tag.match(new RegExp("\\b" + name.replace(/[:]/g, "\\:") + "\\s*=\\s*\"([^\"]*)\"")) ||
          tag.match(new RegExp("\\b" + name.replace(/[:]/g, "\\:") + "\\s*=\\s*'([^']*)'"));
  return m ? m[1] : null;
}
/* Ma trận transform của 3MF viết theo quy ước vector hàng:
   x' = x*m00 + y*m10 + z*m20 + m30 ... nên khi đưa vào THREE (vector cột)
   phải chuyển vị phần quay, nếu không mô hình bị lật ngược. */
function parseTransform3MF(str){
  if (!str) return null;
  var n = str.trim().split(/[\s,]+/).map(parseFloat);
  if (n.length !== 12 || n.some(isNaN)) return null;
  var m = new THREE.Matrix4();
  m.set(n[0],n[3],n[6],n[9], n[1],n[4],n[7],n[10], n[2],n[5],n[8],n[11], 0,0,0,1);
  return m;
}
/* paint_color (Bambu/Orca) và slic3rpe:mmu_segmentation (Prusa) dùng chung
   mã hoá TriangleSelector: chuỗi hex đọc từ phải sang trái, mỗi nibble gồm
   2 bit thấp = số cạnh bị chia (0 = lá), 2 bit cao = trạng thái màu.
   Lá: trạng thái 0 = thừa hưởng màu gốc, 1..2 = filament 1..2,
   3 = dấu thoát, nibble kế tiếp z: filament = 3 + z (z<=13),
   z=14 thì hai nibble nữa cho filament >= 17.
   Ví dụ: "4"=filament1, "8"=2, "0C"=3, "1C"=4, "2C"=5, "3C"=6.
   Nút chia (split 1..3) có split+1 nút con — tam giác tô một phần. */
function decodePaintTree(hex){
  var pos = hex.length - 1;
  function next(){
    if (pos < 0) return 0;
    var v = parseInt(hex[pos--], 16);
    return isNaN(v) ? 0 : v;
  }
  function node(depth){
    var code = next();
    var split = code & 3;
    if (split === 0 || depth > 12){
      var s = code >> 2;
      if (s < 3) return { state: s };
      var z = next();
      if (z <= 13) return { state: 3 + z };
      if (z === 14){ var lo = next(), hi = next(); return { state: 17 + (lo | (hi << 4)) }; }
      return { state: 3 + z };
    }
    var children = [];
    for (var i = 0; i < split + 1; i++) children.push(node(depth + 1));
    return { split: split, special: code >> 2, children: children };
  }
  return node(0);
}
function extractFilamentColours(entries){
  var dec = new TextDecoder();
  var keys = Array.from(entries.keys());
  keys.sort(function(a, b){
    var pa = /project_settings\.config$/i.test(a) ? 0 : 1;
    var pb = /project_settings\.config$/i.test(b) ? 0 : 1;
    return pa - pb;
  });
  for (var ki = 0; ki < keys.length; ki++){
    var name = keys[ki], data = entries.get(name);
    if (!/\.(config|json)$/i.test(name) || data.length > 8 * 1024 * 1024) continue;
    var text;
    try { text = dec.decode(data); } catch (e) { continue; }
    try {
      var json = JSON.parse(text);
      var arr = json && json.filament_colour;
      if (Array.isArray(arr) && arr.some(function(c){ return /^#[0-9A-Fa-f]{6}/.test(c || ""); }))
        return arr.map(function(c){ return /^#[0-9A-Fa-f]{6}/.test(c || "") ? c.slice(0, 7) : null; });
    } catch (e) { /* không phải JSON thuần, thử regex bên dưới */ }
    var m = text.match(/"filament_colour"\s*:\s*\[([^\]]*)\]/);
    if (m){
      var cols = m[1].match(/#[0-9A-Fa-f]{6,8}/g);
      if (cols && cols.length) return cols.map(function(c){ return c.slice(0, 7); });
    }
    var m2 = text.match(/filament_colour\s*=\s*([#0-9A-Fa-f;\s]+)/);
    if (m2){
      var cols2 = m2[1].match(/#[0-9A-Fa-f]{6}/g);
      if (cols2 && cols2.length) return cols2;
    }
  }
  return [];
}
function extractObjectExtruders(entries){
  /* model_settings.config: <object id> là object ở file gốc, <part id> là
     object lưới trong 3D/Objects/*.model. Cả hai đều có thể khai extruder. */
  var out = { objects: {}, parts: {} };
  var dec = new TextDecoder();
  entries.forEach(function(data, name){
    if (!/model_settings\.config$/i.test(name)) return;
    var text = dec.decode(data);
    function extruderIn(block){
      var m = block.match(/<metadata\b[^>]*key="extruder"[^>]*value="(\d+)"/) ||
              block.match(/<metadata\b[^>]*value="(\d+)"[^>]*key="extruder"/);
      return m ? parseInt(m[1], 10) : null;
    }
    var oRe = /<object\b([^>]*)>([\s\S]*?)<\/object>/g, om;
    while ((om = oRe.exec(text)) !== null){
      var head = om[2].split(/<part\b/)[0];
      var ex = extruderIn(head);
      if (ex) out.objects[getAttr(om[1], "id")] = ex;
    }
    var pRe = /<part\b([^>]*)>([\s\S]*?)<\/part>/g, pm;
    while ((pm = pRe.exec(text)) !== null){
      var ex2 = extruderIn(pm[2]);
      if (ex2) out.parts[getAttr(pm[1], "id")] = ex2;
    }
  });
  return out;
}

async function parseModelFile(text, path, onProgress){
  var head = text.slice(0, 6000);
  var unitM = head.match(/<model\b[^>]*\bunit="([^"]*)"/);
  var unit = unitM ? unitM[1] : "millimeter";
  var resources = {};
  var bmRe = /<basematerials\b([^>]*)>([\s\S]*?)<\/basematerials>/g, bm;
  while ((bm = bmRe.exec(text)) !== null){
    var items = [], baseRe = /<base\b[^>]*>/g, bt;
    while ((bt = baseRe.exec(bm[2])) !== null)
      items.push({ name: getAttr(bt[0], "name") || "", hex: getAttr(bt[0], "displaycolor") || "#B8BDC4" });
    resources[getAttr(bm[1], "id")] = { type: "base", items: items };
  }
  var cgRe = /<colorgroup\b([^>]*)>([\s\S]*?)<\/colorgroup>/g, cg;
  while ((cg = cgRe.exec(text)) !== null){
    var cItems = [], colRe = /<color\b[^>]*>/g, ct;
    while ((ct = colRe.exec(cg[2])) !== null)
      cItems.push({ name: "", hex: getAttr(ct[0], "color") || "#B8BDC4" });
    resources[getAttr(cg[1], "id")] = { type: "color", items: cItems };
  }

  var objTags = [], oRe = /<object\b[^>]*>/g, om;
  while ((om = oRe.exec(text)) !== null) objTags.push({ tag: om[0], start: om.index, end: om.index + om[0].length });
  var resEnd = text.indexOf("</resources>");
  var objects = {};
  for (var oi = 0; oi < objTags.length; oi++){
    var ot = objTags[oi];
    var segEnd = oi + 1 < objTags.length ? objTags[oi + 1].start : (resEnd > ot.end ? resEnd : text.length);
    var seg = text.slice(ot.end, segEnd);
    var obj = {
      id: getAttr(ot.tag, "id"),
      name: getAttr(ot.tag, "name") || "",
      pid: getAttr(ot.tag, "pid"),
      pindex: parseInt(getAttr(ot.tag, "pindex") || "0", 10) || 0,
      displaycolor: getAttr(ot.tag, "displaycolor"),
      mesh: null, components: []
    };
    if (seg.indexOf("<mesh") >= 0){
      obj.mesh = await parseMeshSegment(seg, path, onProgress);
    } else if (seg.indexOf("<component") >= 0){
      var cRe = /<component\b[^>]*>/g, cm;
      while ((cm = cRe.exec(seg)) !== null){
        obj.components.push({
          path: getAttr(cm[0], "p:path"),
          objectid: getAttr(cm[0], "objectid"),
          transform: getAttr(cm[0], "transform")
        });
      }
    }
    if (obj.id != null) objects[obj.id] = obj;
  }

  var buildItems = [];
  var bIdx = text.indexOf("<build");
  if (bIdx >= 0){
    var bEnd = text.indexOf("</build>", bIdx);
    var bSeg = text.slice(bIdx, bEnd > bIdx ? bEnd : text.length);
    var iRe = /<item\b[^>]*>/g, im;
    while ((im = iRe.exec(bSeg)) !== null){
      buildItems.push({
        objectid: getAttr(im[0], "objectid"),
        transform: getAttr(im[0], "transform"),
        printable: getAttr(im[0], "printable")
      });
    }
  }
  return { path: path, unit: unit, resources: resources, objects: objects, buildItems: buildItems };
}

async function parseMeshSegment(seg, path, onProgress){
  var verts = new Float32Array(1 << 16), vLen = 0;
  function pushVert(x, y, z){
    if (vLen + 3 > verts.length){ var nv = new Float32Array(verts.length * 2); nv.set(verts); verts = nv; }
    verts[vLen++] = x; verts[vLen++] = y; verts[vLen++] = z;
  }
  var vRe = /<vertex\s+x="([-\d.eE+]+)"\s+y="([-\d.eE+]+)"\s+z="([-\d.eE+]+)"\s*\/>/g, vm, vCount = 0;
  while ((vm = vRe.exec(seg)) !== null){
    pushVert(parseFloat(vm[1]), parseFloat(vm[2]), parseFloat(vm[3]));
    if (++vCount % 300000 === 0 && onProgress) await onProgress("Đang đọc đỉnh trong " + path + " (" + fmtNum(vCount) + ") …");
  }
  if (vCount === 0 && seg.indexOf("<vertex") >= 0){
    var gvRe = /<vertex\b[^>]*>/g, gm;
    while ((gm = gvRe.exec(seg)) !== null)
      pushVert(parseFloat(getAttr(gm[0], "x")) || 0, parseFloat(getAttr(gm[0], "y")) || 0, parseFloat(getAttr(gm[0], "z")) || 0);
  }

  var triIdx = new Uint32Array(1 << 16), tLen = 0;
  var triPaint = [], triSeg = [], triPid = [], triP1 = [];
  function pushTri(a, b2, c, tail){
    if (tLen + 3 > triIdx.length){ var nt = new Uint32Array(triIdx.length * 2); nt.set(triIdx); triIdx = nt; }
    triIdx[tLen++] = a; triIdx[tLen++] = b2; triIdx[tLen++] = c;
    if (tail && tail.indexOf("=") >= 0){
      triPaint.push(getAttr(tail, "paint_color"));
      triSeg.push(getAttr(tail, "slic3rpe:mmu_segmentation"));
      triPid.push(getAttr(tail, "pid"));
      var p1 = getAttr(tail, "p1");
      triP1.push(p1 == null ? null : parseInt(p1, 10));
    } else {
      triPaint.push(null); triSeg.push(null); triPid.push(null); triP1.push(null);
    }
  }
  var tRe = /<triangle\s+v1="(\d+)"\s+v2="(\d+)"\s+v3="(\d+)"([^>]*?)\/>/g, tm, tCount = 0;
  while ((tm = tRe.exec(seg)) !== null){
    pushTri(parseInt(tm[1], 10), parseInt(tm[2], 10), parseInt(tm[3], 10), tm[4]);
    if (++tCount % 300000 === 0 && onProgress) await onProgress("Đang đọc tam giác trong " + path + " (" + fmtNum(tCount) + ") …");
  }
  if (tCount === 0 && seg.indexOf("<triangle ") >= 0){
    var gtRe = /<triangle\b[^>]*>/g, gtm;
    while ((gtm = gtRe.exec(seg)) !== null){
      pushTri(parseInt(getAttr(gtm[0], "v1"), 10) || 0, parseInt(getAttr(gtm[0], "v2"), 10) || 0,
        parseInt(getAttr(gtm[0], "v3"), 10) || 0, gtm[0]);
      tCount++;
    }
  }
  return {
    verts: verts.slice(0, vLen),
    triIdx: triIdx.slice(0, tLen),
    triPaint: triPaint, triSeg: triSeg, triPid: triPid, triP1: triP1,
    triCount: tCount
  };
}

async function modelFromZipEntries(entries, fileName, onProgress){
  var modelKeys = [];
  entries.forEach(function(data, name){ if (/\.model$/i.test(name)) modelKeys.push(name); });
  if (!modelKeys.length){
    var stlKey = null, objKey = null, mtlKey = null;
    entries.forEach(function(data, name){
      if (/\.stl$/i.test(name) && !stlKey) stlKey = name;
      if (/\.obj$/i.test(name) && !objKey) objKey = name;
      if (/\.mtl$/i.test(name) && !mtlKey) mtlKey = name;
    });
    if (stlKey) return parseSTL(entries.get(stlKey).buffer, fileName + " → " + stlKey.split("/").pop());
    if (objKey) return parseOBJ(new TextDecoder().decode(entries.get(objKey)), fileName + " → " + objKey.split("/").pop(),
      mtlKey ? new TextDecoder().decode(entries.get(mtlKey)) : null);
    throw new Error("Trong file ZIP không thấy file .model (3MF), .stl hay .obj nào.");
  }

  var filamentColours = extractFilamentColours(entries);
  var extruders = extractObjectExtruders(entries);
  var dec = new TextDecoder();
  var files = {}, fileByLower = {};
  for (var ki = 0; ki < modelKeys.length; ki++){
    var key = modelKeys[ki];
    if (onProgress) await onProgress("Đang đọc " + key + " …");
    files[key] = await parseModelFile(dec.decode(entries.get(key)), key, onProgress);
    fileByLower[key.toLowerCase()] = key;
  }
  var rootKey = fileByLower["3d/3dmodel.model"] || null;
  if (!rootKey){
    for (var ri = 0; ri < modelKeys.length; ri++)
      if (files[modelKeys[ri]].buildItems.length){ rootKey = modelKeys[ri]; break; }
  }
  if (!rootKey) rootKey = modelKeys[0];
  var root = files[rootKey];
  var unitScaleOf = function(unit){
    return { millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, micron: 0.001, meter: 1000 }[unit] || 1;
  };

  var b = new ModelBuilder();
  var warnings = [];
  var ctx = { sawPaint: false, sawSeg: false, sawSplit: false, paintedTris: 0, externalFiles: {}, missing: [] };
  var filamentCache = {};
  function filamentGroup(slot){
    if (filamentCache[slot] != null) return filamentCache[slot];
    var hex = filamentColours[slot - 1] || PART_PALETTE[(slot - 1) % PART_PALETTE.length];
    var gi = b.groupIndex(hex, "Filament " + slot, true);
    filamentCache[slot] = gi;
    return gi;
  }
  /* Màu gốc của một object: extruder khai trong model_settings, rồi tới
     basematerials/colorgroup (pid/pindex), displaycolor, cuối cùng là màu
     thừa hưởng từ object cha (component). Trả -1 nếu không xác định được. */
  function ownBaseGroup(file, obj){
    var extr = file === root ? extruders.objects[obj.id] : extruders.parts[obj.id];
    if (extr) return filamentGroup(extr);
    if (obj.pid && file.resources[obj.pid] && file.resources[obj.pid].items[obj.pindex]){
      var item = file.resources[obj.pid].items[obj.pindex];
      return b.groupIndex(item.hex, item.name || obj.name, true);
    }
    if (obj.displaycolor) return b.groupIndex(obj.displaycolor, obj.name, true);
    return -1;
  }
  function emitPainted(pts, tree, getBaseGi){
    if (!tree.children){
      var gi = tree.state > 0 ? filamentGroup(tree.state) : getBaseGi();
      b.addTri(pts[0][0],pts[0][1],pts[0][2], pts[1][0],pts[1][1],pts[1][2], pts[2][0],pts[2][1],pts[2][2], gi);
      return;
    }
    ctx.sawSplit = true;
    var A = pts[0], B = pts[1], C = pts[2];
    function mid(P, Q){ return [(P[0]+Q[0])/2, (P[1]+Q[1])/2, (P[2]+Q[2])/2]; }
    var subs;
    if (tree.split === 3){
      var mAB = mid(A,B), mBC = mid(B,C), mCA = mid(C,A);
      subs = [[A,mAB,mCA], [mAB,B,mBC], [mCA,mBC,C], [mAB,mBC,mCA]];
    } else if (tree.split === 1){
      var sides = [[A,B,C], [B,C,A], [C,A,B]];
      var s = sides[tree.special % 3], M = mid(s[0], s[1]);
      subs = [[s[0],M,s[2]], [M,s[1],s[2]]];
    } else {
      var G = [(A[0]+B[0]+C[0])/3, (A[1]+B[1]+C[1])/3, (A[2]+B[2]+C[2])/3];
      subs = [[A,B,G], [B,C,G], [C,A,G]];
    }
    for (var i = 0; i < tree.children.length; i++)
      emitPainted(subs[i % subs.length], tree.children[i], getBaseGi);
  }

  async function emitObject(file, oid, matrix, inheritedBaseGi, depth){
    var obj = file.objects[oid];
    if (!obj){
      /* Thử tìm object cùng id ở file .model khác trong gói. */
      for (var k in files){
        if (files[k].objects[oid] && files[k].objects[oid].mesh){ file = files[k]; obj = file.objects[oid]; break; }
      }
    }
    if (!obj || depth > 16){
      if (!obj) ctx.missing.push(file.path + " object " + oid);
      return;
    }
    if (file !== root) ctx.externalFiles[file.path] = true;
    if (obj.mesh){
      var mesh = obj.mesh;
      var us = unitScaleOf(file.unit);
      var e = matrix.elements;
      var tv = new Float32Array(mesh.verts.length);
      for (var vi = 0; vi < mesh.verts.length; vi += 3){
        var x = mesh.verts[vi] * us, y = mesh.verts[vi+1] * us, z = mesh.verts[vi+2] * us;
        tv[vi]   = e[0]*x + e[4]*y + e[8]*z + e[12];
        tv[vi+1] = e[1]*x + e[5]*y + e[9]*z + e[13];
        tv[vi+2] = e[2]*x + e[6]*y + e[10]*z + e[14];
      }
      var baseGi = -1;
      function getBaseGi(){
        if (baseGi < 0){
          baseGi = ownBaseGroup(file, obj);
          if (baseGi < 0) baseGi = inheritedBaseGi;
          if (baseGi < 0) baseGi = b.groupIndex("#B8BDC4", obj.name || "Không có màu (3MF)");
        }
        return baseGi;
      }
      var n = mesh.triCount;
      for (var ti = 0; ti < n; ti++){
        var a = mesh.triIdx[ti*3] * 3, bb = mesh.triIdx[ti*3+1] * 3, c = mesh.triIdx[ti*3+2] * 3;
        if (c + 2 >= tv.length) continue;
        var paint = mesh.triPaint[ti], seg = mesh.triSeg[ti];
        if (paint || seg){
          ctx.paintedTris++;
          if (paint) ctx.sawPaint = true; else ctx.sawSeg = true;
          var tree = decodePaintTree(paint || seg);
          if (!tree.children && tree.state === 0){
            var g0 = getBaseGi();
            b.addTri(tv[a],tv[a+1],tv[a+2], tv[bb],tv[bb+1],tv[bb+2], tv[c],tv[c+1],tv[c+2], g0);
          } else if (!tree.children){
            b.addTri(tv[a],tv[a+1],tv[a+2], tv[bb],tv[bb+1],tv[bb+2], tv[c],tv[c+1],tv[c+2], filamentGroup(tree.state));
          } else {
            emitPainted(
              [[tv[a],tv[a+1],tv[a+2]], [tv[bb],tv[bb+1],tv[bb+2]], [tv[c],tv[c+1],tv[c+2]]],
              tree, getBaseGi);
          }
        } else if (mesh.triPid[ti] || obj.pid){
          var res = file.resources[mesh.triPid[ti] || obj.pid];
          var p1 = mesh.triP1[ti];
          var item2 = res ? res.items[p1 != null ? p1 : obj.pindex] : null;
          var gi2 = item2 ? b.groupIndex(item2.hex, item2.name || obj.name, true) : getBaseGi();
          b.addTri(tv[a],tv[a+1],tv[a+2], tv[bb],tv[bb+1],tv[bb+2], tv[c],tv[c+1],tv[c+2], gi2);
        } else {
          b.addTri(tv[a],tv[a+1],tv[a+2], tv[bb],tv[bb+1],tv[bb+2], tv[c],tv[c+1],tv[c+2], getBaseGi());
        }
        if (ti > 0 && ti % 300000 === 0 && onProgress)
          await onProgress("Đang dựng lưới theo màu (" + fmtNum(ti) + " / " + fmtNum(n) + " tam giác) …");
      }
      return;
    }
    var childBase = ownBaseGroup(file, obj);
    if (childBase < 0) childBase = inheritedBaseGi;
    for (var ci = 0; ci < obj.components.length; ci++){
      var comp = obj.components[ci];
      var targetFile = file;
      if (comp.path){
        var norm = comp.path.replace(/^\//, "");
        var found = fileByLower[norm.toLowerCase()];
        if (found) targetFile = files[found];
        else ctx.missing.push(comp.path);
      }
      var m2 = parseTransform3MF(comp.transform);
      var next = m2 ? matrix.clone().multiply(m2) : matrix;
      await emitObject(targetFile, comp.objectid, next, childBase, depth + 1);
    }
  }

  var items = root.buildItems.filter(function(it){ return it.printable !== "0"; });
  if (!items.length) items = root.buildItems;
  if (items.length){
    for (var ii = 0; ii < items.length; ii++){
      var m = parseTransform3MF(items[ii].transform) || new THREE.Matrix4();
      await emitObject(root, items[ii].objectid, m, -1, 0);
    }
  } else {
    var rootIds = Object.keys(root.objects);
    if (rootIds.length){
      for (var rj = 0; rj < rootIds.length; rj++)
        await emitObject(root, rootIds[rj], new THREE.Matrix4(), -1, 0);
    } else {
      for (var fk in files){
        if (files[fk] === root) continue;
        var ids = Object.keys(files[fk].objects);
        for (var fj = 0; fj < ids.length; fj++)
          if (files[fk].objects[ids[fj]].mesh)
            await emitObject(files[fk], ids[fj], new THREE.Matrix4(), -1, 0);
      }
    }
  }
  if (b.triCount === 0){
    var detail = ctx.missing.length ? " Thiếu file/object được tham chiếu: " + ctx.missing.slice(0, 3).join(", ") + "." : "";
    throw new Error("File 3MF không có lưới tam giác nào đọc được." + detail);
  }
  var extNames = Object.keys(ctx.externalFiles);
  void extNames;
  if (unitScaleOf(root.unit) !== 1)
    warnings.push("Đơn vị " + root.unit + " → mm (×" + unitScaleOf(root.unit) + ").");
  if (ctx.sawPaint)
    warnings.push("Giữ paint_color: " + fmtNum(ctx.paintedTris) + " tam giác.");
  if (ctx.sawSeg)
    warnings.push("Giữ mmu_segmentation: " + fmtNum(ctx.paintedTris) + " tam giác.");
  if (ctx.sawSplit)
    void 0;
  if (!filamentColours.length && (ctx.sawPaint || ctx.sawSeg))
    warnings.push("File thiếu bảng filament — màu hiển thị là màu phân biệt.");
  return b.build({ name: fileName, typeLabel: "3MF", warnings: warnings });
}
