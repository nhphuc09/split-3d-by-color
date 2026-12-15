"use strict";
/* ============================================================
   Phân tích hình học + gộp nhóm
   ============================================================ */
var state = {
  model: null,            /* mô hình gốc */
  analysis: null,         /* {bbox, center, triArea, totalArea, volume, signedVolume, openEdges, adjacency} */
  groups: [],             /* vùng màu LIỀN NHAU: {hex, name, baseName, key, colorKey, tris, triCount, area, centroid} */
  colorGroups: [],        /* nhóm theo màu trước khi chia vùng liền nhau */
  triColorRoot: null,     /* tam giác -> root nhóm màu (sau gộp) */
  triRegionIndex: null,   /* tam giác -> chỉ số vùng liền nhau trong state.groups */
  topology: null, bvh: null,   /* topology + BVH cho tô màu / chọn vùng (dựng lười) */
  hiddenByKey: {}, selectedKey: null, selectAllColor: false,
  viewMode: "color", wireframe: false, explode: 0, viewBottom: false,
  exportFormat: "stl", exportLayout: "plate",
  /* Tách thủ công theo vùng liền nhau; các vùng cùng màu gom chung 1 plate. */
  splits: [],             /* [{id, key=colorKey, hex, name, regionKeys, ops, fragments, pocketSoup, pocketSegments, layout}] */
  splitOps: [],           /* ngăn xếp lần tách để hoàn tác từng lần */
  plateView: "assembled", /* "assembled" | "plates" | "body" | colorKey của plate đã tách */
  activeTool: "split",    /* icon chức năng đang mở ở panel phải */
  bed: { x: 256, y: 256 }, /* khổ bàn in khi xuất 3MF */
  extraPocketSoup: new Float32Array(0), /* hốc của plate đã bị kéo hết mảnh sang plate khác */
  /* Đoạn hốc bù: {length, offset, hex, ownerRegionKey, fillId, consumed}.
     Phần bù thuộc về vùng bao quanh (ownerRegionKey) và nhập chung
     thành một khối với vùng đó: tách tiếp vùng bao quanh thì phần bù
     đi cùng thành một plug (consumed = true, không còn ở thân chính). */
  extraPocketSegments: [],
  /* Độ hở + khớp nối trụ mặc định TẮT: plug khít, không chốt.
     Anh bật khi cần ở panel Tách màu. */
  splitParams: { areaPct: 67, depth: 2.1, clearanceOn: false, clearance: 0.15,
    jointOn: false, jointDiameter: 2, jointCount: "auto", jointHeight: 0,
    cutMode: "flat", cutStyle: "plug" },
  workRev: 0, savedRev: 0, /* đếm thay đổi chưa xuất file: workRev != savedRev là chưa lưu */
  prepared: null,         /* {key, prep, thickness, flatness} của vùng đang chọn chưa tách */
  selectToken: 0,
  busy: false,
  paint: {
    active: false, tool: "smart", eraser: false,
    palette: [], activeIndex: 0,
    edgeAngle: 10, brushSize: 4, heightBand: 5, fillTrim: 1,
    originalTriGroup: null, undoStack: [], paintedCount: 0,
    hoverKey: null, stroke: null
  }
};
/* ============================================================
   Cảnh báo chưa lưu file
   Có việc chưa lưu = đã tách plate / đã tô màu mà chưa xuất file
   đầy đủ (3MF đủ plate, ZIP các plate, hoặc 3MF đã tô) kể từ lần
   thay đổi cuối. Xuất lẻ 1 plate chưa tính là đã lưu.
   - Đóng tab / tải lại trang: trình duyệt hiện cảnh báo gốc
     (beforeunload). Bản .exe Tauri: chặn sự kiện đóng cửa sổ,
     hiện hộp thoại này; vỏ Rust cũng hỏi được qua
     window.__tach3dHasUnsavedWork().
   - Mở file khác (chọn file, kéo thả, mô hình mẫu): hộp thoại
     Lưu file trước / Bỏ thay đổi / Ở lại.
   ============================================================ */
function hasUnsavedWork(){
  return !!state.model && state.workRev !== state.savedRev &&
    (state.splits.length > 0 || state.paint.paintedCount > 0);
}
function unsavedWorkSummary(){
  var parts = [];
  if (state.splits.length)
    parts.push("đã tách " + (state.splits.length + 1) + " plate");
  if (state.paint.paintedCount > 0)
    parts.push("đã tô " + fmtNum(state.paint.paintedCount) + " tam giác");
  return parts.join(" · ");
}
function renderUnsavedChip(){
  var chip = $("unsavedChip");
  if (chip) chip.classList.toggle("show", hasUnsavedWork());
  var base = "Tách 3D theo màu";
  document.title = (hasUnsavedWork() ? "● " : "") + base;
}
function markWorkChanged(){
  state.workRev++;
  renderUnsavedChip();
}
function markWorkSaved(){
  state.savedRev = state.workRev;
  renderUnsavedChip();
}
window.__tach3dHasUnsavedWork = hasUnsavedWork;
window.addEventListener("beforeunload", function(e){
  if (!hasUnsavedWork()) return;
  e.preventDefault();
  e.returnValue = "";
});
var unsavedPending = null;   /* {type:"load",files} | {type:"sample",run} | {type:"close"} */
var unsavedAllowClose = false;
function showUnsavedDialog(pending){
  unsavedPending = pending;
  var name = state.model && state.model.name ? state.model.name : "file hiện tại";
  var what = pending.type === "close"
    ? "Đóng phần mềm lúc này sẽ mất phần việc đó."
    : "Mở file khác lúc này sẽ mất phần việc đó.";
  $("unsavedText").innerHTML = "";
  var b = document.createElement("b"); b.textContent = name;
  $("unsavedText").appendChild(b);
  $("unsavedText").appendChild(document.createTextNode(
    " — " + unsavedWorkSummary() + " nhưng chưa xuất file. " + what));
  $("btnUnsavedDiscard").textContent = pending.type === "close"
    ? "Đóng, bỏ thay đổi" : "Mở file mới, bỏ thay đổi";
  $("btnUnsavedSave").disabled = false;
  $("unsavedMsg").textContent = "";
  $("unsavedOverlay").classList.add("show");
  $("btnUnsavedSave").focus();
}
function hideUnsavedDialog(){
  unsavedPending = null;
  $("unsavedOverlay").classList.remove("show");
}
/* Trả true nếu được đi tiếp ngay; false nếu đã hiện hộp thoại chờ chọn. */
function guardUnsavedWork(pending){
  if (!hasUnsavedWork()) return true;
  if (state.busy) return false;
  showUnsavedDialog(pending);
  return false;
}
function runUnsavedPending(pending){
  if (!pending) return;
  if (pending.type === "load") loadFiles(pending.files, true);
  else if (pending.type === "sample") pending.run();
  else if (pending.type === "close") closeAppWindow();
}
function closeAppWindow(){
  unsavedAllowClose = true;
  var t = window.__TAURI__;
  var win = t && t.window && t.window.getCurrentWindow
    ? t.window.getCurrentWindow() : null;
  if (win && win.close){ win.close(); return; }
  window.close();
}
async function saveWorkThenContinue(){
  var pending = unsavedPending;
  if (!pending) return;
  $("btnUnsavedSave").disabled = true;
  $("unsavedMsg").textContent = "";
  var ok = state.splits.length
    ? await exportMultiPlate3MF()
    : await exportPainted3MF();
  if (ok && !hasUnsavedWork()){
    hideUnsavedDialog();
    runUnsavedPending(pending);
    return;
  }
  $("btnUnsavedSave").disabled = false;
  $("unsavedMsg").textContent =
    "Chưa xuất được file — phần việc vẫn còn nguyên, chưa mất gì.";
}
function bindUnsavedUI(){
  $("btnUnsavedSave").addEventListener("click", saveWorkThenContinue);
  $("btnUnsavedDiscard").addEventListener("click", function(){
    var pending = unsavedPending;
    hideUnsavedDialog();
    /* Bỏ thay đổi: coi như đã lưu để không hỏi lại lần nữa. */
    markWorkSaved();
    runUnsavedPending(pending);
  });
  $("btnUnsavedCancel").addEventListener("click", hideUnsavedDialog);
  $("unsavedOverlay").addEventListener("click", function(e){
    if (e.target === this) hideUnsavedDialog();
  });
  document.addEventListener("keydown", function(e){
    if (e.key === "Escape" && unsavedPending) hideUnsavedDialog();
  });
  /* Bản .exe Tauri: bấm X đóng cửa sổ thì hỏi trước khi đóng.
     Cần quyền core:window:allow-close trong capabilities của vỏ
     Tauri; thiếu quyền thì bỏ qua, beforeunload vẫn đỡ phần nào. */
  try {
    var t = window.__TAURI__;
    var win = t && t.window && t.window.getCurrentWindow
      ? t.window.getCurrentWindow() : null;
    if (win && win.onCloseRequested){
      var p = win.onCloseRequested(function(e){
        if (unsavedAllowClose || !hasUnsavedWork()) return;
        e.preventDefault();
        showUnsavedDialog({ type: "close" });
      });
      if (p && p.catch) p.catch(function(){});
    }
  } catch (err) { /* bản web: không có Tauri */ }
}
function splitByKey(key){   /* theo colorKey của plate */
  for (var i = 0; i < state.splits.length; i++)
    if (state.splits[i].key === key) return state.splits[i];
  return null;
}
function splitForRegion(regionKey){
  for (var i = 0; i < state.splits.length; i++)
    if (state.splits[i].regionKeys.indexOf(regionKey) >= 0) return state.splits[i];
  return null;
}
function regionByKey(key){
  for (var i = 0; i < state.groups.length; i++)
    if (state.groups[i].key === key) return state.groups[i];
  return null;
}
function plateNumberOf(split){ return state.splits.indexOf(split) + 2; }
/* Mọi đoạn hốc bù kèm soup của nó, theo thứ tự thân chính: từng plate
   rồi phần extra (plate đã bị kéo hết mảnh đi). Đoạn đã consumed là
   phần bù đã đi cùng plug của vùng bao quanh, không còn ở thân. */
function allFillSegments(){
  var out = [];
  state.splits.forEach(function(split){
    var offset = 0;
    (split.pocketSegments || []).forEach(function(seg){
      var off = seg.offset != null ? seg.offset : offset;
      out.push({ seg: seg, split: split,
        soup: split.pocketSoup.subarray(off, off + seg.length) });
      offset = off + seg.length;
    });
  });
  var eOffset = 0;
  (state.extraPocketSegments || []).forEach(function(seg){
    var off = seg.offset != null ? seg.offset : eOffset;
    out.push({ seg: seg, split: null,
      soup: state.extraPocketSoup.subarray(off, off + seg.length) });
    eOffset = off + seg.length;
  });
  return out;
}
function activeFillSegments(){
  return allFillSegments().filter(function(f){ return !f.seg.consumed; });
}
/* Phần bù đang nhập vào các vùng này (chưa tách vùng bao quanh). */
function fillsForRegions(regions){
  var keys = {};
  (regions || []).forEach(function(r){ keys[r.key] = true; });
  return activeFillSegments().filter(function(f){
    return f.seg.ownerRegionKey && keys[f.seg.ownerRegionKey];
  });
}
function findFillSegment(fillId){
  var all = allFillSegments();
  for (var i = 0; i < all.length; i++)
    if (all[i].seg.fillId === fillId) return all[i];
  return null;
}
function concatSoups(soups){
  var total = soups.reduce(function(s, a){ return s + a.length; }, 0);
  var out = new Float32Array(total);
  var w = 0;
  soups.forEach(function(a){ out.set(a, w); w += a.length; });
  return out;
}
/* Tên màu / vùng lấy từ file người dùng tải lên: luôn escape trước khi
   đưa vào innerHTML, màu chỉ nhận dạng hex chặt. */
function escHtml(v){
  return String(v == null ? "" : v)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function safeHex(v){
  return /^#[0-9A-Fa-f]{6}$/.test(v || "") ? v : "#8B96A5";
}
function fmtVi(v, digits){
  return Number(v).toLocaleString("vi-VN", { minimumFractionDigits: digits || 0, maximumFractionDigits: digits || 0 });
}

function analyzeModel(model){
  var pos = model.positions, n = model.triGroup.length;
  var min = [Infinity,Infinity,Infinity], max = [-Infinity,-Infinity,-Infinity];
  var triArea = new Float32Array(n);
  var totalArea = 0, vol6 = 0;
  for (var i=0;i<n;i++){
    var o = i*9;
    var ax=pos[o],ay=pos[o+1],az=pos[o+2], bx=pos[o+3],by=pos[o+4],bz=pos[o+5], cx=pos[o+6],cy=pos[o+7],cz=pos[o+8];
    var ux=bx-ax, uy=by-ay, uz=bz-az, vx=cx-ax, vy=cy-ay, vz=cz-az;
    var nx=uy*vz-uz*vy, ny=uz*vx-ux*vz, nz=ux*vy-uy*vx;
    var area = 0.5*Math.sqrt(nx*nx+ny*ny+nz*nz);
    triArea[i] = area; totalArea += area;
    vol6 += ax*(by*cz-bz*cy) - ay*(bx*cz-bz*cx) + az*(bx*cy-by*cx);
    for (var k=0;k<9;k+=3){
      var x=pos[o+k], y=pos[o+k+1], z=pos[o+k+2];
      if (x<min[0])min[0]=x; if (y<min[1])min[1]=y; if (z<min[2])min[2]=z;
      if (x>max[0])max[0]=x; if (y>max[1])max[1]=y; if (z>max[2])max[2]=z;
    }
  }
  var result = {
    bboxMin: min, bboxMax: max,
    dims: [max[0]-min[0], max[1]-min[1], max[2]-min[2]],
    center: [(min[0]+max[0])/2, (min[1]+max[1])/2, (min[2]+max[2])/2],
    triArea: triArea, totalArea: totalArea,
    volume: Math.abs(vol6)/6, signedVolume: vol6/6,
    openEdges: null, adjacency: null
  };
  /* Hàn đỉnh theo toạ độ làm tròn -> cạnh kề giữa các nhóm + cạnh hở.
     Chỉ làm khi mô hình không quá lớn để tránh đơ máy. */
  if (n <= 250000){
    var vMap = new Map(), vIds = new Int32Array(n*3);
    var nextId = 0;
    for (var t=0;t<n;t++){
      for (var c=0;c<3;c++){
        var oo = t*9 + c*3;
        var key = Math.round(pos[oo]*1000) + "," + Math.round(pos[oo+1]*1000) + "," + Math.round(pos[oo+2]*1000);
        var id = vMap.get(key);
        if (id === undefined){ id = nextId++; vMap.set(key, id); }
        vIds[t*3+c] = id;
      }
    }
    var edgeCount = new Map(), adj = new Map();
    function edgeKey(a,b2){ return a < b2 ? a + "_" + b2 : b2 + "_" + a; }
    for (var t2=0;t2<n;t2++){
      var g = model.triGroup[t2];
      var vs = [vIds[t2*3], vIds[t2*3+1], vIds[t2*3+2]];
      for (var e=0;e<3;e++){
        var ek = edgeKey(vs[e], vs[(e+1)%3]);
        edgeCount.set(ek, (edgeCount.get(ek) || 0) + 1);
        var other = null;
        /* ghi nhận cặp nhóm kề qua cạnh: lưu tạm trên map cạnh -> nhóm đầu tiên */
        var prev = adj.get("e|" + ek);
        if (prev === undefined) adj.set("e|" + ek, g);
        else if (prev !== g){
          var pk = prev < g ? prev + "|" + g : g + "|" + prev;
          adj.set(pk, (adj.get(pk) || 0) + 1);
        }
      }
    }
    var open = 0;
    edgeCount.forEach(function(cnt){ if (cnt === 1) open++; });
    result.openEdges = open;
    var adjClean = new Map();
    adj.forEach(function(v,k){ if (k.indexOf("e|") !== 0) adjClean.set(k, v); });
    result.adjacency = adjClean;
  }
  return result;
}

/* Gộp nhóm gốc -> nhóm cuối theo ngưỡng màu + ngưỡng vùng nhỏ */
function computeGroups(){
  var model = state.model, an = state.analysis;
  if (typeof _surroundCache !== "undefined")
    _surroundCache = { key: null, value: null };
  if (!model) { state.groups = []; return; }
  var mergeT = 0, speckT = 0; /* gộp màu/vùng nhỏ: không còn panel riêng */
  var G = model.groups.length;
  var parent = [];
  for (var i=0;i<G;i++) parent.push(i);
  function find(x){ while (parent[x] !== x){ parent[x] = parent[parent[x]]; x = parent[x]; } return x; }
  function union(a,b){ a=find(a); b=find(b); if (a!==b) parent[b]=a; }
  if (mergeT > 0){
    var rgbs = model.groups.map(function(g){ return hexToRgb(g.hex); });
    for (var a=0;a<G;a++) for (var b2=a+1;b2<G;b2++){
      var dr = rgbs[a].r-rgbs[b2].r, dg = rgbs[a].g-rgbs[b2].g, db = rgbs[a].b-rgbs[b2].b;
      if (Math.sqrt(dr*dr+dg*dg+db*db) <= mergeT) union(a,b2);
    }
  }
  /* nhóm tạm theo root của union-find */
  var tmp = new Map();   /* root -> {tris, triCount, area, areaByMember} */
  function getTmp(root){
    if (!tmp.has(root)) tmp.set(root, { tris: [], triCount: 0, area: 0, areaByMember: {} });
    return tmp.get(root);
  }
  var origToRoot = new Int32Array(G);
  for (var m=0;m<G;m++) origToRoot[m] = find(m);
  for (var t=0;t<model.triGroup.length;t++){
    var og = model.triGroup[t], root = origToRoot[og];
    var tg = getTmp(root);
    tg.tris.push(t); tg.triCount++; tg.area += an.triArea[t];
    tg.areaByMember[og] = (tg.areaByMember[og] || 0) + an.triArea[t];
  }
  /* kề nhau giữa các root, tổng hợp từ kề nhau giữa các nhóm gốc */
  var adjRoot = new Map();
  if (an.adjacency){
    an.adjacency.forEach(function(cnt, key){
      var parts = key.split("|");
      var ra = origToRoot[parseInt(parts[0],10)], rb = origToRoot[parseInt(parts[1],10)];
      if (ra === rb) return;
      var k = ra < rb ? ra + "|" + rb : rb + "|" + ra;
      adjRoot.set(k, (adjRoot.get(k) || 0) + cnt);
    });
  }
  /* Gộp vùng nhỏ: lặp lại, mỗi lần gộp nhóm nhỏ nhất vào nhóm kề lớn nhất */
  if (speckT > 0){
    var guard = 0;
    while (guard++ < 200){
      var smallRoot = null, smallGrp = null;
      tmp.forEach(function(g, root){
        if (g.triCount > 0 && g.triCount < speckT && (!smallGrp || g.triCount < smallGrp.triCount)){ smallGrp = g; smallRoot = root; }
      });
      if (!smallGrp) break;
      var bestTarget = null, bestScore = -1;
      adjRoot.forEach(function(cnt, key){
        var parts = key.split("|"); var ra = parseInt(parts[0],10), rb = parseInt(parts[1],10);
        var other = ra === smallRoot ? rb : (rb === smallRoot ? ra : null);
        if (other != null && tmp.has(other) && tmp.get(other).triCount > 0 && cnt > bestScore){ bestScore = cnt; bestTarget = other; }
      });
      if (bestTarget == null){
        tmp.forEach(function(g, root){
          if (root !== smallRoot && g.triCount > 0 && (!bestTarget || g.triCount > tmp.get(bestTarget).triCount)) bestTarget = root;
        });
      }
      if (bestTarget == null) break;
      var tgt = tmp.get(bestTarget);
      smallGrp.tris.forEach(function(ti){ tgt.tris.push(ti); });
      tgt.triCount += smallGrp.triCount; tgt.area += smallGrp.area;
      Object.keys(smallGrp.areaByMember).forEach(function(k){
        tgt.areaByMember[k] = (tgt.areaByMember[k] || 0) + smallGrp.areaByMember[k];
      });
      /* chuyển quan hệ kề của nhóm nhỏ sang nhóm đích */
      var newAdj = new Map();
      adjRoot.forEach(function(cnt, key){
        var parts = key.split("|"); var ra = parseInt(parts[0],10), rb = parseInt(parts[1],10);
        if (ra === smallRoot) ra = bestTarget;
        if (rb === smallRoot) rb = bestTarget;
        if (ra === rb) return;
        var k = ra < rb ? ra + "|" + rb : rb + "|" + ra;
        newAdj.set(k, (newAdj.get(k) || 0) + cnt);
      });
      adjRoot = newAdj;
      tmp.delete(smallRoot);
    }
  }
  var out = [];
  var pos = model.positions;
  tmp.forEach(function(tg){
    if (tg.triCount === 0) return;
    var best = -1, bestArea = -1;
    Object.keys(tg.areaByMember).forEach(function(k){
      if (tg.areaByMember[k] > bestArea){ bestArea = tg.areaByMember[k]; best = parseInt(k,10); }
    });
    out.push({ hex: model.groups[best].hex, name: model.groups[best].name,
      key: model.groups[best].hex + "|" + model.groups[best].name,
      tris: tg.tris, triCount: tg.triCount, area: tg.area });
  });
  out.sort(function(a,b){ return b.area - a.area; });
  state.colorGroups = out;
  /* Root nhóm màu của từng tam giác (cho tô vùng / chia vùng liền nhau). */
  state.triColorRoot = new Int32Array(model.triGroup.length);
  for (var tt = 0; tt < model.triGroup.length; tt++)
    state.triColorRoot[tt] = origToRoot[model.triGroup[tt]];
  /* root -> colorGroup để BFS theo root khi đã có topology */
  var rootOfColorGroup = new Map();
  tmp.forEach(function(tg, root){
    var best = -1, bestArea = -1;
    Object.keys(tg.areaByMember).forEach(function(k){
      if (tg.areaByMember[k] > bestArea){ bestArea = tg.areaByMember[k]; best = parseInt(k,10); }
    });
    rootOfColorGroup.set(model.groups[best].hex + "|" + model.groups[best].name, root);
  });

  /* Chia mỗi màu thành các VÙNG LIỀN NHAU: cùng màu nhưng rời nhau là
     vùng khác nhau, để mỗi lần tách tính mặt chiếu riêng cho vùng đó. */
  var regions = [];
  out.forEach(function(cg){
    var comps = null, huge = false;
    if (state.topology){
      comps = componentsViaTopology(cg, rootOfColorGroup.get(cg.key));
    } else if (cg.triCount <= 350000){
      comps = SplitEngine.connectedComponents(pos, cg.tris, an.triArea);
    } else {
      /* Màu quá lớn (thân chính gần 1 triệu tam giác): tạm để một vùng,
         bấm thẳng vào mẫu sẽ chia đúng vùng liền nhau tại điểm bấm. */
      comps = [cg.tris]; huge = true;
    }
    comps.forEach(function(compTris, ci){
      var cx=0, cy=0, cz=0, wsum=0, area=0, minTri=Infinity;
      compTris.forEach(function(ti){
        var o = ti*9, w = an.triArea[ti];
        cx += (pos[o]+pos[o+3]+pos[o+6])/3 * w;
        cy += (pos[o+1]+pos[o+4]+pos[o+7])/3 * w;
        cz += (pos[o+2]+pos[o+5]+pos[o+8])/3 * w;
        wsum += w; area += w;
        if (ti < minTri) minTri = ti;
      });
      if (wsum > 0){ cx/=wsum; cy/=wsum; cz/=wsum; }
      regions.push({
        hex: cg.hex, baseName: cg.name,
        name: comps.length > 1 ? cg.name + " " + (ci + 1) : cg.name,
        key: cg.key + "#r" + minTri, colorKey: cg.key,
        tris: compTris, triCount: compTris.length, area: area,
        centroid: [cx,cy,cz], regionIndex: ci + 1, regionCount: comps.length,
        huge: huge
      });
    });
  });
  regions.sort(function(a,b){ return b.area - a.area; });
  state.groups = regions;
  state.triRegionIndex = new Int32Array(model.triGroup.length);
  regions.forEach(function(g, gi){
    g.tris.forEach(function(ti){ state.triRegionIndex[ti] = gi; });
  });
}
/* Vùng liền nhau của một màu bằng BFS trên topology đã dựng. */
function componentsViaTopology(cg, root){
  var topo = state.topology;
  var visited = new Uint8Array(state.model.triGroup.length);
  var comps = [];
  cg.tris.forEach(function(seed){
    if (visited[seed]) return;
    var comp = [];
    var stack = [seed];
    visited[seed] = 1;
    while (stack.length){
      var t = stack.pop();
      comp.push(t);
      for (var e = 0; e < 3; e++){
        var nb = topo.neighbors[t*3+e];
        if (nb < 0 || visited[nb]) continue;
        if (state.triColorRoot[nb] !== root) continue;
        visited[nb] = 1;
        stack.push(nb);
      }
    }
    comps.push(comp);
  });
  comps.sort(function(a,b){ return b.length - a.length; });
  return comps;
}
/* Dựng topology + BVH (lười, một lần cho mỗi model) cho tô màu và
   chia vùng liền nhau trên model lớn. */
function ensureTopology(done){
  if (state.topology && state.bvh){ if (done) done(); return; }
  if (!state.model) return;
  setStatus(L("Đang dựng lưới kề để tô màu / chia vùng liền nhau (", "Building adjacency mesh for paint / contiguous regions (") +
    fmtNum(state.model.triGroup.length) + L(" tam giác) …", " triangles) …"), true);
  setTimeout(function(){
    try {
      state.topology = PaintEngine.buildTopology(state.model.positions, state.model.triGroup.length);
      state.bvh = PaintEngine.buildBVH(state.topology);
      setStatus("");
      if (done) done();
    } catch (err){
      console.error(err);
      setStatus(L("Không dựng được lưới kề cho tô màu: ", "Could not build adjacency mesh for paint: ") + (err && err.message ? err.message : err));
    }
  }, 30);
}
