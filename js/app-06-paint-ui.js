"use strict";
/* ============================================================
   Tô màu cơ bản cho model chưa có màu — 4 phương pháp như video
   Bambu Studio: Tô thông minh / Cọ / Tô vùng / Dải chiều cao.
   Màu tô lưu theo từng tam giác; tô xong tách được ngay ở mục Tách màu
   và xuất 3MF giữ paint_color.
   ============================================================ */
var PAINT_DEFAULTS = [
  { hex: "#D8342A", name: "Đỏ" }, { hex: "#F5C542", name: "Vàng" },
  { hex: "#2563EB", name: "Xanh dương" }, { hex: "#3E9B4F", name: "Xanh lá" },
  { hex: "#FFFFFF", name: "Trắng" }, { hex: "#20242B", name: "Đen" },
  { hex: "#F2A0B5", name: "Hồng" }, { hex: "#7C3AED", name: "Tím" }
];
function initPaintForModel(model){
  var paint = state.paint;
  paint.originalTriGroup = new Uint32Array(model.triGroup);
  paint.undoStack = [];
  paint.paintedCount = 0;
  paint.eraser = false;
  paint.hoverKey = null;
  paint.stroke = null;
  var palette = [];
  var seen = {};
  model.groups.forEach(function(g, gi){
    if (palette.length >= 8 || seen[g.hex]) return;
    seen[g.hex] = true;
    palette.push({ hex: g.hex, name: g.name, groupIndex: gi });
  });
  var addedFirst = -1;
  PAINT_DEFAULTS.forEach(function(d){
    if (palette.length >= 5 || seen[d.hex]) return;
    seen[d.hex] = true;
    if (addedFirst < 0) addedFirst = palette.length;
    palette.push({ hex: d.hex, name: d.name, groupIndex: null });
  });
  paint.palette = palette;
  paint.activeIndex = addedFirst >= 0 ? addedFirst : 0;
  clearPaintOverlay();
  renderPaintUI();
  setPaintStatus("");
  if (paint.active && !state.topology)
    ensureTopology(function(){ refreshScene(); });
}
function setPaintStatus(msg){
  var el = $("paintStatus");
  if (el) el.textContent = msg || "";
}
function renderPaintUI(){
  var paint = state.paint;
  var row = $("paintPalette");
  row.innerHTML = "";
  paint.palette.forEach(function(slot, i){
    var b = document.createElement("button");
    b.type = "button";
    b.className = "pal-swatch";
    b.style.background = slot.hex;
    b.title = slot.name + " " + slot.hex;
    b.setAttribute("aria-pressed", !paint.eraser && paint.activeIndex === i);
    b.setAttribute("aria-label", "Chọn màu tô " + slot.name + " " + slot.hex);
    b.innerHTML = '<span class="pal-num">' + (i + 1) + "</span>";
    b.addEventListener("click", function(){
      paint.activeIndex = i;
      paint.eraser = false;
      paint.hoverKey = null;
      renderPaintUI();
    });
    b.addEventListener("dblclick", function(){
      paint.activeIndex = i;
      paint.eraser = false;
      openPaintColorPicker(i);
    });
    row.appendChild(b);
  });
  var add = document.createElement("button");
  add.type = "button";
  add.className = "pal-add";
  add.textContent = "+";
  add.title = paint.palette.length >= 8 ? "Bảng màu đã đủ 8 màu" : "Thêm màu (tối đa 8)";
  add.setAttribute("aria-label", "Thêm màu tô");
  add.addEventListener("click", function(){
    if (paint.palette.length >= 8){
      setPaintStatus("Đủ 8 màu — bấm đúp ô để đổi mã.");
      return;
    }
    var next = PAINT_DEFAULTS.filter(function(d){
      return !paint.palette.some(function(s2){ return s2.hex === d.hex; });
    })[0] || { hex: "#0E7C86", name: "Màu mới" };
    paint.palette.push({ hex: next.hex, name: next.name, groupIndex: null });
    paint.activeIndex = paint.palette.length - 1;
    paint.eraser = false;
    renderPaintUI();
    openPaintColorPicker(paint.activeIndex);
  });
  row.appendChild(add);
  document.querySelectorAll(".tool-btn[data-tool]").forEach(function(btn){
    btn.setAttribute("aria-pressed", paint.tool === btn.getAttribute("data-tool"));
  });
  $("edgeAngleRange").value = paint.edgeAngle;
  $("edgeAngleVal").textContent = fmtVi(paint.edgeAngle, paint.edgeAngle % 1 ? 1 : 0) + "°";
  $("brushRange").value = paint.brushSize;
  $("brushVal").textContent = fmtVi(paint.brushSize, 1) + " mm";
  $("heightRange").value = paint.heightBand;
  $("heightVal").textContent = fmtVi(paint.heightBand, 1) + " mm";
  $("trimRange").value = paint.fillTrim;
  $("trimVal").textContent = fmtVi(paint.fillTrim, 1) + "%";
  $("btnEraser").setAttribute("aria-pressed", paint.eraser);
  $("btnPaintUndo").disabled = !paint.undoStack.length;
  $("btnPaintClear").disabled = paint.paintedCount === 0;
  $("btnPaintExport").disabled = !state.model || paint.paintedCount === 0;
}
var paintEditingSlot = -1;
function openPaintColorPicker(i){
  paintEditingSlot = i;
  var input = $("paintColorInput");
  input.value = state.paint.palette[i].hex;
  input.click();
}
function setPaintActive(on){
  var paint = state.paint;
  if (on && !state.model){
    paint.active = true;
    renderPaintUI();
    setPaintStatus("Chưa có mô hình.");
    return;
  }
  if (on){
    ensureTopology(function(){
      paint.active = true;
      if (state.plateView !== "assembled") setPlateView("assembled", true);
      renderPaintUI();
      refreshScene();
      setPaintStatus("");
    });
  } else {
    paint.active = false;
    paint.hoverKey = null;
    paint.stroke = null;
    clearPaintOverlay();
    renderPaintUI();
    /* Tô xong quay lại view tách; lắp ráp chỉ khi bấm nút Lắp ráp. */
    if (state.splits.length && state.plateView === "assembled")
      setPlateView("plates", true);
    refreshScene();
    setPaintStatus(paint.paintedCount ? "Đã tô " + fmtNum(paint.paintedCount) + " tam giác." : "");
  }
}
function paintSlotGroupIndex(){
  var paint = state.paint;
  var slot = paint.palette[paint.activeIndex];
  if (!slot) return 0;
  if (slot.groupIndex != null && state.model.groups[slot.groupIndex] &&
      state.model.groups[slot.groupIndex].hex === slot.hex)
    return slot.groupIndex;
  var gi = state.model.groups.length;
  state.model.groups.push({ hex: slot.hex, name: "Tô màu " + slot.name });
  slot.groupIndex = gi;
  return gi;
}
function computePaintTris(hit){
  var paint = state.paint, topo = state.topology;
  if (!topo || !hit) return [];
  if (paint.tool === "smart")
    return PaintEngine.smartRegion(topo, hit.tri, paint.edgeAngle);
  if (paint.tool === "fill")
    return PaintEngine.fillRegion(topo, state.triColorRoot, hit.tri, paint.fillTrim);
  if (paint.tool === "brush")
    return PaintEngine.brushRegion(topo, hit.tri, hit.point, paint.brushSize / 2, paint.edgeAngle);
  /* height */
  return PaintEngine.slabRegion(state.bvh, topo, 2,
    hit.point[2] - paint.heightBand / 2, hit.point[2] + paint.heightBand / 2);
}
function paintParamsKey(){
  var p = state.paint;
  return [p.tool, p.edgeAngle, p.brushSize, p.heightBand, p.fillTrim,
    p.eraser ? "eraser" : p.activeIndex].join("|");
}
function clearPaintOverlay(){
  if (!paintOverlayGroup) return;
  while (paintOverlayGroup.children.length){
    var ch = paintOverlayGroup.children[0];
    if (ch.geometry) ch.geometry.dispose();
    if (ch.material) ch.material.dispose();
    paintOverlayGroup.remove(ch);
  }
}
function showPaintOverlay(tris){
  clearPaintOverlay();
  if (!tris.length || !state.model) return;
  var pos = state.model.positions;
  var stride = tris.length > 220000 ? Math.ceil(tris.length / 220000) : 1;
  var count = Math.ceil(tris.length / stride);
  var soup = new Float32Array(count * 9);
  var w = 0;
  for (var i = 0; i < tris.length; i += stride){
    var o = tris[i] * 9;
    for (var c = 0; c < 9; c++) soup[w++] = pos[o + c];
  }
  var geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(soup, 3));
  var color = state.paint.eraser ? "#ffffff"
    : state.paint.palette[state.paint.activeIndex].hex;
  var mat = new THREE.MeshBasicMaterial({
    color: color, transparent: true, opacity: 0.55,
    side: THREE.DoubleSide, depthTest: false, depthWrite: false
  });
  var mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 30;
  paintOverlayGroup.add(mesh);
}
var paintHoverRaf = 0, paintLastEvent = null, paintLastPreviewSet = null;
function paintHover(e){
  paintLastEvent = { clientX: e.clientX, clientY: e.clientY };
  if (paintHoverRaf) return;
  paintHoverRaf = requestAnimationFrame(function(){
    paintHoverRaf = 0;
    if (!state.paint.active || !paintLastEvent || state.paint.stroke) return;
    var hit = raycastModel(paintLastEvent);
    if (!hit){
      clearPaintOverlay();
      state.paint.hoverKey = null;
      paintLastPreviewSet = null;
      return;
    }
    var key = paintParamsKey() + "|" + hit.tri;
    /* Rê trong cùng một vùng tô thông minh / tô vùng thì giữ nguyên xem trước. */
    if ((state.paint.tool === "smart" || state.paint.tool === "fill") &&
        paintLastPreviewSet && paintLastPreviewSet.has(hit.tri) &&
        state.paint.hoverKey && state.paint.hoverKey.indexOf(paintParamsKey()) === 0)
      return;
    if (state.paint.hoverKey === key) return;
    state.paint.hoverKey = key;
    var tris = computePaintTris(hit);
    paintLastPreviewSet = new Set(tris);
    showPaintOverlay(tris);
  });
}
function paintClick(e){
  var hit = raycastModel(e);
  if (!hit) return;
  commitPaint(computePaintTris(hit));
}
function paintPointerDown(e){
  if (!state.topology) return false;
  var hit = raycastModel(e);
  if (!hit) return false;
  state.paint.stroke = { set: new Set(), tris: [] };
  paintStrokeAdd(hit);
  return true;
}
function paintStrokeAdd(hit){
  var stroke = state.paint.stroke;
  if (!stroke) return;
  computePaintTris(hit).forEach(function(ti){
    if (!stroke.set.has(ti)){ stroke.set.add(ti); stroke.tris.push(ti); }
  });
  showPaintOverlay(stroke.tris);
}
function paintPointerMove(e){
  var hit = raycastModel(e);
  if (hit) paintStrokeAdd(hit);
}
function paintPointerUp(){
  var stroke = state.paint.stroke;
  state.paint.stroke = null;
  clearPaintOverlay();
  state.paint.hoverKey = null;
  paintLastPreviewSet = null;
  if (stroke && stroke.tris.length) commitPaint(stroke.tris);
}
function paintWheel(e){
  var paint = state.paint;
  var dir = e.deltaY < 0 ? 1 : -1;
  var fine = e.shiftKey;
  if (paint.tool === "smart")
    paint.edgeAngle = clamp(Math.round((paint.edgeAngle + dir * (fine ? 0.1 : 1)) * 10) / 10, 1, 90);
  else if (paint.tool === "brush")
    paint.brushSize = clamp(Math.round((paint.brushSize + dir * (fine ? 0.01 : 0.1)) * 100) / 100, 0.4, 30);
  else if (paint.tool === "height")
    paint.heightBand = clamp(Math.round((paint.heightBand + dir * (fine ? 0.01 : 0.1)) * 100) / 100, 0.2, 60);
  else
    paint.fillTrim = clamp(Math.round((paint.fillTrim + dir * (fine ? 0.01 : 0.1)) * 100) / 100, 0, 10);
  paint.hoverKey = null;
  paintLastPreviewSet = null;
  renderPaintUI();
  if (paintLastEvent) paintHover(paintLastEvent);
}
function refreshAfterPaint(statusMsg){
  var hadSplits = state.splits.length > 0;
  if (hadSplits) clearAllSplits();
  state.selectedKey = null;
  state.prepared = null;
  clearOverlay();
  computeGroups();
  rebuildMeshes();
  renderFileInfo(); renderAlerts(); renderColorList();
  renderPlateTabs(); renderPlateList(); renderChip(); renderSplitPanel();
  refreshScene();
  renderPaintUI();
  if (statusMsg) setPaintStatus(statusMsg + (hadSplits ? " · plate đã đặt lại" : ""));
}
function commitPaint(tris){
  var paint = state.paint;
  if (!state.model || !tris.length) return;
  var targetGroup = paint.eraser ? -1 : paintSlotGroupIndex();
  var changed = [], prev = [];
  var seen = new Set();
  tris.forEach(function(ti){
    if (seen.has(ti)) return;
    seen.add(ti);
    var target = paint.eraser ? paint.originalTriGroup[ti] : targetGroup;
    if (state.model.triGroup[ti] !== target){
      changed.push(ti);
      prev.push(state.model.triGroup[ti]);
    }
  });
  if (!changed.length){
    setPaintStatus("");
    return;
  }
  paint.undoStack.push({ tris: changed, prev: prev });
  changed.forEach(function(ti){
    var before = state.model.triGroup[ti];
    var target = paint.eraser ? paint.originalTriGroup[ti] : targetGroup;
    state.model.triGroup[ti] = target;
    if (before === paint.originalTriGroup[ti] && target !== paint.originalTriGroup[ti])
      paint.paintedCount++;
    else if (before !== paint.originalTriGroup[ti] && target === paint.originalTriGroup[ti])
      paint.paintedCount--;
  });
  var slot = paint.palette[paint.activeIndex];
  markWorkChanged();
  refreshAfterPaint((paint.eraser ? "Tẩy " : "Tô " + slot.hex + " ") +
    fmtNum(changed.length) + " tam giác · tổng " + fmtNum(paint.paintedCount));
}
function undoPaint(){
  var paint = state.paint;
  var entry = paint.undoStack.pop();
  if (!entry) return;
  entry.tris.forEach(function(ti, i){ state.model.triGroup[ti] = entry.prev[i]; });
  paint.paintedCount = 0;
  for (var t = 0; t < state.model.triGroup.length; t++)
    if (state.model.triGroup[t] !== paint.originalTriGroup[t]) paint.paintedCount++;
  markWorkChanged();
  refreshAfterPaint("Đã tô " + fmtNum(paint.paintedCount) + " tam giác.");
}
function clearPaint(){
  var paint = state.paint;
  if (!paint.paintedCount) return;
  var changed = [], prev = [];
  for (var t = 0; t < state.model.triGroup.length; t++){
    if (state.model.triGroup[t] !== paint.originalTriGroup[t]){
      changed.push(t);
      prev.push(state.model.triGroup[t]);
      state.model.triGroup[t] = paint.originalTriGroup[t];
    }
  }
  paint.undoStack.push({ tris: changed, prev: prev });
  paint.paintedCount = 0;
  markWorkChanged();
  refreshAfterPaint("");
}
/* Xuất 3MF đã tô màu theo cấu trúc Bambu, paint_color từng tam giác. */
function encodePaintColor(stateNum){
  if (stateNum <= 0) return null;
  if (stateNum === 1) return "4";
  if (stateNum === 2) return "8";
  if (stateNum <= 16) return (stateNum - 3).toString(16).toUpperCase() + "C";
  var v = stateNum - 17;
  return ((v >> 4) & 15).toString(16).toUpperCase() +
    (v & 15).toString(16).toUpperCase() + "EC";
}
async function exportPainted3MF(){
  if (!licenceGate()) return false;
  if (!state.model || state.busy || state.paint.paintedCount === 0) return false;
  state.busy = true; updateExportBtn();
  setPaintStatus("Đang tạo 3MF…");
  await nextFrame();
  try {
    var model = state.model;
    var counts = {};
    for (var t = 0; t < model.triGroup.length; t++)
      counts[model.triGroup[t]] = (counts[model.triGroup[t]] || 0) + 1;
    var dominant = Object.keys(counts).map(Number)
      .sort(function(a, b){ return counts[b] - counts[a]; })[0];
    var an = state.analysis;
    var soup = SplitEngine.transformSoup(model.positions, SplitEngine.translationMatrix(
      -(an.bboxMin[0] + an.bboxMax[0]) / 2,
      -(an.bboxMin[1] + an.bboxMax[1]) / 2, -an.bboxMin[2]));
    var triHex = new Array(model.triGroup.length);
    for (var ti = 0; ti < model.triGroup.length; ti++)
      triHex[ti] = model.groups[model.triGroup[ti]].hex;
    var blob = await buildBambu3MFBlob([{
      name: baseName(), shortName: baseName(), soup: soup, triHex: triHex,
      extruderHex: model.groups[dominant].hex
    }]);
    downloadBlob(blob, baseName() + "_da-to-mau.3mf");
    if (!state.splits.length) markWorkSaved();
    setPaintStatus("Đã tải 3MF đã tô (" + fmtSize(blob.size) + ").");
    return true;
  } catch (err){
    console.error(err);
    setPaintStatus("Xuất lỗi: " + (err && err.message ? err.message : err));
    return false;
  } finally {
    state.busy = false; updateExportBtn();
  }
}
function bindPaintUI(){
  var paint = state.paint;
  document.querySelectorAll(".tool-btn[data-tool]").forEach(function(btn){
    btn.addEventListener("click", function(){
      paint.tool = btn.getAttribute("data-tool");
      paint.hoverKey = null;
      paintLastPreviewSet = null;
      renderPaintUI();
      if (paintLastEvent) paintHover(paintLastEvent);
    });
  });
  $("edgeAngleRange").addEventListener("input", function(){
    paint.edgeAngle = parseFloat(this.value) || 10;
    paint.hoverKey = null; paintLastPreviewSet = null;
    renderPaintUI();
  });
  $("brushRange").addEventListener("input", function(){
    paint.brushSize = parseFloat(this.value) || 4;
    paint.hoverKey = null;
    renderPaintUI();
  });
  $("heightRange").addEventListener("input", function(){
    paint.heightBand = parseFloat(this.value) || 5;
    paint.hoverKey = null;
    renderPaintUI();
  });
  $("trimRange").addEventListener("input", function(){
    paint.fillTrim = parseFloat(this.value) || 0;
    paint.hoverKey = null; paintLastPreviewSet = null;
    renderPaintUI();
  });
  $("btnEraser").addEventListener("click", function(){
    paint.eraser = !paint.eraser;
    paint.hoverKey = null;
    renderPaintUI();
  });
  $("btnPaintUndo").addEventListener("click", undoPaint);
  $("btnPaintClear").addEventListener("click", clearPaint);
  $("btnPaintExport").addEventListener("click", exportPainted3MF);
  $("paintColorInput").addEventListener("change", function(){
    if (paintEditingSlot < 0 || !paint.palette[paintEditingSlot]) return;
    var slot = paint.palette[paintEditingSlot];
    var hex = this.value.toUpperCase();
    if (slot.hex === hex) return;
    slot.hex = hex;
    if (slot.groupIndex != null && state.model && state.model.groups[slot.groupIndex] &&
        state.model.groups[slot.groupIndex].name.indexOf("Tô màu") === 0){
      state.model.groups[slot.groupIndex].hex = hex;
      markWorkChanged();
      refreshAfterPaint("Đã đổi màu ô " + (paintEditingSlot + 1) + " thành " + hex +
        ", các tam giác đã tô bằng ô này đổi theo.");
    } else {
      slot.groupIndex = null;
      renderPaintUI();
      setPaintStatus("Ô màu " + (paintEditingSlot + 1) + " giờ là " + hex + ".");
    }
    paintEditingSlot = -1;
  });
  document.addEventListener("keydown", function(e){
    if (!paint.active) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z"){
      var tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      e.preventDefault();
      undoPaint();
    }
  });
}
