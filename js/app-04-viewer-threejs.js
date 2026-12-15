"use strict";
/* ============================================================
   Khung xem 3D (Three.js) + điều khiển xoay / zoom / pan tự viết
   ============================================================ */
var renderer, scene, camera, modelGroup, gridHelper, overlayGroup, paintOverlayGroup, plateOutline, plateGuidesGroup;
var plateGuidesSig = "";
var orbit = { theta: 0.7, phi: 1.05, radius: 200, target: null };
function initViewer(){
  var vp = $("viewport");
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  vp.insertBefore(renderer.domElement, vp.firstChild);
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(42, 1, 0.1, 20000);
  orbit.target = new THREE.Vector3(0,0,0);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x35383f, 0.95));
  var d1 = new THREE.DirectionalLight(0xffffff, 0.75); d1.position.set(120, 180, 90); scene.add(d1);
  var d2 = new THREE.DirectionalLight(0xdfe8ff, 0.35); d2.position.set(-140, -60, -120); scene.add(d2);
  modelGroup = new THREE.Group(); scene.add(modelGroup);
  overlayGroup = new THREE.Group(); scene.add(overlayGroup);
  paintOverlayGroup = new THREE.Group(); scene.add(paintOverlayGroup);
  /* Mỗi plate một bàn in riêng (lưới + viền + tên) trong cùng một
     không gian view kiểu Bambu Studio. */
  plateGuidesGroup = new THREE.Group();
  scene.add(plateGuidesGroup);
  resizeViewer();
  new ResizeObserver(resizeViewer).observe(vp);
  bindOrbit(renderer.domElement);
  (function loop(){ requestAnimationFrame(loop); updateCamera(); renderer.render(scene, camera); })();
}
function resizeViewer(){
  var vp = $("viewport");
  var w = vp.clientWidth, h = vp.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}
function updateCamera(){
  var sp = Math.sin(orbit.phi), r = orbit.radius;
  camera.position.set(
    orbit.target.x + r * sp * Math.cos(orbit.theta),
    orbit.target.y + r * sp * Math.sin(orbit.theta),
    orbit.target.z + r * Math.cos(orbit.phi)
  );
  camera.up.set(0, 0, 1);
  camera.lookAt(orbit.target);
  /* Mặt gần/xa bám theo khoảng cách xem: tỉ lệ xa/gần nhỏ thì độ
     chính xác chiều sâu cao, thành + đáy hốc lệch plug 0,05 mm khi
     tắt khe hở không còn lẫn màu (z-fighting) với plug ở view lắp
     ráp ngay lần tách đầu tiên. Trước đây near = diag/1000,
     far = diag*60 nên hai mặt cách nhau 0,02–0,05 mm vẫn lẫn. */
  var diag = state.analysis
    ? Math.sqrt(state.analysis.dims[0]**2 + state.analysis.dims[1]**2 +
        state.analysis.dims[2]**2)
    : 100;
  var wantNear = Math.max(r / 20, 0.01);
  var wantFar = r * 20 + diag * 4 + 100;
  if (Math.abs(camera.near - wantNear) / wantNear > 0.2 ||
      Math.abs(camera.far - wantFar) / wantFar > 0.2){
    camera.near = wantNear; camera.far = wantFar;
    camera.updateProjectionMatrix();
  }
}
/* Xếp mọi plate cạnh nhau trong cùng một không gian view: Plate 1 thân
   chính và từng plate màu, mỗi plate một bàn in có lưới + tên riêng,
   như Bambu Studio. Trả về tâm từng plate để đặt mesh và vẽ bàn in. */
function computePlateLayout(){
  var items = [];
  var bb = bodyBBox();
  items.push({ key: "body", split: null, label: "Plate 1 · " + L("Thân chính", "Main body"), hex: "#8B96A5",
    w: Math.max(bb.dims[0] + 16, 30), d: Math.max(bb.dims[1] + 16, 30), h: bb.dims[2] });
  state.splits.forEach(function(split){
    var dims = split.layout.bbox.dims;
    items.push({ key: split.key, split: split,
      label: "Plate " + plateNumberOf(split) + " · " + split.name, hex: split.hex,
      w: Math.max(dims[0] + 16, 30), d: Math.max(dims[1] + 16, 30), h: dims[2] });
  });
  var totalArea = items.reduce(function(sum, it){ return sum + it.w * it.d; }, 0);
  var maxW = Math.max.apply(null, items.map(function(it){ return it.w; }));
  var gap = clamp(Math.max(maxW, Math.max.apply(null, items.map(function(it){ return it.d; }))) * 0.14, 14, 42);
  var rowWidth = Math.max(maxW, Math.sqrt(totalArea) * 1.55);
  var x = 0, y = 0, rowDepth = 0, maxX = 0;
  items.forEach(function(it){
    if (x > 0 && x + it.w > rowWidth){ x = 0; y += rowDepth + gap; rowDepth = 0; }
    it.cx = x + it.w / 2; it.cy = y + it.d / 2;
    x += it.w + gap;
    rowDepth = Math.max(rowDepth, it.d);
    maxX = Math.max(maxX, x - gap);
  });
  var totalDepth = y + rowDepth;
  var maxH = 0;
  items.forEach(function(it){
    it.cx -= maxX / 2; it.cy -= totalDepth / 2;
    maxH = Math.max(maxH, it.h || 0);
  });
  return { items: items, gap: gap,
    bbox: { center: [0, 0, maxH / 2], dims: [maxX, totalDepth, Math.max(maxH, 1)] } };
}
function plateItemOf(layout, key){
  for (var i = 0; i < layout.items.length; i++)
    if (layout.items[i].key === key) return layout.items[i];
  return layout.items[0];
}
function offsetMatrixArray(offset, baseArray){
  var m = new THREE.Matrix4().makeTranslation(offset[0], offset[1], 0);
  if (baseArray) m.multiply(new THREE.Matrix4().fromArray(baseArray));
  return m.toArray();
}
/* Khung bao của nội dung đang xem, theo tab plate hiện tại. */
function currentViewBBox(){
  var an = state.analysis;
  if (!an) return null;
  if (state.plateView === "plates") return computePlateLayout().bbox;
  if (state.plateView === "body"){
    var bb = bodyBBox();
    return { center: [0, 0, bb.dims[2] / 2], dims: bb.dims };
  }
  var split = state.plateView !== "assembled" ? splitByKey(state.plateView) : null;
  if (split){
    var d = split.layout.bbox.dims;
    return { center: [0, 0, d[2] / 2], dims: d };
  }
  return { center: an.center, dims: an.dims };
}
function fitView(resetAngles){
  if (!state.analysis) return;
  var view = currentViewBBox();
  orbit.target.set(view.center[0], view.center[1], view.center[2]);
  var diag = Math.sqrt(view.dims[0]*view.dims[0] + view.dims[1]*view.dims[1] + view.dims[2]*view.dims[2]);
  orbit.radius = Math.max(diag * 1.15, 10);
  if (resetAngles !== false){ orbit.theta = 0.7; orbit.phi = 1.05; }
  /* near/far chặt quanh mẫu (xem updateCamera): giữ độ chính xác
     chiều sâu để hốc bù không lẫn màu với plug khi tắt khe hở. */
  camera.near = Math.max(orbit.radius / 20, 0.01);
  camera.far = orbit.radius * 20 + diag * 4 + 100;
  camera.updateProjectionMatrix();
  updatePlateGuides();
}
function disposeGroupChildren(group){
  while (group.children.length){
    var ch = group.children[0];
    if (ch.geometry) ch.geometry.dispose();
    if (ch.material){
      if (ch.material.map) ch.material.map.dispose();
      ch.material.dispose();
    }
    group.remove(ch);
  }
}
function plateLabelSprite(label, hex, rectW){
  var canvas = document.createElement("canvas");
  canvas.width = 640; canvas.height = 104;
  var ctx = canvas.getContext("2d");
  ctx.fillStyle = "rgba(16,19,24,0.90)";
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(4, 4, 632, 96, 22); else ctx.rect(4, 4, 632, 96);
  ctx.fill();
  ctx.fillStyle = hex;
  ctx.beginPath(); ctx.arc(52, 52, 24, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.35)"; ctx.lineWidth = 3; ctx.stroke();
  ctx.fillStyle = "#EEF1F5";
  ctx.font = "600 40px 'Be Vietnam Pro', sans-serif";
  ctx.textBaseline = "middle";
  var text = label;
  while (ctx.measureText(text).width > 520 && text.length > 4) text = text.slice(0, -2);
  if (text !== label) text = text.slice(0, -1) + "…";
  ctx.fillText(text, 96, 54);
  var tex = new THREE.CanvasTexture(canvas);
  var sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: tex, transparent: true, depthTest: false, depthWrite: false
  }));
  var w = clamp(rectW * 0.5, 26, 54);
  sprite.scale.set(w, w * 104 / 640, 1);
  sprite.renderOrder = 40;
  return sprite;
}
function addPlateGuide(cx, cy, z, w, d, label, hex, active){
  var step = Math.max(w, d) > 240 ? 25 : 10;
  var pts = [];
  for (var gx = -w / 2; gx <= w / 2 + 0.01; gx += step)
    pts.push(cx + gx, cy - d / 2, z, cx + gx, cy + d / 2, z);
  for (var gy = -d / 2; gy <= d / 2 + 0.01; gy += step)
    pts.push(cx - w / 2, cy + gy, z, cx + w / 2, cy + gy, z);
  var gridGeo = new THREE.BufferGeometry();
  gridGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pts), 3));
  plateGuidesGroup.add(new THREE.LineSegments(gridGeo,
    new THREE.LineBasicMaterial({ color: 0x39404c, transparent: true, opacity: 0.85 })));
  var borderPts = new Float32Array([
    cx - w/2, cy - d/2, z, cx + w/2, cy - d/2, z,
    cx + w/2, cy + d/2, z, cx - w/2, cy + d/2, z
  ]);
  var borderGeo = new THREE.BufferGeometry();
  borderGeo.setAttribute("position", new THREE.BufferAttribute(borderPts, 3));
  plateGuidesGroup.add(new THREE.LineLoop(borderGeo,
    new THREE.LineBasicMaterial({ color: active ? 0xe8490f : 0x5b6675,
      transparent: true, opacity: active ? 0.95 : 0.75 })));
  if (label){
    var sprite = plateLabelSprite(label, hex, w);
    sprite.position.set(cx, cy - d / 2 - sprite.scale.y * 0.75, 0.2);
    plateGuidesGroup.add(sprite);
  }
}
/* Bàn in của từng plate theo view đang xem: lắp ráp một lưới chung,
   tất cả plate thì mỗi plate một bàn cạnh nhau, focus thì một bàn. */
function updatePlateGuides(){
  if (!plateGuidesGroup || !state.analysis) return;
  var sig = state.plateView + "|" + state.viewBottom + "|" +
    state.splits.map(function(sp){ return sp.id + ":" + sp.fragments.length; }).join(",") +
    "|" + state.splitOps.length + "|" + (state.selectedKey || "");
  if (sig === plateGuidesSig) return;
  plateGuidesSig = sig;
  disposeGroupChildren(plateGuidesGroup);
  var an = state.analysis;
  if (state.plateView === "assembled"){
    if (!state.viewBottom){
      var g = Math.max(an.dims[0], an.dims[1]) * 2.2;
      addPlateGuide(an.center[0], an.center[1], an.bboxMin[2] - 0.01, g, g, null, null, false);
    }
    return;
  }
  if (state.plateView === "plates"){
    var layout = computePlateLayout();
    var selSplit = state.selectedKey ? splitForRegion(state.selectedKey) : null;
    layout.items.forEach(function(it){
      addPlateGuide(it.cx, it.cy, -0.01, it.w, it.d, it.label, it.hex,
        !!selSplit && it.key === selSplit.key);
    });
    return;
  }
  var view = currentViewBBox();
  var split = state.plateView === "body" ? null : splitByKey(state.plateView);
  addPlateGuide(0, 0, -0.01, view.dims[0] + 16, view.dims[1] + 16,
    split ? "Plate " + plateNumberOf(split) + " · " + split.name : "Plate 1 · " + L("Thân chính", "Main body"),
    split ? split.hex : "#8B96A5", true);
}
function bindOrbit(el){
  var pointers = new Map();
  var lastPinch = 0;
  var downAt = null;
  el.addEventListener("pointerdown", function(e){
    el.setPointerCapture(e.pointerId);
    /* View tất cả plate: kéo một plug thả sang plate khác để đổi plate. */
    if (state.plateView === "plates" && e.button === 0){
      var plugHit = raycastPlug(e);
      if (plugHit){
        var startPt = rayPlanePoint(e, 0);
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, shift: e.shiftKey, btn: e.button,
          dragPlug: plugHit, startPt: startPt, delta: [0, 0], dragging: false });
        downAt = { x: e.clientX, y: e.clientY, t: Date.now(), btn: e.button, shift: e.shiftKey };
        return;
      }
    }
    /* Tô màu bằng cọ / dải chiều cao: kéo chuột trái là tô, không xoay. */
    if (state.paint.active && state.plateView === "assembled" && e.button === 0 &&
        (state.paint.tool === "brush" || state.paint.tool === "height") &&
        paintPointerDown(e)){
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, shift: e.shiftKey, btn: e.button, painting: true });
      downAt = null;
      return;
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, shift: e.shiftKey, btn: e.button });
    if (pointers.size === 1) downAt = { x: e.clientX, y: e.clientY, t: Date.now(), btn: e.button, shift: e.shiftKey };
    else downAt = null;
  });
  el.addEventListener("pointermove", function(e){
    if (!pointers.has(e.pointerId)){
      if (state.paint.active && state.plateView === "assembled") paintHover(e);
      return;
    }
    var ptr0 = pointers.get(e.pointerId);
    if (ptr0.dragPlug){
      var pt = rayPlanePoint(e, 0);
      if (pt && ptr0.startPt){
        ptr0.delta = [pt[0] - ptr0.startPt[0], pt[1] - ptr0.startPt[1]];
        if (Math.hypot(ptr0.delta[0], ptr0.delta[1]) > 1.5) ptr0.dragging = true;
        if (ptr0.dragging){
          ptr0.dragPlug.meshes.forEach(function(entry){
            applyMeshTransform(entry.mesh,
              offsetMatrixArray(ptr0.delta, entry.base), null);
          });
        }
      }
      ptr0.x = e.clientX; ptr0.y = e.clientY;
      return;
    }
    if (ptr0.painting){
      ptr0.x = e.clientX; ptr0.y = e.clientY;
      paintPointerMove(e);
      return;
    }
    var prev = pointers.get(e.pointerId);
    var dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, shift: e.shiftKey, btn: prev.btn });
    if (pointers.size === 2){
      var pts = Array.from(pointers.values());
      var d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (lastPinch > 0) orbit.radius = clamp(orbit.radius * (lastPinch / d), 1, 20000);
      lastPinch = d;
      return;
    }
    if (prev.btn === 2 || prev.shift){
      /* Pan theo đúng trục phải / trục lên của camera hiện tại */
      var s = orbit.radius / 600;
      var me = camera.matrix.elements;
      var rx=me[0], ry=me[1], rz=me[2], ux=me[4], uy=me[5], uz=me[6];
      orbit.target.x += (-rx * dx + ux * dy) * s;
      orbit.target.y += (-ry * dx + uy * dy) * s;
      orbit.target.z += (-rz * dx + uz * dy) * s;
    } else {
      orbit.theta -= dx * 0.008;
      orbit.phi = clamp(orbit.phi - dy * 0.008, 0.05, Math.PI - 0.05);
    }
  });
  function release(e){ pointers.delete(e.pointerId); if (pointers.size < 2) lastPinch = 0; }
  el.addEventListener("pointerup", function(e){
    var ptr = pointers.get(e.pointerId);
    if (ptr && ptr.dragPlug){
      var wasDragging = ptr.dragging;
      var dragInfo = ptr.dragPlug, delta = ptr.delta;
      release(e);
      downAt = null;
      if (wasDragging) dropPlugOnPlate(dragInfo, delta);
      else pickColorAt(e);
      return;
    }
    if (ptr && ptr.painting){
      release(e);
      paintPointerUp();
      return;
    }
    var wasClick = downAt && downAt.btn === 0 && !downAt.shift &&
      Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) < 6 && Date.now() - downAt.t < 600;
    release(e);
    downAt = null;
    if (wasClick){
      if (state.paint.active && state.plateView === "assembled") paintClick(e);
      else pickColorAt(e);
    }
  });
  el.addEventListener("pointercancel", function(e){
    var ptr = pointers.get(e.pointerId);
    release(e);
    if (ptr && ptr.painting) paintPointerUp();
    if (ptr && ptr.dragPlug) refreshScene();
  });
  el.addEventListener("contextmenu", function(e){ e.preventDefault(); });
  el.addEventListener("wheel", function(e){
    e.preventDefault();
    /* Đang tô màu: con lăn đổi thông số công cụ như Bambu Studio
       (giữ Ctrl để zoom thay vì đổi thông số). */
    if (state.paint.active && state.plateView === "assembled" && !e.ctrlKey && !e.metaKey){
      paintWheel(e);
      return;
    }
    orbit.radius = clamp(orbit.radius * Math.exp(e.deltaY * 0.0012), 1, 20000);
  }, { passive: false });
}

/* ---------- Lưới 3D: vùng màu, plug, hốc, mặt chiếu ---------- */
var groupMeshByKey = {};   /* key -> mesh của vùng màu chưa tách */
var splitMeshes = {};      /* split.id -> {pocket: mesh|null, plugs: [mesh]} */

function mixHex(hexA, hexB, t){
  var a = hexToRgb(hexA) || { r: 180, g: 180, b: 180 };
  var b = hexToRgb(hexB) || { r: 30, g: 30, b: 30 };
  return rgbToHex(a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t);
}
function makeSoupMesh(soup, hex, userData){
  var nrm = new Float32Array(soup.length);
  for (var d = 0; d < soup.length; d += 9){
    var ux = soup[d+3]-soup[d], uy = soup[d+4]-soup[d+1], uz = soup[d+5]-soup[d+2];
    var vx = soup[d+6]-soup[d], vy = soup[d+7]-soup[d+1], vz = soup[d+8]-soup[d+2];
    var nx = uy*vz-uz*vy, ny = uz*vx-ux*vz, nz = ux*vy-uy*vx;
    var len = Math.sqrt(nx*nx+ny*ny+nz*nz) || 1;
    nx/=len; ny/=len; nz/=len;
    nrm[d]=nx; nrm[d+1]=ny; nrm[d+2]=nz;
    nrm[d+3]=nx; nrm[d+4]=ny; nrm[d+5]=nz;
    nrm[d+6]=nx; nrm[d+7]=ny; nrm[d+8]=nz;
  }
  var geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(soup, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
  var mat = new THREE.MeshStandardMaterial({ color: hex, roughness: 0.62, metalness: 0.05 });
  var mesh = new THREE.Mesh(geo, mat);
  mesh.userData = userData || {};
  return mesh;
}
function disposeMesh(mesh){
  if (!mesh) return;
  if (mesh.geometry) mesh.geometry.dispose();
  if (mesh.material) mesh.material.dispose();
  if (mesh.parent) mesh.parent.remove(mesh);
}
function groupSoup(g){
  var pos = state.model.positions;
  var arr = new Float32Array(g.tris.length * 9);
  for (var k = 0; k < g.tris.length; k++){
    var o = g.tris[k] * 9, d = k * 9;
    for (var c = 0; c < 9; c++) arr[d + c] = pos[o + c];
  }
  return arr;
}
var extraPocketMeshes = [];
function rebuildMeshes(){
  while (modelGroup.children.length) disposeMesh(modelGroup.children[0]);
  groupMeshByKey = {};
  splitMeshes = {};
  extraPocketMeshes = [];
  clearOverlay();
  clearPaintOverlay();
  if (!state.model) return;
  state.groups.forEach(function(g, gi){
    var mesh = makeSoupMesh(groupSoup(g), g.hex,
      { type: "group", key: g.key, colorKey: g.colorKey, gi: gi });
    modelGroup.add(mesh);
    groupMeshByKey[g.key] = mesh;
  });
  state.splits.forEach(function(split){ createSplitMeshes(split); });
  refreshExtraPocketMeshes();
  refreshScene();
}
/* Mặt hốc bù (thành + đáy + trụ) là một phần của vùng bao quanh:
   mỗi đoạn một lưới riêng mang màu bù, bấm vào là chọn vùng bao
   quanh đó. Đoạn đã consumed (vùng bao quanh đã tách, phần bù đi
   cùng plug của nó) thì không vẽ ở thân nữa. */
/* Màu phần bù = màu vùng bao quanh mà nó nhập vào, luôn lấy theo
   vùng chủ hiện tại để khối tiếp theo trùng màu thành một khối,
   kể cả phần khe hở đã nhập vào khối bao quanh. */
function fillHexOf(seg){
  var owner = seg && seg.ownerRegionKey ? regionByKey(seg.ownerRegionKey) : null;
  return owner ? owner.hex : (seg && seg.hex) || "#8B96A5";
}
function makePocketMesh(fill){
  var seg = fill.seg, split = fill.split;
  return makeSoupMesh(fill.soup.slice(), fillHexOf(seg), {
    type: "pocket", key: split ? split.key : null,
    colorKey: split ? split.key : null,
    splitId: split ? split.id : null,
    ownerRegionKey: seg.ownerRegionKey || null,
    fillId: seg.fillId || null, hex: fillHexOf(seg), seg: seg
  });
}
function refreshExtraPocketMeshes(){
  extraPocketMeshes.forEach(disposeMesh);
  extraPocketMeshes = [];
  if (!state.model || !modelGroup) return;
  allFillSegments().forEach(function(fill){
    if (fill.split || fill.seg.consumed || !fill.soup.length) return;
    var mesh = makePocketMesh(fill);
    modelGroup.add(mesh);
    extraPocketMeshes.push(mesh);
  });
}
function createSplitMeshes(split){
  var entry = { pockets: [], plugs: [] };
  allFillSegments().forEach(function(fill){
    if (fill.split !== split || fill.seg.consumed || !fill.soup.length) return;
    var mesh = makePocketMesh(fill);
    modelGroup.add(mesh);
    entry.pockets.push(mesh);
  });
  split.fragments.forEach(function(frag, fi){
    var mesh = makeSoupMesh(frag.soup, split.hex,
      { type: "plug", key: split.key, colorKey: split.key, regionKey: frag.regionKey || null,
        splitId: split.id, fragIndex: fi, normal: frag.normal });
    modelGroup.add(mesh);
    entry.plugs.push(mesh);
  });
  splitMeshes[split.id] = entry;
}
function removeSplitMeshes(split){
  var entry = splitMeshes[split.id];
  if (!entry) return;
  (entry.pockets || []).forEach(disposeMesh);
  entry.plugs.forEach(disposeMesh);
  delete splitMeshes[split.id];
}
function allSceneMeshes(){
  var out = [];
  Object.keys(groupMeshByKey).forEach(function(key){ out.push(groupMeshByKey[key]); });
  Object.keys(splitMeshes).forEach(function(id){
    var entry = splitMeshes[id];
    (entry.pockets || []).forEach(function(m){ out.push(m); });
    entry.plugs.forEach(function(m){ out.push(m); });
  });
  extraPocketMeshes.forEach(function(m){ out.push(m); });
  return out;
}
function meshDisplayColor(mesh){
  var u = mesh.userData;
  if (state.viewMode === "parts"){
    if (u.type === "group") return PART_PALETTE[u.gi % PART_PALETTE.length];
    var split = splitByKey(u.key);
    /* Phần bù / khe hở nhập vào khối bao quanh: ở chế độ Từng phần
       cũng mang màu của vùng bao quanh, không còn xám riêng. */
    if (u.type === "pocket"){
      /* Đọc vùng chủ hiện tại của đoạn bù (seg), không dùng mã vùng
         chốt lúc dựng lưới: vùng bao quanh quá lớn vừa được chia nhỏ
         thì phần bù vẫn sáng cùng đúng vùng con của nó. */
      var ownerKey = (u.seg && u.seg.ownerRegionKey) || u.ownerRegionKey;
      var owner = ownerKey ? regionByKey(ownerKey) : null;
      var gi = owner ? state.groups.indexOf(owner) : -1;
      return gi >= 0 ? PART_PALETTE[gi % PART_PALETTE.length]
        : fillHexOf(u.seg) || u.hex || "#8B96A5";
    }
    return PART_PALETTE[(split ? plateNumberOf(split) : 0) % PART_PALETTE.length];
  }
  if (u.type === "group"){
    var g = state.groups[u.gi];
    return g ? g.hex : "#B8BDC4";
  }
  /* Hốc bù mang màu của vùng bao quanh mà nó nhập vào, luôn lấy
     theo vùng chủ hiện tại của đoạn bù. */
  if (u.type === "pocket") return u.seg ? fillHexOf(u.seg) : (u.hex || "#8B96A5");
  var sp = splitByKey(u.key);
  if (!sp) return "#B8BDC4";
  return sp.hex;
}
/* Một chỗ duy nhất quyết định màu / mờ / ẩn hiện / vị trí theo tab plate. */
function refreshScene(){
  if (!scene) return;
  var diag = state.analysis
    ? Math.sqrt(state.analysis.dims[0]**2 + state.analysis.dims[1]**2 + state.analysis.dims[2]**2)
    : 100;
  var bodyMatrix = state.plateView === "body" ? bodyLayoutMatrix() : null;
  var platesLayout = state.plateView === "plates" ? computePlateLayout() : null;
  var bodyItem = platesLayout ? plateItemOf(platesLayout, "body") : null;
  var selRegionKeys = selectedRegionKeys();
  var selColorKey = state.selectedKey && regionByKey(state.selectedKey)
    ? regionByKey(state.selectedKey).colorKey : null;
  allSceneMeshes().forEach(function(mesh){
    var u = mesh.userData;
    /* Phần bù sáng cùng vùng bao quanh mà nó nhập vào — một khối
       thống nhất, chọn vùng là chọn cả phần bù. */
    var pocketOwnerKey = u.type === "pocket"
      ? ((u.seg && u.seg.ownerRegionKey) || u.ownerRegionKey) : null;
    var isSel = u.type === "group"
      ? selRegionKeys.indexOf(u.key) >= 0
      : u.type === "pocket"
        ? !!(pocketOwnerKey && selRegionKeys.indexOf(pocketOwnerKey) >= 0)
        : (!!selColorKey && u.key === selColorKey &&
           (!u.regionKey || selRegionKeys.indexOf(u.regionKey) >= 0));
    var dimmed = (state.plateView === "assembled" || state.plateView === "body") &&
      !!state.selectedKey && !isSel && !state.paint.active;
    mesh.material.color.set(meshDisplayColor(mesh));
    mesh.material.wireframe = state.wireframe;
    mesh.material.transparent = dimmed;
    mesh.material.opacity = dimmed ? 0.32 : 1;
    mesh.material.depthWrite = !dimmed;
    mesh.material.emissive.set(isSel ? meshDisplayColor(mesh) : "#000000");
    mesh.material.emissiveIntensity = isSel ? 0.3 : 0;

    var split = u.type === "group" ? splitForRegion(u.key) : splitByKey(u.key);
    if (u.type === "group"){
      if (platesLayout){
        /* Plate 1 trong view tất cả plate: thân còn lại, xếp trên bàn của nó. */
        mesh.visible = !split;
        applyMeshTransform(mesh,
          offsetMatrixArray([bodyItem.cx, bodyItem.cy], bodyLayoutMatrix()), null);
      } else {
        mesh.visible = state.plateView === "assembled" || state.plateView === "body"
          ? (!split && !state.hiddenByKey[u.key])
          : false;
        applyMeshTransform(mesh, bodyMatrix, null);
      }
    } else if (u.type === "pocket"){
      mesh.visible = !(u.seg && u.seg.consumed) &&
        (state.plateView === "assembled" || state.plateView === "body" || !!platesLayout);
      applyMeshTransform(mesh, platesLayout
        ? offsetMatrixArray([bodyItem.cx, bodyItem.cy], bodyLayoutMatrix())
        : bodyMatrix, null);
    } else if (u.type === "plug"){
      if (state.plateView === "assembled"){
        mesh.visible = !state.hiddenByKey[u.regionKey || u.key];
        var dist = state.explode * diag * 0.18;
        applyMeshTransform(mesh, null, [u.normal[0] * dist, u.normal[1] * dist, u.normal[2] * dist]);
      } else if (platesLayout && split){
        mesh.visible = true;
        var item = plateItemOf(platesLayout, split.key);
        applyMeshTransform(mesh,
          offsetMatrixArray([item.cx, item.cy], split.layout.matrices[u.fragIndex]), null);
      } else if (state.plateView === u.key && split){
        mesh.visible = true;
        applyMeshTransform(mesh, split.layout.matrices[u.fragIndex], null);
      } else {
        mesh.visible = false;
        applyMeshTransform(mesh, null, null);
      }
    }
  });
  if (overlayGroup){
    /* Mặt chiếu xem trước bám theo thân chính ở mọi view tách: lắp ráp
       tại chỗ gốc, tất cả plate / Plate 1 thì dời theo bàn của thân.
       Tách là tách — chọn vùng kế tiếp ngay trên plate, không ráp lại. */
    var overlayMatrix = null;
    if (!state.model) overlayMatrix = null;
    else if (platesLayout)
      overlayMatrix = offsetMatrixArray([bodyItem.cx, bodyItem.cy], bodyLayoutMatrix());
    else if (state.plateView === "body") overlayMatrix = bodyLayoutMatrix();
    if (overlayMatrix){
      overlayGroup.matrixAutoUpdate = false;
      overlayGroup.matrix.fromArray(overlayMatrix);
      overlayGroup.matrixWorldNeedsUpdate = true;
    } else {
      overlayGroup.matrixAutoUpdate = true;
      overlayGroup.position.set(0, 0, 0);
      overlayGroup.rotation.set(0, 0, 0);
      overlayGroup.scale.set(1, 1, 1);
    }
    overlayGroup.visible = !!state.prepared && !state.paint.active &&
      (state.plateView === "assembled" || state.plateView === "plates" ||
       state.plateView === "body");
  }
  updatePlateGuides();
}
function applyMeshTransform(mesh, matrixArray, offset){
  if (matrixArray){
    mesh.matrixAutoUpdate = false;
    mesh.matrix.fromArray(matrixArray);
    mesh.matrixWorldNeedsUpdate = true;
  } else {
    mesh.matrixAutoUpdate = true;
    mesh.position.set(offset ? offset[0] : 0, offset ? offset[1] : 0, offset ? offset[2] : 0);
    mesh.rotation.set(0, 0, 0);
    mesh.scale.set(1, 1, 1);
  }
}
function applyViewMode(){ refreshScene(); }
function applyVisibility(){ refreshScene(); }
function applyExplode(){ refreshScene(); }

/* ---------- Mặt chiếu xem trước hiện ngay trên mẫu ---------- */
function clearOverlay(){
  if (!overlayGroup) return;
  while (overlayGroup.children.length){
    var ch = overlayGroup.children[0];
    if (ch.geometry) ch.geometry.dispose();
    if (ch.material) ch.material.dispose();
    overlayGroup.remove(ch);
  }
}
function buildOverlay(){
  clearOverlay();
  if (!state.prepared) return;
  var prev = SplitEngine.preview(state.prepared.prep, state.splitParams);
  state.prepared.plan = prev.plan;
  state.prepared.flatness = prev.flatness;
  state.prepared.capFallback = prev.capFallback;
  function overlayMesh(soup, color, opacity, order){
    if (!soup.length) return;
    var geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(soup, 3));
    var mat = new THREE.MeshBasicMaterial({
      color: color, transparent: true, opacity: opacity,
      side: THREE.DoubleSide, depthTest: false, depthWrite: false
    });
    var mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = order;
    overlayGroup.add(mesh);
  }
  function overlayLines(arr, color, opacity, order){
    if (!arr.length) return;
    var geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(arr, 3));
    var mat = new THREE.LineBasicMaterial({
      color: color, transparent: true, opacity: opacity, depthTest: false, depthWrite: false
    });
    var lines = new THREE.LineSegments(geo, mat);
    lines.renderOrder = order;
    overlayGroup.add(lines);
  }
  /* Thành bên mờ teal, đáy mặt chiếu cam rõ, viền trắng, đường độ sâu cam. */
  overlayMesh(prev.walls, 0x2fb3c0, 0.30, 20);
  overlayMesh(prev.bottom, 0xe8490f, 0.55, 21);
  overlayLines(prev.outline, 0xffffff, 0.9, 22);
  overlayLines(prev.depthLines, 0xffb020, 1, 23);
  if (prev.pinLines) overlayLines(prev.pinLines, 0x7ee787, 1, 24);
  refreshScene();
}

function rayFromEvent(e){
  var rect = renderer.domElement.getBoundingClientRect();
  var ndc = new THREE.Vector2(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1
  );
  var ray = new THREE.Raycaster();
  ray.setFromCamera(ndc, camera);
  return ray;
}
function rayPlanePoint(e, z){
  var ray = rayFromEvent(e).ray;
  if (Math.abs(ray.direction.z) < 1e-9) return null;
  var t = (z - ray.origin.z) / ray.direction.z;
  if (t < 0) return null;
  return [ray.origin.x + ray.direction.x * t, ray.origin.y + ray.direction.y * t, z];
}
/* Bắt plug dưới con trỏ ở view tất cả plate để kéo sang plate khác. */
function raycastPlug(e){
  var plugs = allSceneMeshes().filter(function(m){
    return m.visible && m.userData.type === "plug";
  });
  if (!plugs.length) return null;
  var hits = rayFromEvent(e).intersectObjects(plugs, false);
  if (!hits.length) return null;
  var u = hits[0].object.userData;
  var split = splitByKey(u.key);
  if (!split) return null;
  var layout = computePlateLayout();
  var item = plateItemOf(layout, split.key);
  var entry = splitMeshes[split.id];
  var meshes = [];
  if (entry) entry.plugs.forEach(function(mesh){
    if (mesh.userData.regionKey !== u.regionKey) return;
    meshes.push({ mesh: mesh,
      base: offsetMatrixArray([item.cx, item.cy], split.layout.matrices[mesh.userData.fragIndex]) });
  });
  return { split: split, regionKey: u.regionKey, meshes: meshes, item: item };
}
function dropPlugOnPlate(dragInfo, delta){
  var layout = computePlateLayout();
  var dropX = dragInfo.item.cx + delta[0], dropY = dragInfo.item.cy + delta[1];
  var target = null;
  layout.items.forEach(function(it){
    if (Math.abs(dropX - it.cx) <= it.w / 2 && Math.abs(dropY - it.cy) <= it.d / 2) target = it;
  });
  if (!target || !target.split || target.split === dragInfo.split){
    refreshScene();
    if (target && !target.split)
      setStatus(L("Không đặt plug lên Plate 1.", "Could not place plug on Plate 1."));
    return;
  }
  moveRegionToPlate(dragInfo.regionKey, target.split);
}
function recomputeSplitTotals(split){
  split.plugTriCount = split.fragments.reduce(function(sum, f){ return sum + f.triCount; }, 0);
  split.plugVolume = split.fragments.reduce(function(sum, f){ return sum + f.volume; }, 0);
  var flatMax = null;
  split.fragments.forEach(function(f){
    if (f.flatness != null) flatMax = flatMax == null ? f.flatness : Math.max(flatMax, f.flatness);
  });
  split.flatness = flatMax;
  split.planSummary.pinCount = split.fragments.reduce(function(sum, f){ return sum + f.pins; }, 0);
  split.planSummary.components = split.fragments.length;
  split.manifold = null;
  split.layout = SplitEngine.layoutPlate(split.fragments);
}
/* Kéo thả đổi plate: vùng (cả đảo giữa gộp kèm nếu có) chuyển sang
   plate đích, hốc vẫn ở thân chính. Hoàn tác từng lần tách không còn
   khớp thứ tự mảnh nữa nên được xoá, app báo rõ cho anh. */
function moveRegionToPlate(regionKey, target){
  var source = splitForRegion(regionKey);
  if (!source || source === target) { refreshScene(); return; }
  var frags = source.fragments.filter(function(f){ return f.regionKey === regionKey; });
  if (!frags.length){ refreshScene(); return; }
  source.fragments = source.fragments.filter(function(f){ return f.regionKey !== regionKey; });
  var remainingKeys = {};
  source.fragments.forEach(function(f){ remainingKeys[f.regionKey] = true; });
  var movedKeys = source.regionKeys.filter(function(k){ return !remainingKeys[k]; });
  source.regionKeys = source.regionKeys.filter(function(k){ return remainingKeys[k]; });
  frags.forEach(function(f){ target.fragments.push(f); });
  movedKeys.forEach(function(k){
    if (target.regionKeys.indexOf(k) < 0) target.regionKeys.push(k);
  });
  removeSplitMeshes(source);
  removeSplitMeshes(target);
  var sourceRemoved = source.fragments.length === 0;
  if (sourceRemoved){
    /* Chỉ phần bù còn ở thân mới chuyển sang extra; phần bù đã đi
       cùng plug của vùng bao quanh thì nằm trong plug đó rồi. */
    var activeSegs = allFillSegments().filter(function(f){
      return f.split === source && !f.seg.consumed;
    });
    var extraLen = activeSegs.reduce(function(s, f){ return s + f.soup.length; }, 0);
    var merged = new Float32Array(state.extraPocketSoup.length + extraLen);
    merged.set(state.extraPocketSoup);
    var w = state.extraPocketSoup.length;
    activeSegs.forEach(function(f){
      merged.set(f.soup, w);
      f.seg.offset = w;
      w += f.soup.length;
      state.extraPocketSegments.push(f.seg);
    });
    state.extraPocketSoup = merged;
    state.splits = state.splits.filter(function(x){ return x !== source; });
    refreshExtraPocketMeshes();
  } else {
    recomputeSplitTotals(source);
    createSplitMeshes(source);
  }
  recomputeSplitTotals(target);
  createSplitMeshes(target);
  state.splitOps = [];
  plateGuidesSig = "";
  renderColorList(); renderPlateTabs(); renderPlateList();
  refreshScene(); renderChip(); renderSplitPanel(); updateExportBtn();
  var region = regionByKey(regionKey);
  markWorkChanged();
  setStatus(L("Đã chuyển sang Plate ", "Switched to Plate ") + plateNumberOf(target) + ".");
}

/* Raycast vào mô hình gốc bằng BVH (nhanh cả với model lớn).
   Trả {tri, point} của tam giác gần nhất không bị ẩn, hoặc null. */
function raycastModel(e){
  if (!state.model || !state.bvh) return null;
  var rect = renderer.domElement.getBoundingClientRect();
  var ndc = new THREE.Vector2(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1
  );
  var ray = new THREE.Raycaster();
  ray.setFromCamera(ndc, camera);
  var origin = [ray.ray.origin.x, ray.ray.origin.y, ray.ray.origin.z];
  var dir = [ray.ray.direction.x, ray.ray.direction.y, ray.ray.direction.z];
  var hit = PaintEngine.raycast(state.bvh, state.model.positions, origin, dir, function(ti){
    var g = state.groups[state.triRegionIndex[ti]];
    return g && !state.hiddenByKey[g.key];
  });
  if (!hit) return null;
  return {
    tri: hit.tri,
    point: [origin[0] + dir[0] * hit.t, origin[1] + dir[1] * hit.t, origin[2] + dir[2] * hit.t]
  };
}

/* Bấm vào một vùng màu liền nhau trên mô hình -> chọn đúng vùng đó.
   Ở view tất cả plate / Plate 1, bấm thẳng vào thân chính trên plate
   của nó để chọn vùng kế tiếp — tách là tách, không ráp lại. Chỉ nút
   Lắp ráp mới đưa các phần về vị trí gốc. */
function pickColorAt(e){
  if (!state.model) return;
  function chooseRegion(g, tri){
    if (!g) return;
    if (g.huge && tri != null){ expandHugeRegion(g, tri); return; }
    if (state.selectedKey === g.key && !splitForRegion(g.key) && !state.selectAllColor){
      selectGroup(null);
      return;
    }
    selectGroup(g.key);
  }
  function chooseSplitMesh(u){
    /* Bấm vào phần bù: chọn vùng bao quanh mà nó nhập vào, tách tiếp
       vùng đó là phần bù đi cùng thành một khối. */
    var pocketOwner = u.type === "pocket"
      ? ((u.seg && u.seg.ownerRegionKey) || u.ownerRegionKey) : null;
    if (pocketOwner && regionByKey(pocketOwner)){
      selectGroup(pocketOwner);
      return;
    }
    var split = splitByKey(u.key);
    if (split && split.regionKeys.length){
      var targetKey = (u.regionKey && split.regionKeys.indexOf(u.regionKey) >= 0)
        ? u.regionKey : split.regionKeys[0];
      selectGroup(targetKey);
    }
  }
  if (state.bvh && (state.plateView === "assembled" ||
      state.plateView === "plates" || state.plateView === "body")){
    /* Thân chính trên plate chỉ dời tịnh tiến so với vị trí gốc, nên
       tia BVH chỉ cần trừ độ dời đó. Plug/hốc bắt bằng Three.js rồi
       so khoảng cách để không chọn nhầm vùng nằm sau plug. */
    var shift = [0, 0, 0];
    if (state.plateView !== "assembled"){
      var bm = bodyLayoutMatrix();
      shift = [bm[12], bm[13], bm[14]];
      if (state.plateView === "plates"){
        var item = plateItemOf(computePlateLayout(), "body");
        shift[0] += item.cx; shift[1] += item.cy;
      }
    }
    var rect = renderer.domElement.getBoundingClientRect();
    var ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    var ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, camera);
    var origin = [ray.ray.origin.x - shift[0], ray.ray.origin.y - shift[1],
      ray.ray.origin.z - shift[2]];
    var dir = [ray.ray.direction.x, ray.ray.direction.y, ray.ray.direction.z];
    var hit = PaintEngine.raycast(state.bvh, state.model.positions, origin, dir, function(ti){
      var g = state.groups[state.triRegionIndex[ti]];
      return g && !state.hiddenByKey[g.key] && !splitForRegion(g.key);
    });
    var plugPocket = allSceneMeshes().filter(function(m){
      return m.visible && m.userData.type !== "group";
    });
    var ppHits = plugPocket.length ? ray.intersectObjects(plugPocket, false) : [];
    var ppDist = ppHits.length ? ppHits[0].distance : Infinity;
    if (hit && hit.t <= ppDist){
      chooseRegion(state.groups[state.triRegionIndex[hit.tri]], hit.tri);
      return;
    }
    if (ppHits.length){ chooseSplitMesh(ppHits[0].object.userData); return; }
    if (hit){ chooseRegion(state.groups[state.triRegionIndex[hit.tri]], hit.tri); return; }
    selectGroup(null);
    return;
  }
  var rect2 = renderer.domElement.getBoundingClientRect();
  var ndc2 = new THREE.Vector2(
    ((e.clientX - rect2.left) / rect2.width) * 2 - 1,
    -((e.clientY - rect2.top) / rect2.height) * 2 + 1
  );
  var ray2 = new THREE.Raycaster();
  ray2.setFromCamera(ndc2, camera);
  var visible = allSceneMeshes().filter(function(m){ return m.visible; });
  var hits = ray2.intersectObjects(visible, false);
  if (!hits.length){ selectGroup(null); return; }
  var u = hits[0].object.userData;
  if (u.type === "group"){
    var g2 = regionByKey(u.key);
    chooseRegion(g2, hits[0].faceIndex != null && g2 ? g2.tris[hits[0].faceIndex] : null);
    return;
  }
  chooseSplitMesh(u);
}
/* Chia một vùng màu quá lớn thành các vùng liền nhau thật, rồi chọn
   vùng chứa tam giác vừa bấm. */
function expandHugeRegion(g, clickedTri){
  setStatus(L("Đang chia vùng ", "Splitting region ") + g.baseName + "…", true);
  setTimeout(function(){
    try {
      var comps = SplitEngine.connectedComponents(
        state.model.positions, g.tris, state.analysis.triArea);
      var pos = state.model.positions, an = state.analysis;
      var newRegions = comps.map(function(compTris, ci){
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
        return {
          hex: g.hex, baseName: g.baseName,
          name: comps.length > 1 ? g.baseName + " " + (ci + 1) : g.baseName,
          key: g.colorKey + "#r" + minTri, colorKey: g.colorKey,
          tris: compTris, triCount: compTris.length, area: area,
          centroid: [cx,cy,cz], regionIndex: ci + 1, regionCount: comps.length,
          huge: false
        };
      });
      state.groups = state.groups.filter(function(x){ return x.key !== g.key; }).concat(newRegions);
      state.groups.sort(function(a,b){ return b.area - a.area; });
      state.triRegionIndex = new Int32Array(state.model.triGroup.length);
      state.groups.forEach(function(gr, gi){
        gr.tris.forEach(function(ti){ state.triRegionIndex[ti] = gi; });
      });
      /* Phần bù đang nhập vào vùng lớn này phải chuyển chủ sang đúng
         vùng con kề nó. Trước đây mã vùng chủ vẫn trỏ vào vùng lớn
         đã bị thay thế nên phần bù thành một vùng riêng, tách khỏi
         khối bao quanh (lỗi thấy ở lần tách đầu trên model lớn:
         tách vùng nhỏ trước, bấm vùng bao quanh lớn sau). Vùng con
         đúng là vùng có nhiều đỉnh trùng toạ độ với mặt hốc bù nhất
         (đỉnh biên chung); không trùng đỉnh nào thì lấy vùng con có
         trọng tâm gần hốc bù nhất. */
      function vertHash(x, y, z){
        return (Math.imul(Math.round(x * 1000), 73856093) ^
          Math.imul(Math.round(y * 1000), 19349663) ^
          Math.imul(Math.round(z * 1000), 83492791)) >>> 0;
      }
      allFillSegments().forEach(function(fill){
        if (!fill.seg || fill.seg.ownerRegionKey !== g.key) return;
        var soup = fill.soup;
        var soupVerts = new Set();
        var scx = 0, scy = 0, scz = 0, sn = 0;
        for (var vi = 0; vi < soup.length; vi += 3){
          soupVerts.add(vertHash(soup[vi], soup[vi + 1], soup[vi + 2]));
          scx += soup[vi]; scy += soup[vi + 1]; scz += soup[vi + 2]; sn++;
        }
        var best = null, bestHits = 0;
        newRegions.forEach(function(nr){
          var hits = 0;
          nr.tris.forEach(function(ti){
            var o = ti * 9;
            for (var c = 0; c < 3; c++)
              if (soupVerts.has(vertHash(pos[o + c * 3], pos[o + c * 3 + 1], pos[o + c * 3 + 2])))
                hits++;
          });
          if (hits > bestHits){ bestHits = hits; best = nr; }
        });
        if (!best && sn > 0){
          var bestD = Infinity;
          newRegions.forEach(function(nr){
            var d = Math.hypot(nr.centroid[0] - scx / sn,
              nr.centroid[1] - scy / sn, nr.centroid[2] - scz / sn);
            if (d < bestD){ bestD = d; best = nr; }
          });
        }
        if (!best) return;
        fill.seg.ownerRegionKey = best.key;
        fill.seg.hex = best.hex;
        fill.seg.name = best.baseName;
        state.splits.forEach(function(sp){
          (sp.ops || []).forEach(function(op){
            if (op.id === fill.seg.fillId){
              op.pocketOwnerRegionKey = best.key;
              op.pocketHex = best.hex;
              op.pocketName = best.baseName;
            }
          });
        });
      });
      if (state.prepared && state.prepared.surround &&
          state.prepared.surround.ownerRegionKey === g.key)
        state.prepared.surround = null;
      if (typeof _surroundCache !== "undefined")
        _surroundCache = { key: null, value: null };
      rebuildMeshes();
      renderFileInfo(); renderColorList();
      var target = state.groups[state.triRegionIndex[clickedTri]];
      setStatus(target ? target.name : "");
      if (target) selectGroup(target.key, { scrollRow: true });
    } catch (err){
      console.error(err);
      setStatus(L("Không chia được vùng: ", "Could not split region: ") + (err && err.message ? err.message : err));
    }
  }, 30);
}
