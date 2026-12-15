"use strict";
/* ============================================================
   Giao diện: thông tin file, cảnh báo, danh sách màu
   ============================================================ */
var ICON_EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
var ICON_EYE_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
var ICON_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
var ICON_DL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';

function setStatus(msg, busy){
  var el = $("statusLine");
  el.textContent = msg || "";
  el.className = "status-line" + (busy ? " busy" : "");
  $("progress").className = "progress" + (busy ? " show" : "");
  var card = $("statusCard");
  if (card) card.className = "card status-card" + (msg || busy ? " show" : "");
}
function renderAlerts(){
  var box = $("alerts"); box.innerHTML = "";
  if (!state.model) return;
  state.model.warnings.forEach(function(w){
    var d = document.createElement("div"); d.className = "alert warn"; d.textContent = w; box.appendChild(d);
  });
  var an = state.analysis;
  if (an && an.openEdges != null && an.openEdges > 0){
    var d2 = document.createElement("div"); d2.className = "alert warn";
    d2.textContent = L("Cạnh hở: ","Open edges: ") + fmtNum(an.openEdges);
    box.appendChild(d2);
  }
  if (state.colorGroups.length === 1 && state.paint.paintedCount === 0){
    var d4 = document.createElement("div"); d4.className = "alert warn";
    d4.textContent = L("1 màu — tô ở mục Tô màu.","1 color — paint it in the Paint tab.");
    box.appendChild(d4);
  }
}
function renderFileInfo(){
  var m = state.model, an = state.analysis;
  document.body.classList.toggle("has-model", !!m);
  $("fileInfo").style.display = m ? "grid" : "none";
  $("fileChip").className = "file-chip" + (m ? " show" : "");
  if (!m) return;
  $("fileChipName").textContent = m.name;
  $("fileChipSize").textContent = fmtSize(m.sizeBytes);
  $("fiTris").textContent = fmtNum(m.triGroup.length);
  $("fiColors").textContent = fmtNum(state.colorGroups.length) + " · " + fmtNum(state.groups.length) + " " + L("vùng","regions");
  $("fiDims").textContent = an.dims.map(function(v){ return (Math.round(v*10)/10).toLocaleString("vi-VN"); }).join(" × ") + " mm";
  $("statsBar").className = "vp-stats mono show";
  $("statsBar").innerHTML =
    "<span>" + L("Kích thước","Size") + " <b>" + an.dims.map(function(v){ return (Math.round(v*10)/10).toLocaleString("vi-VN"); }).join(" × ") + "</b> mm</span>" +
    "<span>" + L("Tam giác","Triangles") + " <b>" + fmtNum(m.triGroup.length) + "</b></span>" +
    "<span>" + L("Màu","Colors") + " <b>" + fmtNum(state.colorGroups.length) + "</b> · " + L("Vùng","Regions") + " <b>" + fmtNum(state.groups.length) + "</b></span>";
}
/* Các vùng đang chọn: mặc định đúng 1 vùng liền nhau anh bấm; bật
   "Chọn tất cả vùng cùng màu" thì gồm mọi vùng chưa tách của màu đó. */
function selectedRegions(){
  if (!state.selectedKey) return [];
  var r = regionByKey(state.selectedKey);
  if (!r) return [];
  if (!state.selectAllColor) return [r];
  var all = state.groups.filter(function(g){ return g.colorKey === r.colorKey; });
  var unsplit = all.filter(function(g){ return !splitForRegion(g.key); });
  return unsplit.length ? unsplit : [r];
}
function selectedRegionKeys(){
  return selectedRegions().map(function(g){ return g.key; });
}
function selectionKey(){ return selectedRegionKeys().join("|"); }
function selectedGroup(){
  var regions = selectedRegions();
  if (!regions.length) return null;
  var gi = state.groups.indexOf(regions[0]);
  if (regions.length === 1) return { g: regions[0], gi: gi, regions: regions };
  var tris = [], triCount = 0, area = 0;
  regions.forEach(function(g){
    triCount += g.triCount; area += g.area;
    for (var i = 0; i < g.tris.length; i++) tris.push(g.tris[i]);
  });
  return {
    g: {
      hex: regions[0].hex, baseName: regions[0].baseName,
      name: regions[0].baseName + " (tất cả " + regions.length + " vùng)",
      key: selectionKey(), colorKey: regions[0].colorKey,
      tris: tris, triCount: triCount, area: area,
      centroid: regions[0].centroid, regionCount: regions.length
    },
    gi: gi, regions: regions
  };
}
/* Vùng bao quanh nhận phần bù: vùng liền nhau kề vùng chọn chiếm
   phần lớn nhất theo tổng chiều dài biên chung, chỉ tính vùng chưa
   tách (vùng đã tách ở phía trong, ví dụ con ngươi, giờ là phần bù
   nhập vào vùng chọn chứ không còn là vùng bao quanh). Ví dụ tách
   con ngươi đen trong mắt trắng -> phần bù trắng thuộc vùng mắt;
   tách mắt trắng trên mặt skin -> phần bù skin thuộc vùng mặt.
   Tách tiếp vùng bao quanh thì phần bù đi cùng thành một khối.
   Trả {hex, name, ownerRegionKey} hoặc null khi chưa có topology. */
var _surroundCache = { key: null, value: null };
function surroundingColor(regions){
  if (!state.topology || !regions || !regions.length) return null;
  /* Nhớ kết quả theo vùng chọn + số lần tách + số vùng: đường dự
     phòng theo đỉnh chung quét toàn mẫu nên không tính lại mỗi lần
     vẽ panel. Tách thêm / chia lại vùng là khoá đổi, tính lại. */
  var cacheKey = regions.map(function(g){ return g.key; }).join("|") +
    "#" + state.splits.length + "#" + state.groups.length;
  if (_surroundCache.key === cacheKey) return _surroundCache.value;
  function finish(result){
    _surroundCache = { key: cacheKey, value: result };
    return result;
  }
  var pos = state.model.positions;
  var mask = new Uint8Array(state.model.triGroup.length);
  regions.forEach(function(g){
    g.tris.forEach(function(ti){ mask[ti] = 1; });
  });
  var tally = {};       /* regionKey -> {len, hex, name} vùng chưa tách */
  var tallySplit = {};  /* dự phòng khi mọi vùng kề đã tách */
  var adjacentSplitKeys = {};
  regions.forEach(function(g){
    g.tris.forEach(function(ti){
      for (var e = 0; e < 3; e++){
        var nb = state.topology.neighbors[ti * 3 + e];
        if (nb < 0 || mask[nb]) continue;
        var ng = state.groups[state.triRegionIndex[nb]];
        if (!ng) continue;
        var o = ti * 9, a = o + e * 3, b = o + ((e + 1) % 3) * 3;
        var len = Math.hypot(pos[a] - pos[b], pos[a+1] - pos[b+1], pos[a+2] - pos[b+2]);
        var isSplit = !!splitForRegion(ng.key);
        var table = isSplit ? tallySplit : tally;
        var t = table[ng.key] || (table[ng.key] = { len: 0, hex: ng.hex, name: ng.baseName });
        t.len += len;
        if (isSplit) adjacentSplitKeys[ng.key] = true;
      }
    });
  });
  function bestOf(table){
    var best = null;
    Object.keys(table).forEach(function(key){
      if (!best || table[key].len > table[best].len) best = key;
    });
    return best;
  }
  var bestKey = bestOf(tally);
  if (bestKey){
    return finish({ hex: tally[bestKey].hex, name: tally[bestKey].name,
      ownerRegionKey: bestKey,
      adjacentSplitKeys: Object.keys(adjacentSplitKeys) });
  }
  var bestSplitKey = bestOf(tallySplit);
  if (bestSplitKey){
    /* Mọi vùng kề đã tách: phần bù chỉ mang màu đó và ở lại thân,
       không nhập vào plug đã tách trước. */
    return finish({ hex: tallySplit[bestSplitKey].hex, name: tallySplit[bestSplitKey].name,
      ownerRegionKey: null,
      adjacentSplitKeys: Object.keys(adjacentSplitKeys) });
  }
  /* Không vùng nào nối qua cạnh chung trong lưới kề (hai vỏ riêng
     chạm nhau, cạnh biên không manifold, đỉnh chữ T): tìm vùng bao
     quanh theo đỉnh chung toạ độ với vùng chọn. Trước đây trường
     hợp này rơi về vùng còn lại lớn nhất nên phần bù mang sai màu,
     thành vùng riêng tách khỏi vùng bao quanh ngay lần tách đầu. */
  var selVerts = new Set();
  regions.forEach(function(g){
    g.tris.forEach(function(ti){
      for (var c = 0; c < 3; c++)
        selVerts.add(state.topology.cornerVert[ti * 3 + c]);
    });
  });
  var vTally = {}, vTallySplit = {};
  for (var ti2 = 0; ti2 < mask.length; ti2++){
    if (mask[ti2]) continue;
    var hits = 0;
    for (var c2 = 0; c2 < 3; c2++)
      if (selVerts.has(state.topology.cornerVert[ti2 * 3 + c2])) hits++;
    if (!hits) continue;
    var ng2 = state.groups[state.triRegionIndex[ti2]];
    if (!ng2) continue;
    var isSplit2 = !!splitForRegion(ng2.key);
    var table2 = isSplit2 ? vTallySplit : vTally;
    var t2 = table2[ng2.key] ||
      (table2[ng2.key] = { len: 0, hex: ng2.hex, name: ng2.baseName });
    t2.len += hits;
    if (isSplit2) adjacentSplitKeys[ng2.key] = true;
  }
  var vBestKey = bestOf(vTally);
  if (vBestKey){
    return finish({ hex: vTally[vBestKey].hex, name: vTally[vBestKey].name,
      ownerRegionKey: vBestKey,
      adjacentSplitKeys: Object.keys(adjacentSplitKeys) });
  }
  var vBestSplitKey = bestOf(vTallySplit);
  if (vBestSplitKey){
    return finish({ hex: vTallySplit[vBestSplitKey].hex,
      name: vTallySplit[vBestSplitKey].name,
      ownerRegionKey: null,
      adjacentSplitKeys: Object.keys(adjacentSplitKeys) });
  }
  return finish(null);
}
function selectGroup(key, opts){
  opts = opts || {};
  state.selectedKey = key;
  state.selectToken++;
  if (!key){
    state.prepared = null;
    clearOverlay();
    renderColorList(); refreshScene(); renderChip(); renderSplitPanel();
    return;
  }
  var regions = selectedRegions();
  var allSplit = regions.length > 0 && regions.every(function(g){ return !!splitForRegion(g.key); });
  if (allSplit){
    state.prepared = null;
    clearOverlay();
    renderColorList(); refreshScene(); renderChip(); renderSplitPanel();
  } else {
    /* Ở yên view đang tách (tất cả plate / Plate 1 / lắp ráp). Đang
       focus một plate plug mà chọn vùng trên thân thì về view tất cả
       plate để thấy thân; chỉ nút Lắp ráp mới ráp lại. */
    if (state.plateView !== "assembled" && state.plateView !== "plates" &&
        state.plateView !== "body")
      setPlateView(state.splits.length ? "plates" : "assembled", true);
    renderColorList(); refreshScene(); renderChip(); renderSplitPanel();
    prepareSelection(key, state.selectToken);
  }
  void opts;
}
function setPlateView(view, keepAngles){
  state.plateView = view;
  state.viewBottom = false;
  renderPlateTabs(); renderPlateList();
  refreshScene();
  renderChip();
  if (state.model) fitView(!keepAngles);
}
function renderPlateTabs(){
  var topBtn = $("btnViewAllPlatesTop");
  if (topBtn) topBtn.setAttribute("aria-pressed", state.plateView === "plates");
  var bar = $("plateTabs");
  if (!state.model){ bar.className = "plate-tabs"; bar.innerHTML = ""; return; }
  bar.className = "plate-tabs show";
  bar.innerHTML = '<span class="plate-tabs-label">' + L("Plate:","Plate:") + '</span>';
  function tab(view, label, hex){
    var b = document.createElement("button");
    b.type = "button";
    b.className = "plate-tab";
    b.setAttribute("aria-pressed", state.plateView === view);
    b.innerHTML = (hex ? '<span class="swatch" style="background:' + hex + '"></span>' : "") + "<span></span>";
    b.querySelector("span:last-child").textContent = label;
    b.addEventListener("click", function(){ setPlateView(view); });
    bar.appendChild(b);
  }
  tab("assembled", L("Lắp ráp","Assembled"), null);
  tab("plates", L("Tất cả plate","All plates"), null);
  tab("body", "Plate 1 · " + L("Thân chính","Main body"), null);
  state.splits.forEach(function(split){
    tab(split.key, "Plate " + plateNumberOf(split) + " · " + split.name, split.hex);
  });
}
function renderPlateList(){
  var list = $("plateList");
  if (!list) return;
  list.innerHTML = "";
  if (!state.model || !state.splits.length){
    list.innerHTML = '<div class="empty-note">' + L("Chưa tách vùng nào","No regions split yet") + '</div>';
    updateExportBtn();
    return;
  }
  function row(view, name, hex, meta, onDownload){
    var d = document.createElement("div");
    d.className = "plate-row" + (state.plateView === view || state.plateView === "plates" ? " active" : "");
    d.innerHTML =
      '<span class="swatch" style="background:' + hex + '"></span>' +
      '<div class="plate-main"><div class="plate-name"></div><div class="plate-meta mono"></div></div>' +
      '<div class="row-btns">' +
        '<button class="icon-btn view" type="button" title="' + L("Xem plate này","View this plate") + '">' + ICON_EYE + '</button>' +
        '<button class="icon-btn dl" type="button" title="' + L("Tải riêng plate này","Download this plate") + '">' + ICON_DL + '</button>' +
      "</div>";
    d.querySelector(".plate-name").textContent = name;
    d.querySelector(".plate-meta").textContent = meta;
    d.querySelector(".view").addEventListener("click", function(){ setPlateView(view); });
    d.querySelector(".dl").addEventListener("click", onDownload);
    list.appendChild(d);
  }
  var bb = bodyBBox();
  row("body", "Plate 1 · " + L("Thân chính", "Main body"), "#8b96a5",
    bb.dims.map(function(v){ return fmtVi(v, 1); }).join(" × ") + " mm",
    function(){ exportPlateFile(null); });
  state.splits.forEach(function(split){
    var dims = split.layout.bbox.dims;
    row(split.key, "Plate " + plateNumberOf(split) + " · " + split.name, split.hex,
      split.hex + " · " + dims.map(function(v){ return fmtVi(v, 1); }).join(" × ") + " mm" +
        (split.flatness != null ? L(" · phẳng ", " · flat ") + fmtVi(split.flatness, 2) + " mm" : ""),
      function(){ exportPlateFile(split); });
  });
  updateExportBtn();
}
function renderChip(){
  var chip = $("selChip");
  if (!state.model){ chip.className = "sel-chip"; chip.innerHTML = ""; return; }
  /* Đang chọn một vùng chưa tách thì chip chọn vùng hiện ở mọi view
     tách, kèm nút Tách ngay trên khung 3D và nút Lắp ráp riêng. */
  var selFirst = selectedGroup();
  var selUnsplit = selFirst && selFirst.regions.some(function(r){ return !splitForRegion(r.key); });
  if (state.plateView === "plates" && !selUnsplit){
    var selSplit = state.selectedKey ? splitForRegion(state.selectedKey) : null;
    chip.className = "sel-chip show";
    chip.innerHTML =
      '<div class="sel-head"><b></b></div><div class="sel-btns">' +
        '<button type="button" data-act="assembled">' + L("Lắp ráp","Assembled") + '</button>' +
        (selSplit ? '<button type="button" data-act="focus">Plate ' + plateNumberOf(selSplit) + "</button>" : "") +
        (state.splits.length ? '<button type="button" data-act="export3mf">' + L("Xuất 3MF","Export 3MF") + '</button>' : "") +
      "</div>";
    chip.querySelector("b").textContent = L("Tất cả plate","All plates") + " · " + (state.splits.length + 1);
    chip.querySelector('[data-act="assembled"]').addEventListener("click", function(){ setPlateView("assembled"); });
    var focusBtn = chip.querySelector('[data-act="focus"]');
    if (focusBtn) focusBtn.addEventListener("click", function(){ setPlateView(selSplit.key); });
    var expBtn = chip.querySelector('[data-act="export3mf"]');
    if (expBtn) expBtn.addEventListener("click", function(){ exportMultiPlate3MF(); });
    return;
  }
  if ((state.plateView === "body" && !selUnsplit) ||
      (state.plateView !== "assembled" && state.plateView !== "plates" &&
       state.plateView !== "body" && splitByKey(state.plateView))){
    var split = state.plateView === "body" ? null : splitByKey(state.plateView);
    var title = split ? "Plate " + plateNumberOf(split) + " · " + split.name : "Plate 1 · " + L("Thân chính","Main body");
    var meta = split
      ? split.hex + (split.flatness != null ? " · " + L("phẳng","flat") + " " + fmtVi(split.flatness, 2) + " mm" : "")
      : state.splits.length + " " + L("hốc","pockets");
    chip.className = "sel-chip show";
    chip.innerHTML =
      '<div class="sel-head">' + (split ? '<span class="swatch" style="background:' + split.hex + '"></span>' : "") + "<b></b></div>" +
      '<div class="sel-meta mono"></div><div class="sel-btns">' +
        '<button type="button" data-act="assembled">' + L("Lắp ráp","Assembled") + '</button>' +
        (split ? '<button type="button" data-act="bottom">' + (state.viewBottom ? L("Xem từ trên","View top") : L("Xem đáy","View bottom")) + "</button>" : "") +
        '<button type="button" data-act="dl">' + L("Tải plate","Download plate") + '</button></div>';
    chip.querySelector("b").textContent = title;
    chip.querySelector(".sel-meta").textContent = meta;
    chip.querySelector('[data-act="assembled"]').addEventListener("click", function(){ setPlateView("assembled"); });
    var bottomBtn = chip.querySelector('[data-act="bottom"]');
    if (bottomBtn) bottomBtn.addEventListener("click", function(){
      state.viewBottom = !state.viewBottom;
      if (state.viewBottom){ orbit.phi = Math.PI - 0.42; orbit.theta = 0.7; }
      else { orbit.phi = 1.05; orbit.theta = 0.7; }
      updatePlateGuides(); renderChip();
    });
    chip.querySelector('[data-act="dl"]').addEventListener("click", function(){ exportPlateFile(split); });
    return;
  }
  var sel = selectedGroup();
  if (!sel){ chip.className = "sel-chip"; chip.innerHTML = ""; return; }
  var g = sel.g;
  var split2 = sel.regions.every(function(r){ return !!splitForRegion(r.key); })
    ? splitForRegion(sel.regions[0].key) : null;
  var pp = state.splitParams;
  chip.className = "sel-chip show";
  var surround = !split2 && state.prepared ? state.prepared.surround : null;
  var effDepth = !split2 && state.prepared && state.prepared.plan
    ? state.prepared.plan.depth : pp.depth;
  var hasFill = !split2 && state.prepared && state.prepared.fills &&
    state.prepared.fills.length > 0;
  chip.innerHTML =
    '<div class="sel-head"><span class="swatch" style="background:' + g.hex + '"></span><b></b></div>' +
    '<div class="sel-meta mono">' + g.hex +
      (split2 ? " · Plate " + plateNumberOf(split2)
              : (pp.cutStyle === "patch" ? " · " + L("vá mặt","patch")
                  : " · " + fmtVi(pp.areaPct, 0) + "% · " + L("sâu","deep") + " " + fmtVi(effDepth, 1) + " mm") +
                (hasFill ? " · " + L("gồm phần bù","incl. fill") : "") +
                (surround ? " · " + L("hốc bù","fill pocket") + " " + surround.hex : "")) + "</div>" +
    '<div class="sel-btns">' +
      (split2 ? '<button type="button" data-act="plate">' + L("Xem Plate","View Plate") + " " + plateNumberOf(split2) + "</button>"
              : '<button type="button" data-act="split">' + L("Tách","Split") + '</button>') +
      (state.splits.length && state.plateView !== "assembled"
        ? '<button type="button" data-act="assembled">' + L("Lắp ráp","Assembled") + '</button>' : "") +
      '<button type="button" data-act="clear">' + L("Bỏ chọn","Deselect") + '</button></div>';
  chip.querySelector("b").textContent = g.name;
  var splitBtn = chip.querySelector('[data-act="split"]');
  if (splitBtn) splitBtn.addEventListener("click", function(){ splitSelected(); });
  var plateBtn = chip.querySelector('[data-act="plate"]');
  if (plateBtn) plateBtn.addEventListener("click", function(){ setPlateView(split2.key); });
  var asmBtn = chip.querySelector('[data-act="assembled"]');
  if (asmBtn) asmBtn.addEventListener("click", function(){ setPlateView("assembled"); });
  chip.querySelector('[data-act="clear"]').addEventListener("click", function(){ selectGroup(null); });
}
/* Bảng filament/vùng đã ẩn khỏi khung tách màu: chọn vùng bằng cách
   bấm thẳng vào mẫu. Hàm này giữ tên cũ cho các chỗ gọi, chỉ làm mới
   tab plate + panel tách. */
function renderColorList(){
  renderPlateTabs();
  renderPlateList();
  renderSplitPanel();
}
/* Giới hạn độ sâu: không còn trần 10 mm. Trần cứng theo kích thước mẫu,
   thanh trượt tự mở tới độ dày mẫu tại vùng chọn khi đã đo được. */
function depthHardMax(){
  if (!state.analysis) return 200;
  var d = state.analysis.dims;
  return Math.max(50, Math.ceil(Math.sqrt(d[0]*d[0] + d[1]*d[1] + d[2]*d[2])));
}
function depthSliderMax(){
  var m = 20;
  if (state.analysis) m = Math.max(m, Math.ceil(Math.max.apply(null, state.analysis.dims)));
  if (state.prepared && state.prepared.thickness != null)
    m = Math.max(10, Math.ceil(state.prepared.thickness));
  return Math.min(depthHardMax(), Math.max(m, Math.ceil(state.splitParams.depth)));
}
function updateDepthLimitUI(){
  var slider = $("depthRange");
  if (slider) slider.max = depthSliderMax();
}
function splitWarnings(){
  var warns = [];
  if (!state.prepared) return warns;
  var prep = state.prepared.prep;
  var plan = state.prepared.plan || SplitEngine.plan(prep, state.splitParams);
  var p = state.splitParams;
  var bigComps = prep.comps.filter(function(c){ return c.area > prep.totalArea * 0.05; });
  var minAlign = Math.min.apply(null, bigComps.map(function(c){ return c.alignment; }).concat([1]));
  var maxFlip = Math.max.apply(null, bigComps.map(function(c){ return c.flipRatio; }).concat([0]));
  var maxRange = Math.max.apply(null, bigComps.map(function(c){ return c.normalRange; }).concat([0]));
  var patch = p.cutStyle === "patch";
  if (minAlign < 0.45) warns.push(patch
    ? L("Vùng ôm vòng — mặt vá thẳng có thể cắt qua bề mặt, kiểm tra trong slicer.","Wrap-around region — a flat patch may cut through the surface, check in the slicer.")
    : L("Vùng ôm vòng — plug có thể khó cắm thẳng.","Wrap-around region — the plug may not insert straight."));
  if (maxFlip > 0.15) warns.push((patch ? L("Mặt vá gấp ","Patch folds ") : L("Mặt chiếu gấp ","Projection folds ")) +
    fmtVi(maxFlip * 100, 0) + L("% — kiểm tra trong slicer.","% — check in the slicer."));
  if (!patch && p.cutMode === "flat" && maxRange > plan.depth * 2)
    warns.push(L("Vùng cong ","Curved region ") + fmtVi(maxRange, 1) + L(" mm — giảm % / tăng sâu / dùng Khảm."," mm — lower % / increase depth / use Inlay."));
  if (state.prepared.flatness != null && state.prepared.flatness > 0.01)
    warns.push(L(L("Đáy lệch phẳng ", "Base off-flat "),"Base off-flat ") + fmtVi(state.prepared.flatness, 2) + L(L(" mm — chặn tách.", " mm — split blocked.")," mm — split blocked."));
  if (state.prepared.capFallback) warns.push(L("Biên tự cắt — kiểm tra trong slicer.","Self-intersecting border — check in the slicer."));
  if (!patch && plan.actualPct < p.areaPct - 2)
    warns.push(L("Mặt chiếu thực ","Actual projection ") + fmtVi(plan.actualPct, 0) + L("% (đặt ","% (set ") + fmtVi(p.areaPct, 0) + "%).");
  if (!patch && state.prepared.thickness != null){
    if (plan.depth > state.prepared.thickness)
      warns.push(L("Sâu ","Depth ") + fmtVi(plan.depth, 1) + L(" > dày mẫu "," > model thickness ") + fmtVi(state.prepared.thickness, 1) + L(L(" mm — chặn tách.", " mm — split blocked.")," mm — split blocked."));
    else if (plan.depth + (p.clearanceOn ? p.clearance : 0) > state.prepared.thickness - 0.8)
      warns.push(L("Thành dưới hốc < 0,8 mm — giảm sâu.","Pocket floor < 0.8 mm — reduce depth."));
  }
  if (prep.holeCount > 0) warns.push(L("Vành khuyên — đĩa giữa ở lại thân, hốc bù nhập vào vùng bao quanh.","Ring shape — center disc stays in the body, fill pocket merges into the surrounding area."));
  if (!patch && plan.depth > 10 && state.prepared.thickness == null)
    warns.push(L("Sâu ","Depth ") + fmtVi(plan.depth, 1) + L(" mm, chưa đo được dày mẫu — kiểm tra hình chiếu."," mm, model thickness unknown — check the projection."));
  var closedComps = prep.comps.filter(function(c){ return c.closed; }).length;
  if (closedComps) warns.push(closedComps + L(" mảnh khối kín riêng — chuyển nguyên khối, không hốc."," separate closed shells — moved as solids, no pocket."));
  if (prep.nonManifoldEdges > 0) warns.push(L("Cạnh không manifold: ","Non-manifold edges: ") + fmtNum(prep.nonManifoldEdges) + ".");
  if (prep.comps.length > 30) warns.push(prep.comps.length + L(" mảnh rời nhỏ."," small loose pieces."));
  if (!patch && p.jointOn && plan.pinCount === 0 && closedComps < prep.comps.length)
    warns.push(L("Không đặt được trụ khớp nối.","Could not place joint pegs."));
  if (!patch && p.jointOn && plan.pinCapped) warns.push(L("Trụ bị thu nhỏ cho vừa vùng.","Pegs shrunk to fit the region."));
  return warns;
}
function renderSplitPanel(){
  var info = $("splitInfo");
  var btn = $("btnSplit");
  $("btnUndoSplit").disabled = !state.splitOps.length || state.busy;
  $("btnResetSplits").disabled = !state.splits.length || state.busy;
  var sel = selectedGroup();
  if (!state.model){ info.innerHTML = ""; btn.disabled = true; return; }
  if (!sel){ info.innerHTML = L("Bấm vùng màu trên mẫu.","Click a color region on the model."); btn.disabled = true; return; }
  var split = sel.regions.every(function(r){ return !!splitForRegion(r.key); })
    ? splitForRegion(sel.regions[0].key) : null;
  if (split){
    info.innerHTML = '<div class="si-head"><span class="swatch" style="background:' + split.hex +
      '"></span><span></span></div><div class="mono">Plate ' + plateNumberOf(split) + " · " +
      (split.params.cutStyle === "patch" ? L("vá mặt","patch")
        : fmtVi(split.planSummary.actualPct, 0) + "% · " + L("sâu","deep") + " " +
          fmtVi(split.planSummary.effectiveDepth != null
            ? split.planSummary.effectiveDepth : split.params.depth, 1) + " mm") +
      (split.flatness != null ? " · " + L("phẳng","flat") + " " + fmtVi(split.flatness, 2) + " mm" : "") + "</div>";
    info.querySelector(".si-head span:last-child").textContent = sel.g.name;
    btn.disabled = true;
    return;
  }
  if (!state.prepared || state.prepared.key !== selectionKey()){
    info.innerHTML = L(L("Đang tính mặt chiếu…", "Computing projection…"),"Computing projection…");
    btn.disabled = true;
    return;
  }
  var prep = state.prepared.prep;
  var plan = state.prepared.plan || SplitEngine.plan(prep, state.splitParams);
  var p = state.splitParams;
  var warns = splitWarnings();
  var patch = p.cutStyle === "patch";
  var parts = patch ? [L("vá mặt","patch")] : [
    fmtVi(plan.actualPct, 0) + "%",
    L("sâu","deep") + " " + fmtVi(plan.depth, 1) + " mm" + (plan.depthRaised ? L(" (ôm phần bù)"," (hugs fill)") : ""),
    p.cutMode === "flat" ? L("đáy phẳng","flat base") : L("khảm","inlay"),
    p.clearanceOn ? L("khe","gap") + " " + fmtVi(p.clearance, 2) + " mm · " + L("bù bao quanh","compensated") : L("không khe","no gap"),
    p.jointOn ? (plan.pinCount ? plan.pinCount + " " + L("trụ","pegs") + " Ø" + fmtVi(p.jointDiameter, 1) : L("0 trụ","0 pegs")) : L("không khớp","no joint")
  ];
  if (state.prepared.fills && state.prepared.fills.length)
    parts.push(L("gồm phần bù thành 1 khối","fill merged into one piece"));
  if (prep.holeCount > 0) parts.push(L("vành khuyên","ring"));
  var surround = state.prepared.surround ||
    (state.prepared.surround = surroundingColor(sel.regions));
  if (surround) parts.push(L("hốc bù","fill pocket") + " " + surround.name + " " + surround.hex);
  if (!patch && p.cutMode === "flat") parts.push(L("phẳng","flat") + " " + fmtVi(state.prepared.flatness || 0, 2) + " mm");
  if (!patch && state.prepared.thickness != null) parts.push(L("dày","thick") + " " + fmtVi(state.prepared.thickness, 1) + " mm");
  info.innerHTML =
    '<div class="si-head"><span class="swatch" style="background:' + sel.g.hex + '"></span><span></span></div>' +
    '<div class="mono">' + parts.join(" · ") + "</div>" +
    (warns.length ? "<ul>" + warns.map(function(){ return '<li class="si-warn"></li>'; }).join("") + "</ul>" : "");
  info.querySelector(".si-head span:last-child").textContent = sel.g.name;
  var warnEls = info.querySelectorAll(".si-warn");
  warns.forEach(function(t, i){ warnEls[i].textContent = t; });
  updateDepthLimitUI();
  var depthTooDeep = state.prepared.thickness != null && plan.depth > state.prepared.thickness;
  var flatBad = state.prepared.flatness != null && state.prepared.flatness > 0.01;
  btn.disabled = state.busy || depthTooDeep || flatBad;
  btn.textContent = L("Tách","Split");
}
function updateExportBtn(){
  var off = !state.model || !state.splits.length || state.busy;
  $("btnExport").disabled = off;
  var b3 = $("btnExport3MFAll");
  if (b3) b3.disabled = off;
}
function refreshAll(){
  computeGroups();
  renderFileInfo(); renderAlerts(); renderColorList();
  rebuildMeshes();
  renderChip();
}
/* ============================================================
   Nạp file
   ============================================================ */
async function setModel(model, sizeBytes, onProgress){
  model.sizeBytes = sizeBytes;
  state.model = model;
  if (onProgress) await onProgress("Đang phân tích hình học (" + fmtNum(model.triGroup.length) + L(" tam giác) …", " triangles) …"));
  state.analysis = analyzeModel(model);
  state.selectedKey = null; state.hiddenByKey = {}; state.selectAllColor = false;
  $("selectAllToggle").setAttribute("aria-pressed", "false");
  state.splits = []; state.splitOps = []; state.plateView = "assembled";
  state.workRev = 0; state.savedRev = 0; renderUnsavedChip();
  state.extraPocketSoup = new Float32Array(0); state.extraPocketSegments = [];
  plateGuidesSig = "";
  state.prepared = null; state.viewBottom = false;
  state.topology = null; state.bvh = null;
  state.selectToken++;
  $("explodeRange").value = 0; state.explode = 0;
  $("emptyState").classList.add("hide");
  /* Model vừa phải: dựng topology ngay để chia vùng liền nhau chuẩn và
     tô màu được luôn. Model rất lớn: dựng lười khi mở Tô màu,
     còn danh sách vùng vẫn chia được cho các màu nhỏ. */
  if (model.triGroup.length <= 350000){
    if (onProgress) await onProgress("Đang chia vùng màu liền nhau và dựng lưới tô màu …");
    state.topology = PaintEngine.buildTopology(model.positions, model.triGroup.length);
    state.bvh = PaintEngine.buildBVH(state.topology);
  }
  initPaintForModel(model);
  if (onProgress) await onProgress("Đang dựng lưới 3D theo từng vùng màu …");
  refreshAll();
  fitView();
}
async function loadFiles(fileList, skipUnsavedGuard){
  if (!licenceGate()) return;
  var files = Array.from(fileList || []);
  if (!files.length) return;
  var mtlFile = files.filter(function(f){ return /\.mtl$/i.test(f.name); })[0] || null;
  var main = files.filter(function(f){ return /\.(3mf|stl|obj|zip)$/i.test(f.name); })[0] || null;
  if (!main){ setStatus(L("Chưa thấy file .3mf / .stl / .obj.", "No .3mf / .stl / .obj file found.")); return; }
  /* Đang có việc chưa lưu: hỏi lưu trước khi thay bằng file mới. */
  if (!skipUnsavedGuard && !guardUnsavedWork({ type: "load", files: files })) return;
  state.busy = true; updateExportBtn();
  async function progress(msg){ setStatus(msg, true); await nextFrame(); }
  await progress("Đang đọc file " + main.name + " (" + fmtSize(main.size) + ") …");
  try {
    var buffer = await main.arrayBuffer();
    var ext = (main.name.split(".").pop() || "").toLowerCase();
    var model;
    if (ext === "stl") model = parseSTL(buffer, main.name);
    else if (ext === "obj") model = parseOBJ(new TextDecoder().decode(buffer), main.name, mtlFile ? await mtlFile.text() : null);
    else {
      await progress("Đang đọc 3MF…");
      var entries = await zipRead(buffer, function(name){
        return /\.(model|config|json|stl|obj|mtl|xml|rels|txt)$/i.test(name);
      });
      model = await modelFromZipEntries(entries, main.name, progress);
    }
    await setModel(model, main.size, progress);
    setStatus(fmtNum(model.triGroup.length) + L(" tam giác · ", " triangles · ") + fmtNum(state.colorGroups.length) +
      L(" màu · ", " colors · ") + fmtNum(state.groups.length) + L(" vùng", " regions"));
  } catch (err){
    console.error(err);
    setStatus("");
    var box = $("alerts"); box.innerHTML = "";
    var d = document.createElement("div"); d.className = "alert err";
    d.textContent = "Không đọc được " + main.name + ": " + (err && err.message ? err.message : err);
    box.appendChild(d);
  } finally {
    state.busy = false; updateExportBtn();
  }
}

/* ---------- Mô hình mẫu: tấm nấm có mảng màu chia thật trên mặt trước ----------
   Mặt trước là lưới ô 2 mm, mỗi ô thuộc đúng một màu, các mặt còn lại chia
   khớp theo ô nên toàn tấm là một khối kín có mảng màu như file 3MF đã tô.
   Chọn mũ đỏ để tách một vùng lớn, hoặc đốm trắng để thấy nhiều mảnh rời
   cùng màu gom chung một plate. */
function buildSampleModel(){
  var b = new ModelBuilder();
  var W = 96, H = 72, T = 10, cell = 2, nx = W / cell, nz = H / cell;
  var G = {
    sky: b.groupIndex("#7EC8E4", "Nền trời", true),
    grass: b.groupIndex("#3E9B4F", "Cỏ", true),
    wall: b.groupIndex("#EAD9A0", "Tường nhà", true),
    roof: b.groupIndex("#C0392B", "Mái nhà", true),
    door: b.groupIndex("#6B4A2B", "Cửa", true),
    window: b.groupIndex("#F5C542", "Cửa sổ", true),
    chimney: b.groupIndex("#8C5A3B", "Ống khói", true),
    sun: b.groupIndex("#FFD23F", "Mặt trời", true),
    cloud: b.groupIndex("#FFFFFF", "Mây", true),
    back: b.groupIndex("#5B7A8C", "Mặt sau & cạnh", true)
  };
  function tri(a, bb, c, gi){ b.addTri(a[0],a[1],a[2], bb[0],bb[1],bb[2], c[0],c[1],c[2], gi); }
  function frontGroup(cx, cz){
    /* Tranh ngôi nhà: trời, cỏ, tường, mái, cửa, cửa sổ, ống khói,
       mặt trời, mây. cz lớn = phía trên. */
    /* Mặt trời góc trái trên */
    if ((cx+32)*(cx+32) + (cz-26)*(cz-26) < 52) return G.sun;
    /* Mây góc phải trên (hai cụm bo tròn) */
    if (((cx-28)/13)*((cx-28)/13) + ((cz-24)/5)*((cz-24)/5) < 1) return G.cloud;
    if (((cx-20)/6)*((cx-20)/6) + ((cz-22)/4)*((cz-22)/4) < 1) return G.cloud;
    /* Ống khói (xét trước mái để nhô lên khỏi mái) */
    if (cx > 6 && cx < 12 && cz > 9 && cz < 22) return G.chimney;
    /* Mái nhà hình tam giác, đỉnh ở cz=22, đáy ở cz=6 */
    if (cz >= 6 && cz <= 22 && Math.abs(cx) <= 20 * (22 - cz) / 16) return G.roof;
    /* Thân nhà */
    if (Math.abs(cx) < 18 && cz >= -24 && cz < 6){
      if (Math.abs(cx) < 5 && cz < -8) return G.door;                         /* cửa chính */
      if (Math.abs(Math.abs(cx) - 10) < 3.5 && cz > -4 && cz < 3) return G.window; /* hai cửa sổ */
      return G.wall;
    }
    /* Cỏ dưới cùng */
    if (cz < -24) return G.grass;
    return G.sky;
  }
  var ix, iz, x, z;
  for (iz = 0; iz < nz; iz++) for (ix = 0; ix < nx; ix++){
    x = -W/2 + ix * cell; z = -H/2 + iz * cell;
    var gi = frontGroup(x + 1, z + 1);
    var a = [x, T/2, z], bb = [x+cell, T/2, z], c = [x+cell, T/2, z+cell], d = [x, T/2, z+cell];
    tri(a, d, c, gi); tri(a, c, bb, gi);              /* mặt trước, pháp tuyến +Y */
    var a2 = [x, -T/2, z], b2 = [x+cell, -T/2, z], c2 = [x+cell, -T/2, z+cell], d2 = [x, -T/2, z+cell];
    tri(a2, b2, c2, G.back); tri(a2, c2, d2, G.back); /* mặt sau, pháp tuyến -Y */
  }
  for (ix = 0; ix < nx; ix++){
    x = -W/2 + ix * cell;
    /* cạnh dưới z=-H/2, pháp tuyến -Z */
    tri([x,-T/2,-H/2], [x+cell,T/2,-H/2], [x+cell,-T/2,-H/2], G.back);
    tri([x,-T/2,-H/2], [x,T/2,-H/2], [x+cell,T/2,-H/2], G.back);
    /* cạnh trên z=H/2, pháp tuyến +Z */
    tri([x,-T/2,H/2], [x+cell,-T/2,H/2], [x+cell,T/2,H/2], G.back);
    tri([x,-T/2,H/2], [x+cell,T/2,H/2], [x,T/2,H/2], G.back);
  }
  for (iz = 0; iz < nz; iz++){
    z = -H/2 + iz * cell;
    /* cạnh trái x=-W/2, pháp tuyến -X */
    tri([-W/2,-T/2,z], [-W/2,T/2,z+cell], [-W/2,T/2,z], G.back);
    tri([-W/2,-T/2,z], [-W/2,-T/2,z+cell], [-W/2,T/2,z+cell], G.back);
    /* cạnh phải x=W/2, pháp tuyến +X */
    tri([W/2,-T/2,z], [W/2,T/2,z], [W/2,T/2,z+cell], G.back);
    tri([W/2,-T/2,z], [W/2,T/2,z+cell], [W/2,-T/2,z+cell], G.back);
  }
  return b.build({ name: "mau-ngoi-nha.3mf", typeLabel: "Mô hình mẫu", warnings: [] });
}
