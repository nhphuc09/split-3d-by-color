"use strict";
/* ============================================================
   Tách thủ công theo vùng màu -> plug khảm + hốc + plate riêng
   ============================================================ */
function prepareSelection(key, token){
  var sel = selectedGroup();
  if (!sel || state.selectedKey !== key) return;
  var selKey = selectionKey();
  setStatus(L("Đang tính mặt chiếu · ", "Computing projection · ") + sel.g.name + " · " + fmtNum(sel.g.triCount) + L(" tam giác …", " triangles …"), true);
  setTimeout(function(){
    if (token !== state.selectToken || state.selectedKey !== key) return;
    try {
      var sign = state.analysis.signedVolume < 0 ? -1 : 1;
      /* Phần bù đã nhập vào vùng này đi cùng thành một khối: mặt chiếu
         tính trên vùng + phần bù (ví dụ mắt trắng gồm cả hốc bù trắng
         của con ngươi), không còn vòng biên trong của vành khuyên. */
      var fills = fillsForRegions(sel.regions);
      var extraSoup = fills.length
        ? concatSoups(fills.map(function(f){ return f.soup; })) : null;
      var prep = SplitEngine.prepare(state.model.positions, sel.g.tris, sign, extraSoup);
      state.prepared = { key: selKey, prep: prep, thickness: null, plan: null,
        flatness: null, surround: surroundingColor(sel.regions),
        fills: fills.map(function(f){
          return { fillId: f.seg.fillId, hex: f.seg.hex,
            ownerRegionKey: f.seg.ownerRegionKey };
        }) };
      if (!state.prepared.surround && !state.topology){
        /* Model rất lớn chưa dựng topology: dựng lười để lấy màu bao
           quanh cho hốc, xong thì cập nhật panel/chip. */
        ensureTopology(function(){
          if (state.prepared && state.prepared.key === selKey && !state.prepared.surround){
            state.prepared.surround = surroundingColor(sel.regions);
            renderSplitPanel(); renderChip();
          }
        });
      }
      buildOverlay();
      refreshScene();
      renderSplitPanel(); renderChip();
      setStatus(sel.g.name +
        (state.prepared.fills.length ? L(" · gồm phần bù thành 1 khối", " · fill merged into one piece") : "") +
        (state.prepared.surround
          ? L(" · hốc bù ", " · fill pocket ") + state.prepared.surround.name + " " + state.prepared.surround.hex : ""));
      measureThickness(selKey, token);
    } catch (err){
      console.error(err);
      setStatus("Không tính được mặt chiếu cho vùng này: " + (err && err.message ? err.message : err));
    }
  }, 30);
}
async function measureThickness(key, token){
  if (!state.prepared || state.prepared.key !== key) return;
  var prep = state.prepared.prep;
  var total = state.model.triGroup.length;
  var mask = new Uint8Array(total);
  prep.tris.forEach(function(ti){ if (ti < total) mask[ti] = 1; });
  var comps = prep.comps.filter(function(c){ return !c.closed; }).slice(0, total > 400000 ? 1 : 2);
  var best = null;
  for (var i = 0; i < comps.length; i++){
    if (token !== state.selectToken || !state.prepared || state.prepared.key !== key) return;
    var comp = comps[i];
    /* Điểm xuất phát: trọng tâm tam giác gần tâm mảnh nhất, nhích ra
       ngoài một chút. prep.positions gồm cả phần bù nối ở cuối. */
    var pos = prep.positions;
    var bestTri = comp.tris[0], bestD = Infinity;
    comp.tris.forEach(function(lt){
      if (prep.tris[lt] >= total) return; /* bỏ tam giác phần bù */
      var o = prep.tris[lt] * 9;
      var cx = (pos[o] + pos[o+3] + pos[o+6]) / 3;
      var cy = (pos[o+1] + pos[o+4] + pos[o+7]) / 3;
      var cz = (pos[o+2] + pos[o+5] + pos[o+8]) / 3;
      var d = (cx-comp.centroid[0])**2 + (cy-comp.centroid[1])**2 + (cz-comp.centroid[2])**2;
      if (d < bestD){ bestD = d; bestTri = lt; }
    });
    var o2 = prep.tris[bestTri] * 9;
    var origin = [
      (pos[o2] + pos[o2+3] + pos[o2+6]) / 3 + comp.normal[0] * 0.05,
      (pos[o2+1] + pos[o2+4] + pos[o2+7]) / 3 + comp.normal[1] * 0.05,
      (pos[o2+2] + pos[o2+5] + pos[o2+8]) / 3 + comp.normal[2] * 0.05
    ];
    var dir = [-comp.normal[0], -comp.normal[1], -comp.normal[2]];
    var t = SplitEngine.rayThickness(pos, total, mask, origin, dir);
    if (t != null && (best == null || t < best)) best = t;
    await nextFrame();
  }
  if (token !== state.selectToken || !state.prepared || state.prepared.key !== key) return;
  state.prepared.thickness = best;
  updateDepthLimitUI();
  renderSplitPanel();
}
var previewTimer = null;
function schedulePreview(){
  if (previewTimer) return;
  previewTimer = setTimeout(function(){
    previewTimer = null;
    if (state.prepared){
      buildOverlay();
      renderSplitPanel(); renderChip();
    }
  }, 60);
}
function splitSelected(){
  if (!licenceGate()) return;
  var sel = selectedGroup();
  if (!sel || state.busy) return;
  var regions = sel.regions;
  if (regions.every(function(r){ return !!splitForRegion(r.key); })) return;
  if (!state.prepared || state.prepared.key !== selectionKey()){
    setStatus(L("Đang tính mặt chiếu…", "Computing projection…"));
    return;
  }
  var effDepth = state.prepared.plan ? state.prepared.plan.depth : state.splitParams.depth;
  if (state.prepared.thickness != null && effDepth > state.prepared.thickness){
    setStatus(L("Sâu hơn dày mẫu ", "Deeper than model thickness ") + fmtVi(state.prepared.thickness, 1) + " mm.");
    return;
  }
  if (state.prepared.flatness != null && state.prepared.flatness > 0.01){
    setStatus(L("Đáy lệch phẳng ", "Base off-flat ") + fmtVi(state.prepared.flatness, 2) + L(" mm — chặn tách.", " mm — split blocked."));
    return;
  }
  var g = sel.g;
  var params = Object.assign({}, state.splitParams);
  var prep = state.prepared.prep;
  /* Phần bù đang nhập vào vùng chọn: tách xong chúng đi cùng plug
     thành một khối, không còn ở thân chính. */
  var consumedFills = (state.prepared.fills || [])
    .map(function(f){ return findFillSegment(f.fillId); })
    .filter(function(f){ return f && !f.seg.consumed; });
  /* Phần bù mới thuộc vùng bao quanh (con ngươi đen -> phần bù trắng
     thuộc vùng mắt, mắt trắng -> phần bù skin thuộc vùng mặt). Luôn
     tính lại vùng bao quanh ngay tại lần tách này, không dùng kết
     quả chốt lúc chọn vùng: lần tách đầu tiên (mặc định tắt khe hở,
     chưa chạm nút nào) topology / vùng có thể vừa dựng xong hoặc vừa
     chia lại sau lúc chọn, kết quả cũ làm phần bù sai màu / sai chủ
     và thành vùng riêng. Chưa có topology thì dựng ngay một lần tại
     đây để phần bù không bao giờ rơi về xám / không chủ. */
  if (!state.topology){
    try {
      state.topology = PaintEngine.buildTopology(state.model.positions, state.model.triGroup.length);
      state.bvh = PaintEngine.buildBVH(state.topology);
    } catch (err){ console.error(err); }
  }
  var surround = surroundingColor(regions) || state.prepared.surround;
  if (surround) state.prepared.surround = surround;
  /* Tách vùng kề vùng đã tách (mắt sau con ngươi): đáy hốc sâu thêm
     0,03 mm so với hốc kề để hai đáy lồng nhau không trùng mặt phẳng. */
  if (surround && surround.adjacentSplitKeys && surround.adjacentSplitKeys.length){
    var maxExtra = 0;
    state.splits.forEach(function(sp){
      (sp.ops || []).forEach(function(o){
        if (o.regionKeys.some(function(k){
          return surround.adjacentSplitKeys.indexOf(k) >= 0;
        })) maxExtra = Math.max(maxExtra, (o.params && o.params.pocketExtra) || 0);
      });
    });
    params.pocketExtra = maxExtra + 0.03;
  }
  if (!surround){
    /* Không tìm được vùng kề nào: lấy vùng còn lại gần vùng chọn
       nhất, không lấy vùng lớn nhất (vùng lớn nhất thường là thân
       chính ở xa, làm phần bù sai màu thành vùng riêng). */
    var rest = remainingGroups().filter(function(rg){
      return regions.indexOf(rg) < 0;
    }).sort(function(a, b){
      var da = Math.hypot(a.centroid[0] - g.centroid[0],
        a.centroid[1] - g.centroid[1], a.centroid[2] - g.centroid[2]);
      var db = Math.hypot(b.centroid[0] - g.centroid[0],
        b.centroid[1] - g.centroid[1], b.centroid[2] - g.centroid[2]);
      return da - db;
    });
    surround = rest.length
      ? { hex: rest[0].hex, name: rest[0].baseName, ownerRegionKey: rest[0].key }
      : { hex: g.hex, name: g.baseName, ownerRegionKey: null };
  }
  state.busy = true; updateExportBtn(); renderSplitPanel();
  setStatus(L("Đang tách ", "Splitting ") + g.name + "…", true);
  setTimeout(function(){
    try {
      var gen = SplitEngine.generate(prep, params);
      if (gen.flatness != null && gen.flatness > 0.01)
        throw new Error(L("Đáy lệch phẳng ", "Base off-flat ") + fmtVi(gen.flatness, 2) + " mm.");
      /* Gắn mỗi mảnh với vùng liền nhau của nó. */
      gen.fragments.forEach(function(frag){
        var gi = frag.firstTri >= 0 ? state.triRegionIndex[frag.firstTri] : -1;
        frag.regionKey = gi >= 0 && state.groups[gi] ? state.groups[gi].key : regions[0].key;
      });
      var plugTriCount = gen.fragments.reduce(function(s2, f){ return s2 + f.triCount; }, 0);
      var manifold = null;
      if (plugTriCount <= 120000){
        var open = 0, nonManifold = 0;
        gen.fragments.forEach(function(f){
          var r = SplitEngine.manifoldReport(f.soup);
          open += r.openEdges; nonManifold += r.nonManifoldEdges;
        });
        manifold = { openEdges: open, nonManifoldEdges: nonManifold };
      }
      /* Các vùng cùng màu gom chung một plate: đã có plate của màu này
         thì thêm mảnh vào đó, chưa có thì tạo plate mới. */
      var split = splitByKey(g.colorKey);
      var isNewPlate = !split;
      if (!split){
        split = {
          id: Date.now() + "-" + state.splits.length,
          key: g.colorKey, hex: g.hex, name: g.baseName,
          params: params, regionKeys: [], ops: [],
          fragments: [], pocketSoup: new Float32Array(0), pocketSegments: [],
          plugVolume: 0, plugTriCount: 0, layout: null, manifold: null,
          flatness: null,
          planSummary: { actualPct: gen.plan.actualPct, pinCount: 0,
            pinDiameter: params.jointDiameter, maxPinHeight: 0, components: 0 }
        };
        state.splits.push(split);
      }
      var op = {
        id: Date.now() + "-" + state.splitOps.length + "-" +
          Math.floor(Math.random() * 1e9),
        regionKeys: regions.map(function(r){ return r.key; }),
        pocketHex: surround.hex, pocketName: surround.name,
        pocketOwnerRegionKey: surround.ownerRegionKey || null,
        consumedFillIds: consumedFills.map(function(f){ return f.seg.fillId; }),
        fragmentCount: gen.fragments.length,
        pocketLength: gen.pocketSoup.length,
        params: params,
        actualPct: gen.plan.actualPct, pinCount: gen.plan.pinCount,
        effectiveDepth: gen.plan.depth, depthRaised: !!gen.plan.depthRaised,
        flatness: gen.flatness, manifold: manifold,
        plugVolume: gen.plugVolume, plugTriCount: plugTriCount
      };
      split.ops.push(op);
      state.splitOps.push({ plateKey: split.key, op: op });
      regions.forEach(function(r){
        if (split.regionKeys.indexOf(r.key) < 0) split.regionKeys.push(r.key);
        state.hiddenByKey[r.key] = false;
      });
      split.fragments = split.fragments.concat(gen.fragments);
      /* Phần bù của vùng chọn giờ nằm trong plug: đánh dấu consumed
         để thân chính / xuất file không giữ lại bản sao ở thân. */
      consumedFills.forEach(function(f){
        f.seg.consumed = true;
        f.seg.consumedBy = op.id;
      });
      var pocketOffset = split.pocketSoup.length;
      var mergedPocket = new Float32Array(split.pocketSoup.length + gen.pocketSoup.length);
      mergedPocket.set(split.pocketSoup);
      mergedPocket.set(gen.pocketSoup, split.pocketSoup.length);
      split.pocketSoup = mergedPocket;
      if (!split.pocketSegments) split.pocketSegments = [];
      split.pocketSegments.push({
        length: gen.pocketSoup.length, offset: pocketOffset,
        hex: surround.hex, name: surround.name,
        ownerRegionKey: surround.ownerRegionKey || null,
        fillId: op.id, consumed: false
      });
      split.plugVolume += gen.plugVolume;
      split.plugTriCount += plugTriCount;
      split.params = params;
      split.layout = SplitEngine.layoutPlate(split.fragments);
      /* Tổng hợp thông số plate từ các lần tách. */
      var totalPins = 0, totalComps = 0, weightedPct = 0, pctWeight = 0;
      var openTotal = 0, nonManTotal = 0, manifoldKnown = true, flatMax = null;
      split.ops.forEach(function(o){
        totalPins += o.pinCount;
        totalComps += o.fragmentCount;
        weightedPct += o.actualPct * Math.max(o.plugVolume, 0.001);
        pctWeight += Math.max(o.plugVolume, 0.001);
        if (o.manifold){ openTotal += o.manifold.openEdges; nonManTotal += o.manifold.nonManifoldEdges; }
        else manifoldKnown = false;
        if (o.flatness != null) flatMax = flatMax == null ? o.flatness : Math.max(flatMax, o.flatness);
      });
      split.planSummary = {
        actualPct: pctWeight > 0 ? weightedPct / pctWeight : gen.plan.actualPct,
        pinCount: totalPins, pinDiameter: params.jointDiameter,
        maxPinHeight: gen.plan.maxPinHeight, components: totalComps,
        effectiveDepth: Math.max.apply(null,
          split.ops.map(function(o){ return o.effectiveDepth != null ? o.effectiveDepth : o.params.depth; }))
      };
      split.manifold = manifoldKnown ? { openEdges: openTotal, nonManifoldEdges: nonManTotal } : null;
      split.flatness = flatMax;
      state.prepared = null;
      clearOverlay();
      removeSplitMeshes(split);
      createSplitMeshes(split);
      /* Phần bù vừa đi cùng plug: gỡ lưới hốc bù của nó khỏi thân. */
      var creatorSplits = {};
      consumedFills.forEach(function(f){
        if (f.split && f.split !== split) creatorSplits[f.split.id] = f.split;
      });
      Object.keys(creatorSplits).forEach(function(id){
        removeSplitMeshes(creatorSplits[id]);
        createSplitMeshes(creatorSplits[id]);
      });
      if (consumedFills.some(function(f){ return !f.split; }))
        refreshExtraPocketMeshes();
      /* Tách là tách: thấy ngay các plate cạnh nhau như Bambu Studio,
         phần bù trên thân nhập vào vùng bao quanh. Chỉ bấm Lắp ráp mới
         ráp lại; chọn vùng kế tiếp bấm thẳng vào thân trên Plate 1. */
      plateGuidesSig = "";
      renderColorList(); renderPlateTabs(); renderPlateList();
      setPlateView("plates");
      markWorkChanged();
      setStatus(L("Đã tách ", "Split ") + g.name + " → Plate " + plateNumberOf(split) +
        (params.cutStyle === "patch" ? L(" · vá mặt", " · patch") : "") +
        (consumedFills.length ? L(" · gồm phần bù thành 1 khối", " · fill merged into one piece") : "") +
        L(" · hốc bù ", " · fill pocket ") + surround.name + " " + surround.hex +
        (manifold && manifold.openEdges ? L(" · cạnh hở ", " · open edges ") + fmtNum(manifold.openEdges) : "") +
        (gen.flatness != null ? L(" · phẳng ", " · flat ") + fmtVi(gen.flatness, 2) + " mm" : ""));
    } catch (err){
      console.error(err);
      setStatus(L("Tách lỗi: ", "Split error: ") + (err && err.message ? err.message : err));
    } finally {
      state.busy = false; updateExportBtn(); renderSplitPanel();
    }
  }, 30);
}
function undoLastSplit(){
  if (!state.splitOps.length || state.busy) return;
  var entry = state.splitOps.pop();
  var split = splitByKey(entry.plateKey);
  if (!split) return;
  var op = entry.op;
  split.ops = split.ops.filter(function(o){ return o !== op; });
  split.fragments = split.fragments.slice(0, split.fragments.length - op.fragmentCount);
  split.pocketSoup = split.pocketSoup.slice(0, split.pocketSoup.length - op.pocketLength);
  if (split.pocketSegments && split.pocketSegments.length)
    split.pocketSegments = split.pocketSegments.slice(0, split.pocketSegments.length - 1);
  split.plugVolume -= op.plugVolume;
  split.plugTriCount -= op.plugTriCount;
  op.regionKeys.forEach(function(k){
    split.regionKeys = split.regionKeys.filter(function(x){ return x !== k; });
  });
  /* Phần bù từng đi cùng plug này quay về thân, nhập lại vào vùng
     bao quanh của nó. */
  var restoredFills = (op.consumedFillIds || [])
    .map(function(id){ return findFillSegment(id); })
    .filter(function(f){ return !!f; });
  restoredFills.forEach(function(f){
    f.seg.consumed = false;
    f.seg.consumedBy = null;
  });
  removeSplitMeshes(split);
  var plateRemoved = split.ops.length === 0;
  if (plateRemoved){
    state.splits = state.splits.filter(function(x){ return x !== split; });
  } else {
    split.layout = SplitEngine.layoutPlate(split.fragments);
    split.planSummary.pinCount -= op.pinCount;
    split.planSummary.components -= op.fragmentCount;
    split.planSummary.effectiveDepth = Math.max.apply(null,
      split.ops.map(function(o){ return o.effectiveDepth != null ? o.effectiveDepth : o.params.depth; }));
    createSplitMeshes(split);
  }
  var creatorSplits = {};
  restoredFills.forEach(function(f){
    if (f.split && f.split !== split && state.splits.indexOf(f.split) >= 0)
      creatorSplits[f.split.id] = f.split;
  });
  Object.keys(creatorSplits).forEach(function(id){
    removeSplitMeshes(creatorSplits[id]);
    createSplitMeshes(creatorSplits[id]);
  });
  if (restoredFills.some(function(f){ return !f.split; }))
    refreshExtraPocketMeshes();
  state.plateView = state.splits.length ? "plates" : "assembled";
  state.viewBottom = false;
  plateGuidesSig = "";
  state.splitParams = Object.assign({}, op.params);
  syncSplitParamInputs();
  renderColorList(); renderPlateTabs(); renderPlateList(); refreshScene();
  if (op.regionKeys.length) selectGroup(op.regionKeys[0], { scrollRow: true });
  markWorkChanged();
  setStatus(L("Hoàn tác tách ", "Undid split ") + split.name + ".");
}
function clearAllSplits(){
  state.splits.forEach(function(split){ removeSplitMeshes(split); });
  extraPocketMeshes.forEach(disposeMesh);
  extraPocketMeshes = [];
  state.splits = [];
  state.splitOps = [];
  state.extraPocketSoup = new Float32Array(0);
  state.extraPocketSegments = [];
  plateGuidesSig = "";
  if (state.plateView !== "assembled") state.plateView = "assembled";
  state.viewBottom = false;
}
function resetSplits(){
  if (!state.splits.length || state.busy) return;
  clearAllSplits();
  state.prepared = null;
  renderColorList(); renderPlateTabs(); renderPlateList(); refreshScene(); renderChip(); renderSplitPanel();
  if (state.selectedKey && selectedRegions().some(function(g){ return !splitForRegion(g.key); }))
    prepareSelection(state.selectedKey, ++state.selectToken);
  markWorkChanged();
  setStatus(L("Đã đặt lại plate.", "Plates reset."));
}

/* ---------- Thân chính (plate 1) ---------- */
function remainingGroups(){
  return state.groups.filter(function(g){ return !splitForRegion(g.key); });
}
function bodyTriCount(){
  var n = remainingGroups().reduce(function(s, g){ return s + g.triCount; }, 0);
  activeFillSegments().forEach(function(f){ n += f.soup.length / 9; });
  return n;
}
/* Thân chính = vùng chưa tách + phần bù còn ở thân. Phần bù đã đi
   cùng plug của vùng bao quanh (consumed) không còn ở thân nữa. */
function buildBodySoup(){
  var pos = state.model.positions;
  var flip = state.analysis.signedVolume < 0;
  var fills = activeFillSegments();
  var total = 0;
  remainingGroups().forEach(function(g){ total += g.tris.length * 9; });
  fills.forEach(function(f){ total += f.soup.length; });
  var soup = new Float32Array(total);
  var w = 0;
  remainingGroups().forEach(function(g){
    g.tris.forEach(function(ti){
      var o = ti * 9;
      if (!flip){
        for (var c = 0; c < 9; c++) soup[w++] = pos[o + c];
      } else {
        soup[w++] = pos[o]; soup[w++] = pos[o+1]; soup[w++] = pos[o+2];
        soup[w++] = pos[o+6]; soup[w++] = pos[o+7]; soup[w++] = pos[o+8];
        soup[w++] = pos[o+3]; soup[w++] = pos[o+4]; soup[w++] = pos[o+5];
      }
    });
  });
  fills.forEach(function(f){
    soup.set(f.soup, w);
    w += f.soup.length;
  });
  return soup;
}
/* Thân chính kèm màu từng tam giác: vùng còn lại giữ đúng màu của nó,
   phần bù theo màu vùng bao quanh mà nó nhập vào (phần bù con ngươi
   là trắng mắt, phần bù mắt là skin) — xuất 3MF giữ đúng filament. */
function dominantBodyHex(){
  var rem = remainingGroups().slice().sort(function(a, b){ return b.area - a.area; });
  if (rem.length) return rem[0].hex;
  return state.splits.length ? state.splits[0].hex : "#8B96A5";
}
function buildBodySoupWithColors(){
  var soup = buildBodySoup();
  var triHex = [];
  remainingGroups().forEach(function(g){
    for (var i = 0; i < g.tris.length; i++) triHex.push(g.hex);
  });
  var dom = dominantBodyHex();
  activeFillSegments().forEach(function(f){
    var n = f.soup.length / 9;
    var hex = f.seg.ownerRegionKey ? fillHexOf(f.seg) : (f.seg.hex || dom);
    for (var i = 0; i < n; i++) triHex.push(hex);
  });
  return { soup: soup, triHex: triHex, extruderHex: dom };
}
var _bodyBBoxCache = { sig: null, bbox: null };
function bodyBBox(){
  var sig = state.splits.map(function(s){ return s.id + ":" + s.regionKeys.join(","); }).join("|") +
    "#" + state.groups.length + "#" + state.splitOps.length + "#" +
    allFillSegments().map(function(f){ return f.seg.consumed ? "1" : "0"; }).join("");
  if (_bodyBBoxCache.sig === sig && _bodyBBoxCache.bbox) return _bodyBBoxCache.bbox;
  var pos = state.model.positions;
  var min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  function eat(x, y, z){
    if (x < min[0]) min[0] = x; if (y < min[1]) min[1] = y; if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x; if (y > max[1]) max[1] = y; if (z > max[2]) max[2] = z;
  }
  remainingGroups().forEach(function(g){
    g.tris.forEach(function(ti){
      var o = ti * 9;
      eat(pos[o], pos[o+1], pos[o+2]);
      eat(pos[o+3], pos[o+4], pos[o+5]);
      eat(pos[o+6], pos[o+7], pos[o+8]);
    });
  });
  activeFillSegments().forEach(function(f){
    var s = f.soup;
    for (var i = 0; i < s.length; i += 3) eat(s[i], s[i+1], s[i+2]);
  });
  if (min[0] === Infinity){ min = [0,0,0]; max = [0,0,0]; }
  var bbox = { min: min, max: max, dims: [max[0]-min[0], max[1]-min[1], max[2]-min[2]] };
  _bodyBBoxCache = { sig: sig, bbox: bbox };
  return bbox;
}
function bodyLayoutMatrix(){
  var bb = bodyBBox();
  return SplitEngine.translationMatrix(
    -(bb.min[0] + bb.max[0]) / 2, -(bb.min[1] + bb.max[1]) / 2, -bb.min[2]);
}
function plateSoup(split, layoutMode){
  if (!split){
    var body = buildBodySoup();
    return layoutMode === "plate" ? SplitEngine.transformSoup(body, bodyLayoutMatrix()) : body;
  }
  var total = split.fragments.reduce(function(s, f){ return s + f.soup.length; }, 0);
  var soup = new Float32Array(total);
  var w = 0;
  split.fragments.forEach(function(frag, fi){
    var part = layoutMode === "plate"
      ? SplitEngine.transformSoup(frag.soup, split.layout.matrices[fi])
      : frag.soup;
    soup.set(part, w);
    w += part.length;
  });
  return soup;
}

/* ============================================================
   Xuất file: STL binary / 3MF cho từng plate
   ============================================================ */
function buildSTLBytesFromSoup(soup){
  var n = soup.length / 9;
  var buf = new ArrayBuffer(84 + n * 50);
  var dv = new DataView(buf);
  dv.setUint32(80, n, true);
  for (var i = 0; i < n; i++){
    var o = i * 9;
    var ax=soup[o], ay=soup[o+1], az=soup[o+2];
    var bx=soup[o+3], by=soup[o+4], bz=soup[o+5];
    var cx=soup[o+6], cy=soup[o+7], cz=soup[o+8];
    var ux=bx-ax, uy=by-ay, uz=bz-az, vx=cx-ax, vy=cy-ay, vz=cz-az;
    var nx=uy*vz-uz*vy, ny=uz*vx-ux*vz, nz=ux*vy-uy*vx;
    var len = Math.sqrt(nx*nx+ny*ny+nz*nz) || 1;
    var base = 84 + i * 50;
    dv.setFloat32(base, nx/len, true); dv.setFloat32(base+4, ny/len, true); dv.setFloat32(base+8, nz/len, true);
    for (var k = 0; k < 9; k++) dv.setFloat32(base + 12 + k*4, soup[o + k], true);
  }
  return new Uint8Array(buf);
}
function xmlEsc(s){ return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }
async function soupToMeshXml(soup, triFilament, defaultFilament){
  var rc = new Int32Array(1 << 16), rcLen = 0;
  var buckets = new Map();
  function vid(x, y, z){
    var ix = Math.round(x * 10000), iy = Math.round(y * 10000), iz = Math.round(z * 10000);
    var h = (Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791)) >>> 0;
    var bucket = buckets.get(h);
    if (bucket){
      for (var i = 0; i < bucket.length; i++){
        var id = bucket[i];
        if (rc[id*3] === ix && rc[id*3+1] === iy && rc[id*3+2] === iz) return id;
      }
    } else { bucket = []; buckets.set(h, bucket); }
    var nid = rcLen / 3;
    if (rcLen + 3 > rc.length){ var nr = new Int32Array(rc.length * 2); nr.set(rc); rc = nr; }
    rc[rcLen++] = ix; rc[rcLen++] = iy; rc[rcLen++] = iz;
    bucket.push(nid);
    return nid;
  }
  var tParts = [];
  var n = soup.length / 9;
  for (var ti = 0; ti < n; ti++){
    var o = ti * 9;
    var a = vid(soup[o], soup[o+1], soup[o+2]);
    var b2 = vid(soup[o+3], soup[o+4], soup[o+5]);
    var c = vid(soup[o+6], soup[o+7], soup[o+8]);
    var pc = "";
    if (triFilament && triFilament[ti] && triFilament[ti] !== defaultFilament)
      pc = ' paint_color="' + encodePaintColor(triFilament[ti]) + '"';
    tParts.push('<triangle v1="' + a + '" v2="' + b2 + '" v3="' + c + '"' + pc + '/>');
    if (ti > 0 && ti % 300000 === 0) await nextFrame();
  }
  function fmtCoord(v){
    var sign = v < 0 ? "-" : ""; v = Math.abs(v);
    var frac = String(v % 10000);
    while (frac.length < 4) frac = "0" + frac;
    return sign + Math.floor(v / 10000) + "." + frac;
  }
  var vParts = [];
  for (var vi = 0; vi < rcLen; vi += 3)
    vParts.push('<vertex x="' + fmtCoord(rc[vi]) + '" y="' + fmtCoord(rc[vi+1]) + '" z="' + fmtCoord(rc[vi+2]) + '"/>');
  return "<vertices>" + vParts.join("") + "</vertices><triangles>" + tParts.join("") + "</triangles>";
}
function normHex(hex){
  var h = String(hex || "#8B96A5").toUpperCase();
  return /^#[0-9A-F]{6}$/.test(h) ? h : "#8B96A5";
}
/* Dữ liệu 1 plate để xuất: soup đã xếp trên plate (tâm XY = 0, đáy z = 0)
   + màu từng tam giác + màu extruder chính của plate. */
function plateExportData(split, layoutMode){
  if (!split){
    var body = buildBodySoupWithColors();
    return {
      name: "Plate 1 - " + L("Thân chính", "Main body"), shortName: L("Thân chính", "Main body"),
      soup: layoutMode === "plate"
        ? SplitEngine.transformSoup(body.soup, bodyLayoutMatrix()) : body.soup,
      triHex: body.triHex, extruderHex: body.extruderHex
    };
  }
  var triHex = [];
  split.fragments.forEach(function(frag){
    var region = frag.regionKey ? regionByKey(frag.regionKey) : null;
    var hex = region ? region.hex : split.hex;
    for (var i = 0; i < frag.triCount; i++) triHex.push(hex);
  });
  return {
    name: "Plate " + plateNumberOf(split) + " - " + split.name,
    shortName: split.name,
    soup: plateSoup(split, layoutMode),
    triHex: triHex, extruderHex: split.hex
  };
}
function bambuProjectSettings(filaments, bedX, bedY){
  var n = filaments.length;
  function rep(v){ return filaments.map(function(){ return v; }); }
  var flushMatrix = [];
  for (var i = 0; i < n; i++)
    for (var j = 0; j < n; j++) flushMatrix.push(i === j ? "0" : "140");
  var flushVector = [];
  for (var k = 0; k < 2 * n; k++) flushVector.push("140");
  return JSON.stringify({
    name: "project_settings", from: "project", version: "02.04.00.70",
    printer_model: "Bambu Lab X1 Carbon",
    printer_settings_id: "Bambu Lab X1 Carbon 0.4 nozzle",
    print_settings_id: "0.20mm Standard @BBL X1C",
    default_print_profile: "0.20mm Standard @BBL X1C",
    printable_area: ["0x0", bedX + "x0", bedX + "x" + bedY, "0x" + bedY],
    printable_height: String(Math.max(bedX, bedY)),
    curr_bed_type: "Textured PEI Plate",
    nozzle_diameter: ["0.4"], layer_height: "0.2",
    enable_support: "0", enable_prime_tower: n > 1 ? "1" : "0",
    wipe_tower_x: ["180"], wipe_tower_y: ["180"],
    single_extruder_multi_material: "1",
    filament_colour: filaments.map(function(f){ return f.hex; }),
    filament_multi_colour: filaments.map(function(f){ return f.hex; }),
    filament_type: rep("PLA"),
    filament_settings_id: rep("Bambu PLA Basic @BBL X1C"),
    default_filament_profile: ["Bambu PLA Basic @BBL X1C"],
    filament_vendor: rep("Bambu Lab"),
    filament_ids: rep("GFA00"),
    filament_diameter: rep("1.75"), filament_density: rep("1.26"),
    filament_flow_ratio: rep("0.98"),
    filament_colour_type: rep("1"),
    filament_map: rep("1"),
    filament_self_index: filaments.map(function(f, i){ return String(i + 1); }),
    nozzle_temperature: rep("220"), nozzle_temperature_initial_layer: rep("220"),
    hot_plate_temp: rep("65"), hot_plate_temp_initial_layer: rep("65"),
    textured_plate_temp: rep("65"), textured_plate_temp_initial_layer: rep("65"),
    flush_volumes_matrix: flushMatrix, flush_volumes_vector: flushVector,
    flush_multiplier: ["1"], filament_map_mode: "Auto For Flush"
  });
}
/* 3MF project đúng cấu trúc Bambu Studio:
   - 3D/3dmodel.model: metadata Application BambuStudio + component
     p:path tới 3D/Objects/object_N.model (Production extension)
   - mỗi plate 1 object (id chẵn) + 1 part lưới (id lẻ) trong file riêng
   - màu: extruder trong model_settings + filament_colour trong
     project_settings + paint_color từng tam giác khác màu extruder
   - plate: <plate> trong model_settings VÀ toạ độ build item trong
     không gian chung: plate xếp lưới cols = ceil(sqrt(số plate)),
     stride = bàn x 1,2 (LOGICAL_PART_PLATE_GAP = 1/5 của Bambu),
     hàng sau lùi -Y. Bản cũ dùng stride = bàn, +Y nên Bambu xếp sai plate. */
async function buildBambu3MFBlob(plates, opts){
  opts = opts || {};
  var bedX = clamp(state.bed.x || 256, 50, 1000);
  var bedY = clamp(state.bed.y || 256, 50, 1000);
  var filaments = [], filamentIndexOf = {};
  function filamentOf(hex){
    var h = normHex(hex);
    if (filamentIndexOf[h] == null){
      filamentIndexOf[h] = filaments.length + 1;
      filaments.push({ hex: h });
    }
    return filamentIndexOf[h];
  }
  plates.forEach(function(pl){ pl.extruder = filamentOf(pl.extruderHex); });
  plates.forEach(function(pl){
    pl.triFilament = pl.triHex ? pl.triHex.map(filamentOf) : null;
  });
  var cols = Math.max(1, Math.ceil(Math.sqrt(plates.length)));
  var strideX = bedX * 1.2, strideY = bedY * 1.2;
  function uuid(seed, suffix){
    return seed.toString(16).padStart(8, "0") + suffix;
  }
  var fmtT = function(v){ return (Math.round(v * 1000) / 1000).toString(); };
  var rootObjects = [], buildItems = [], settingsObjects = [],
      settingsPlates = [], assembleItems = [], objectFiles = [], relItems = [],
      cutObjects = [], filamentSequence = {};
  for (var i = 0; i < plates.length; i++){
    var pl = plates[i];
    var partId = 2 * i + 1, objectId = 2 * i + 2;
    if (opts.onProgress) await opts.onProgress(pl, i, plates.length);
    var meshXml = await soupToMeshXml(pl.soup, pl.triFilament, pl.extruder);
    var faceCount = pl.soup.length / 9;
    objectFiles.push({
      name: "3D/Objects/object_" + (i + 1) + ".model",
      data: '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021">' +
        '<metadata name="BambuStudio:3mfVersion">1</metadata><resources>' +
        '<object id="' + partId + '" p:UUID="' + uuid(0x10000 + i, "-81cb-4c03-9d28-80fed5dfa1dc") +
        '" type="model"><mesh>' + meshXml + "</mesh></object>" +
        "</resources><build/></model>"
    });
    relItems.push('<Relationship Target="/3D/Objects/object_' + (i + 1) +
      '.model" Id="rel-' + (i + 1) +
      '" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>');
    rootObjects.push(
      '<object id="' + objectId + '" p:UUID="' + uuid(i + 1, "-61cb-4c03-9d28-80fed5dfa1dc") +
      '" type="model"><components>' +
      '<component p:path="/3D/Objects/object_' + (i + 1) + '.model" objectid="' + partId +
      '" p:UUID="' + uuid(0x10000 + i, "-b206-40ff-9872-83e8017abed1") +
      '" transform="1 0 0 0 1 0 0 0 1 0 0 0"/></components></object>');
    var col = i % cols, row = Math.floor(i / cols);
    var originX = col * strideX, originY = -row * strideY;
    var tx = opts.preserveCoords ? originX : originX + bedX / 2;
    var ty = opts.preserveCoords ? originY : originY + bedY / 2;
    var transform = "1 0 0 0 1 0 0 0 1 " + fmtT(tx) + " " + fmtT(ty) + " 0";
    buildItems.push('<item objectid="' + objectId + '" p:UUID="' +
      uuid(i + 2, "-b1ec-4553-aec9-835e5b724bb4") +
      '" transform="' + transform + '" printable="1"/>');
    settingsObjects.push(
      '<object id="' + objectId + '">' +
      '<metadata key="name" value="' + xmlEsc(pl.name) + '"/>' +
      '<metadata key="extruder" value="' + pl.extruder + '"/>' +
      '<metadata face_count="' + faceCount + '"/>' +
      '<part id="' + partId + '" subtype="normal_part">' +
      '<metadata key="name" value="' + xmlEsc(pl.name) + '"/>' +
      '<metadata key="extruder" value="' + pl.extruder + '"/>' +
      '<metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>' +
      '<metadata key="source_object_id" value="0"/>' +
      '<metadata key="source_volume_id" value="0"/>' +
      '<metadata key="source_offset_x" value="0"/>' +
      '<metadata key="source_offset_y" value="0"/>' +
      '<metadata key="source_offset_z" value="0"/>' +
      '<mesh_stat face_count="' + faceCount + '" edges_fixed="0" degenerate_facets="0" facets_removed="0" facets_reversed="0" backwards_edges="0"/>' +
      "</part></object>");
    settingsPlates.push(
      "<plate>" +
      '<metadata key="plater_id" value="' + (i + 1) + '"/>' +
      '<metadata key="plater_name" value="' + xmlEsc(pl.shortName || "") + '"/>' +
      '<metadata key="locked" value="false"/>' +
      '<metadata key="filament_map_mode" value="Auto For Flush"/>' +
      '<metadata key="gcode_file" value=""/>' +
      "<model_instance>" +
      '<metadata key="object_id" value="' + objectId + '"/>' +
      '<metadata key="instance_id" value="0"/>' +
      '<metadata key="identify_id" value="' + (1000 + i) + '"/>' +
      "</model_instance></plate>");
    assembleItems.push('<assemble_item object_id="' + objectId +
      '" instance_id="0" transform="' + transform + '" offset="0 0 0"/>');
    cutObjects.push('<object id="' + partId + '"><cut_id id="0" check_sum="1" connectors_cnt="0"/></object>');
    filamentSequence["plate_" + (i + 1)] = { sequence: [] };
  }
  var today = new Date().toISOString().slice(0, 10);
  var modelXml = '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" unit="millimeter" xml:lang="en-US" requiredextensions="p" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021">' +
    '<metadata name="Application">BambuStudio-02.04.00.70</metadata>' +
    '<metadata name="BambuStudio:3mfVersion">1</metadata>' +
    '<metadata name="CreationDate">' + today + "</metadata>" +
    '<metadata name="ModificationDate">' + today + "</metadata>" +
    '<metadata name="Title">' + xmlEsc(baseName()) + "</metadata>" +
    "<resources>" + rootObjects.join("") + "</resources>" +
    '<build p:UUID="2c7c17d8-22b5-4d84-8835-1976022ea369">' + buildItems.join("") +
    "</build></model>";
  var modelSettings = '<?xml version="1.0" encoding="UTF-8"?>\n<config>\n' +
    settingsObjects.join("\n") + "\n" + settingsPlates.join("\n") +
    "\n<assemble>\n" + assembleItems.join("\n") + "\n</assemble>\n</config>";
  var ct = '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>' +
    '<Default Extension="png" ContentType="image/png"/>' +
    '<Default Extension="gcode" ContentType="text/x.gcode"/></Types>';
  var rels = '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>' +
    "</Relationships>";
  var modelRels = '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    relItems.join("") + "</Relationships>";
  var sliceInfo = '<?xml version="1.0" encoding="UTF-8"?>\n<config>\n  <header>\n' +
    '    <header_item key="X-BBL-Client-Type" value="slicer"/>\n' +
    '    <header_item key="X-BBL-Client-Version" value="02.04.00.70"/>\n  </header>\n</config>';
  return zipWriteAsync([
    { name: "[Content_Types].xml", data: ct },
    { name: "_rels/.rels", data: rels },
    { name: "3D/3dmodel.model", data: modelXml },
    { name: "3D/_rels/3dmodel.model.rels", data: modelRels }
  ].concat(objectFiles).concat([
    { name: "Metadata/project_settings.config", data: bambuProjectSettings(filaments, bedX, bedY) },
    { name: "Metadata/model_settings.config", data: modelSettings },
    { name: "Metadata/cut_information.xml", data: '<?xml version="1.0" encoding="utf-8"?>\n<objects>\n' + cutObjects.join("\n") + "\n</objects>" },
    { name: "Metadata/slice_info.config", data: sliceInfo },
    { name: "Metadata/filament_sequence.json", data: JSON.stringify(filamentSequence) }
  ]));
}
function baseName(){
  return slug((state.model.name || "model").replace(/\.(3mf|stl|obj|zip)$/i, "")) || "model";
}
function plateFileName(split, ext){
  if (!split) return "plate_01_than-chinh." + ext;
  return "plate_" + String(plateNumberOf(split)).padStart(2, "0") + "_" +
    slug(split.name) + "_" + split.hex.replace("#", "") + "." + ext;
}
async function plateFileData(split){
  if (state.exportFormat === "stl")
    return buildSTLBytesFromSoup(plateSoup(split, state.exportLayout));
  var blob = await buildBambu3MFBlob(
    [plateExportData(split, state.exportLayout)],
    { preserveCoords: state.exportLayout === "original" });
  return new Uint8Array(await blob.arrayBuffer());
}
function flatBadSplit(split){
  return split && split.flatness != null && split.flatness > 0.01;
}
async function exportPlateFile(split){
  if (!licenceGate()) return;
  if (!state.model || state.busy) return;
  if (flatBadSplit(split)){
    setStatus("Plate " + plateNumberOf(split) + L(" đáy lệch phẳng ", " off-flat base ") +
      fmtVi(split.flatness, 2) + L(" mm — chặn xuất.", " mm — export blocked."));
    return;
  }
  if (!split && !state.splits.length){ setStatus(L("Chưa tách vùng nào.", "No regions split yet.")); return; }
  state.busy = true; updateExportBtn();
  var label = split ? "Plate " + plateNumberOf(split) + " · " + split.name : "Plate 1 · " + L("Thân chính", "Main body");
  setStatus(L("Đang tạo ", "Creating ") + label + "…", true);
  await nextFrame();
  try {
    var data = await plateFileData(split);
    var type = state.exportFormat === "stl" ? "model/stl" : "model/3mf";
    downloadBlob(new Blob([data], { type: type }), baseName() + "_" + plateFileName(split, state.exportFormat));
    setStatus(L("Đã tải ", "Downloaded ") + label + " (" + state.exportFormat.toUpperCase() + ").");
  } catch (err){
    console.error(err);
    setStatus(L("Xuất lỗi: ", "Export error: ") + (err && err.message ? err.message : err));
  } finally { state.busy = false; updateExportBtn(); }
}
/* Xuất 1 file 3MF Bambu đủ plate, giữ màu từng vùng. */
async function exportMultiPlate3MF(){
  if (!licenceGate()) return false;
  if (!state.model || state.busy || !state.splits.length) return false;
  var bad = state.splits.filter(flatBadSplit)[0];
  if (bad){
    setStatus("Plate " + plateNumberOf(bad) + L(" đáy lệch phẳng ", " off-flat base ") +
      fmtVi(bad.flatness, 2) + L(" mm — chặn xuất.", " mm — export blocked."));
    return false;
  }
  state.busy = true; updateExportBtn();
  setStatus(L("Đang tạo 3MF ", "Creating 3MF ") + (state.splits.length + 1) + L(" plate…", " plates…"), true);
  await nextFrame();
  try {
    var plates = [plateExportData(null, "plate")].concat(
      state.splits.map(function(split){ return plateExportData(split, "plate"); }));
    var blob = await buildBambu3MFBlob(plates, {
      onProgress: async function(pl, i, total){
        setStatus(L("Đang đóng gói ", "Packing ") + pl.name + " (" + (i + 1) + "/" + total + ")…", true);
        await nextFrame();
      }
    });
    downloadBlob(blob, baseName() + "_tach-du-" + plates.length + "-plate.3mf");
    markWorkSaved();
    setStatus(L("Đã tải 3MF ", "Downloaded 3MF ") + plates.length + L(" plate (", " plates (") + fmtSize(blob.size) + ").");
    return true;
  } catch (err){
    console.error(err);
    setStatus(L("Xuất 3MF lỗi: ", "3MF export error: ") + (err && err.message ? err.message : err));
    return false;
  } finally { state.busy = false; updateExportBtn(); }
}
async function exportAll(){
  if (!licenceGate()) return false;
  if (!state.model || state.busy || !state.splits.length) return false;
  var bad = state.splits.filter(flatBadSplit)[0];
  if (bad){
    setStatus("Plate " + plateNumberOf(bad) + L(" đáy lệch phẳng ", " off-flat base ") +
      fmtVi(bad.flatness, 2) + L(" mm — chặn xuất.", " mm — export blocked."));
    return false;
  }
  state.busy = true; updateExportBtn();
  setStatus(L("Đang đóng gói ZIP…", "Packing ZIP…"), true);
  await nextFrame();
  try {
    var files = [], readme = [baseName() + " — " + (state.splits.length + 1) + " plate"];
    var plates = [null].concat(state.splits);
    for (var i = 0; i < plates.length; i++){
      var split = plates[i];
      var label = split ? "Plate " + plateNumberOf(split) + " · " + split.name : "Plate 1 · " + L("Thân chính", "Main body");
      setStatus(L("Đang tạo ", "Creating ") + label + " (" + (i + 1) + "/" + plates.length + ")…", true);
      await nextFrame();
      var fname = plateFileName(split, state.exportFormat);
      files.push({ name: fname, data: await plateFileData(split) });
      readme.push(label + (split ? " " + split.hex : "") + " -> " + fname);
      if (split){
        var p = split.params;
        readme.push("  " + (p.cutStyle === "patch" ? "vá mặt"
          : fmtVi(split.planSummary.actualPct, 0) + "% · sâu " +
            fmtVi(split.planSummary.effectiveDepth != null
              ? split.planSummary.effectiveDepth : p.depth, 1) +
            " mm · khe " + (p.clearanceOn ? fmtVi(p.clearance, 2) + " mm" : "tắt") +
            " · trụ " + (split.planSummary.pinCount || 0)) +
          (split.flatness != null ? L(" · phẳng ", " · flat ") + fmtVi(split.flatness, 2) + " mm" : "") +
          (split.ops && split.ops.length
            ? L(" · hốc bù ", " · fill pocket ") + split.ops.map(function(o){ return o.pocketHex; })
                .filter(function(h, i, a){ return h && a.indexOf(h) === i; }).join(", ")
            : ""));
      }
    }
    readme.push("", "Xuất từ Tách 3D theo màu.");
    files.push({ name: "README.txt", data: readme.join("\r\n") });
    downloadBlob(await zipWriteAsync(files), baseName() + "_tach-plate.zip");
    markWorkSaved();
    setStatus(L("Đã tải ZIP ", "Downloaded ZIP ") + plates.length + L(" plate.", " plates."));
    return true;
  } catch (err){
    console.error(err);
    setStatus(L("Xuất lỗi: ", "Export error: ") + (err && err.message ? err.message : err));
    return false;
  } finally { state.busy = false; updateExportBtn(); }
}


/* ============================================================
   Sự kiện
   ============================================================ */
function parseViNumber(str){
  if (str == null) return NaN;
  return parseFloat(String(str).trim().replace(/\s/g, "").replace(",", "."));
}
function syncSplitParamInputs(){
  var p = state.splitParams;
  $("areaRange").value = p.areaPct;
  $("areaVal").textContent = fmtVi(p.areaPct, 0) + "%";
  $("depthRange").value = p.depth;
  if (document.activeElement !== $("depthNum"))
    $("depthNum").value = fmtVi(p.depth, 1);
  $("clearanceToggle").setAttribute("aria-pressed", p.clearanceOn);
  $("clearanceState").textContent = p.clearanceOn ? L("Bật","On") : L("Tắt","Off");
  $("jointState").textContent = p.jointOn ? L("Bật","On") : L("Tắt","Off");
  $("clearanceRange").value = p.clearance;
  $("clearanceRange").disabled = !p.clearanceOn;
  $("clearanceVal").textContent = fmtVi(p.clearance, 2) + " mm";
  $("jointToggle").setAttribute("aria-pressed", p.jointOn);
  $("jointControls").style.display = p.jointOn ? "" : "none";
  $("jointDiaRange").value = p.jointDiameter;
  if (document.activeElement !== $("jointDiaNum"))
    $("jointDiaNum").value = fmtVi(p.jointDiameter, 1);
  $("jointCountAuto").setAttribute("aria-pressed", p.jointCount === "auto");
  $("jointCount1").setAttribute("aria-pressed", p.jointCount === 1);
  $("jointCount2").setAttribute("aria-pressed", p.jointCount === 2);
  $("cutInlay").setAttribute("aria-pressed", p.cutMode === "inlay");
  $("cutFlat").setAttribute("aria-pressed", p.cutMode === "flat");
  /* Cách cắt: Vá mặt ẩn hết thông số mặt chiếu plug. */
  var patch = p.cutStyle === "patch";
  $("cutPatch").setAttribute("aria-pressed", patch);
  $("cutPlug").setAttribute("aria-pressed", !patch);
  $("plugControls").style.display = patch ? "none" : "";
  var jh = $("jointHeightRange");
  if (jh){
    jh.max = Math.max(30, Math.ceil(p.depth));
    jh.value = p.jointHeight;
    if (document.activeElement !== $("jointHeightNum"))
      $("jointHeightNum").value = fmtVi(p.jointHeight, 1);
  }
  updateDepthLimitUI();
}
/* Chỉ 3 mục: Tách màu / Tô màu / Xuất file. Đổi mục không đổi plate view
   (trừ Tô màu cần view lắp ráp để tô). Lắp ráp nằm ở tab Plate dưới khung 3D. */
function setTool(name, silent){
  if (["split", "paint", "export"].indexOf(name) < 0) name = "split";
  state.activeTool = name;
  document.querySelectorAll(".fn-tile[data-fn]").forEach(function(tile){
    tile.setAttribute("aria-pressed", tile.getAttribute("data-fn") === name);
  });
  document.querySelectorAll(".tool-panel[data-panel]").forEach(function(panel){
    panel.classList.toggle("show", panel.getAttribute("data-panel") === name);
  });
  if (silent) return;
  if (name === "paint"){
    if (!state.paint.active) setPaintActive(true);
  } else if (state.paint.active){
    setPaintActive(false);
  }
  if (name === "export"){ renderPlateList(); updateExportBtn(); }
}


/* licence đã gỡ: các hàm này thành stub rỗng, không còn giao diện licence */
function renderLicence(){}
function openLicence(){}
function closeLicence(){}
function licenceGate(){ return true; }
function bindLicenceUI(){ /* licence đã gỡ: không gắn gì */ }

function bindUI(){
  bindLicenceUI();
  bindUnsavedUI();
  var input = $("fileInput");
  function pick(){ input.click(); }
  $("btnPick").addEventListener("click", pick);
  $("btnPick2").addEventListener("click", pick);
  $("dropzone").addEventListener("click", pick);
  $("dropzone").addEventListener("keydown", function(e){ if (e.key === "Enter" || e.key === " "){ e.preventDefault(); pick(); } });
  input.addEventListener("change", function(){ loadFiles(input.files); input.value = ""; });
  ["dragenter","dragover"].forEach(function(ev){
    document.addEventListener(ev, function(e){ e.preventDefault(); document.body.classList.add("dragging"); });
  });
  ["dragleave","drop"].forEach(function(ev){
    document.addEventListener(ev, function(e){ e.preventDefault(); if (ev === "dragleave" && e.relatedTarget) return; document.body.classList.remove("dragging"); });
  });
  document.addEventListener("drop", function(e){ loadFiles(e.dataTransfer.files); });
  function sample(){
    if (!licenceGate()) return;
    if (state.busy) return;
    if (!guardUnsavedWork({ type: "sample", run: runSample })) return;
    runSample();
  }
  function runSample(){
    setStatus(L("Đang dựng mô hình mẫu …", "Building sample model …"), true);
    setTimeout(async function(){
      await setModel(buildSampleModel(), null);
      setTool("split", true);
      setStatus(L("Mô hình mẫu — bấm một vùng màu để tách.", "Sample model — click a color region to split."));
    }, 30);
  }
  $("btnSample").addEventListener("click", sample);
  $("btnSample2").addEventListener("click", sample);

  function setMode(mode){
    state.viewMode = mode;
    $("modeColor").setAttribute("aria-pressed", mode === "color");
    $("modeParts").setAttribute("aria-pressed", mode === "parts");
    applyViewMode();
  }
  $("modeColor").addEventListener("click", function(){ setMode("color"); });
  $("modeParts").addEventListener("click", function(){ setMode("parts"); });
  $("btnWire").addEventListener("click", function(){
    state.wireframe = !state.wireframe;
    $("btnWire").setAttribute("aria-pressed", state.wireframe);
    applyViewMode();
  });
  $("btnResetView").addEventListener("click", function(){ fitView(); });
  $("explodeRange").addEventListener("input", function(){
    state.explode = (parseInt(this.value, 10) || 0) / 100;
    if (state.plateView !== "assembled" && state.explode > 0) setPlateView("assembled", true);
    applyExplode();
  });

  /* Thông số mặt chiếu  /* Thông số mặt chiếu: kéo tới đâu, hình chiếu trên mẫu đổi tới đó. */
  $("areaRange").addEventListener("input", function(){
    state.splitParams.areaPct = parseInt(this.value, 10) || 67;
    $("areaVal").textContent = fmtVi(state.splitParams.areaPct, 0) + "%";
    schedulePreview();
  });
  $("depthRange").addEventListener("input", function(){
    state.splitParams.depth = clamp(parseFloat(this.value) || 2.1, 0.5, depthHardMax());
    $("depthNum").value = fmtVi(state.splitParams.depth, 1);
    schedulePreview();
  });
  /* Nhập độ sâu bằng số: gõ 2,1 hoặc 8.0 rồi Enter (hoặc rời ô) là áp
     dụng ngay, thanh trượt và hình chiếu trên mẫu đổi theo. */
  function applyDepthNumber(){
    var v = parseViNumber($("depthNum").value);
    if (isNaN(v)){
      $("depthNum").value = fmtVi(state.splitParams.depth, 1);
      setStatus(L("Độ sâu: nhập số ≥ 0,5 mm.", "Depth: enter a number ≥ 0.5 mm."));
      return;
    }
    state.splitParams.depth = clamp(Math.round(v * 10) / 10, 0.5, depthHardMax());
    syncSplitParamInputs();
    schedulePreview();
    if (state.prepared && state.prepared.thickness != null &&
        state.splitParams.depth > state.prepared.thickness)
      setStatus(L("Sâu hơn dày mẫu ", "Deeper than model thickness ") + fmtVi(state.prepared.thickness, 1) + " mm.");
  }
  $("depthNum").addEventListener("keydown", function(e){
    if (e.key === "Enter"){ e.preventDefault(); applyDepthNumber(); this.blur(); }
  });
  $("depthNum").addEventListener("change", applyDepthNumber);
  $("clearanceRange").addEventListener("input", function(){
    state.splitParams.clearance = parseFloat(this.value) || 0;
    $("clearanceVal").textContent = fmtVi(state.splitParams.clearance, 2) + " mm";
    schedulePreview();
  });
  $("clearanceToggle").addEventListener("click", function(){
    state.splitParams.clearanceOn = !state.splitParams.clearanceOn;
    syncSplitParamInputs();
    schedulePreview();
  });
  $("jointToggle").addEventListener("click", function(){
    state.splitParams.jointOn = !state.splitParams.jointOn;
    syncSplitParamInputs();
    schedulePreview();
  });
  $("jointDiaRange").addEventListener("input", function(){
    state.splitParams.jointDiameter = clamp(parseFloat(this.value) || 2, 1, 6);
    $("jointDiaNum").value = fmtVi(state.splitParams.jointDiameter, 1);
    schedulePreview();
  });
  function applyJointDiaNumber(){
    var v = parseViNumber($("jointDiaNum").value);
    if (isNaN(v)){
      $("jointDiaNum").value = fmtVi(state.splitParams.jointDiameter, 1);
      return;
    }
    state.splitParams.jointDiameter = clamp(Math.round(v * 10) / 10, 1, 6);
    syncSplitParamInputs();
    schedulePreview();
  }
  $("jointDiaNum").addEventListener("keydown", function(e){
    if (e.key === "Enter"){ e.preventDefault(); applyJointDiaNumber(); this.blur(); }
  });
  $("jointDiaNum").addEventListener("change", applyJointDiaNumber);
  function setJointCount(mode){
    state.splitParams.jointCount = mode;
    syncSplitParamInputs();
    schedulePreview();
  }
  $("jointCountAuto").addEventListener("click", function(){ setJointCount("auto"); });
  $("jointCount1").addEventListener("click", function(){ setJointCount(1); });
  $("jointCount2").addEventListener("click", function(){ setJointCount(2); });
  $("selectAllToggle").addEventListener("click", function(){
    state.selectAllColor = !state.selectAllColor;
    this.setAttribute("aria-pressed", state.selectAllColor);
    $("selectAllState").textContent = state.selectAllColor ? L("Bật","On") : L("Tắt","Off");
    if (state.selectedKey){
      state.selectToken++;
      renderColorList(); refreshScene(); renderChip(); renderSplitPanel();
      if (selectedRegions().some(function(g){ return !splitForRegion(g.key); }))
        prepareSelection(state.selectedKey, state.selectToken);
    }
    setStatus("");
  });
  function setCutMode(mode){
    state.splitParams.cutMode = mode;
    syncSplitParamInputs();
    schedulePreview();
  }
  $("cutInlay").addEventListener("click", function(){ setCutMode("inlay"); });
  $("cutFlat").addEventListener("click", function(){ setCutMode("flat"); });
  function setCutStyle(style){
    state.splitParams.cutStyle = style;
    syncSplitParamInputs();
    schedulePreview();
  }
  $("cutPatch").addEventListener("click", function(){ setCutStyle("patch"); });
  $("cutPlug").addEventListener("click", function(){ setCutStyle("plug"); });
  $("btnSplit").addEventListener("click", splitSelected);
  $("btnUndoSplit").addEventListener("click", undoLastSplit);
  $("btnResetSplits").addEventListener("click", resetSplits);

  function setLayout(layout){
    state.exportLayout = layout;
    $("layoutPlate").setAttribute("aria-pressed", layout === "plate");
    $("layoutOriginal").setAttribute("aria-pressed", layout === "original");
  }
  $("layoutPlate").addEventListener("click", function(){ setLayout("plate"); });
  $("layoutOriginal").addEventListener("click", function(){ setLayout("original"); });
  function setFormat(f){
    state.exportFormat = f;
    $("fmtStl").setAttribute("aria-pressed", f === "stl");
    $("fmt3mf").setAttribute("aria-pressed", f === "3mf");
  }
  $("fmtStl").addEventListener("click", function(){ setFormat("stl"); });
  $("fmt3mf").addEventListener("click", function(){ setFormat("3mf"); });

  /* Lưới icon chức năng */
  document.querySelectorAll(".fn-tile[data-fn]").forEach(function(tile){
    tile.addEventListener("click", function(){ setTool(tile.getAttribute("data-fn")); });
  });
  setTool("split", true);
  $("jointHeightRange").addEventListener("input", function(){
    state.splitParams.jointHeight = clamp(parseFloat(this.value) || 0, 0, depthHardMax());
    $("jointHeightNum").value = fmtVi(state.splitParams.jointHeight, 1);
      schedulePreview();
  });
  function applyJointHeightNumber(){
    var v = parseViNumber($("jointHeightNum").value);
    if (isNaN(v)){ $("jointHeightNum").value = fmtVi(state.splitParams.jointHeight, 1); return; }
    state.splitParams.jointHeight = clamp(Math.round(v * 10) / 10, 0, depthHardMax());
    syncSplitParamInputs();
    schedulePreview();
  }
  $("jointHeightNum").addEventListener("keydown", function(e){
    if (e.key === "Enter"){ e.preventDefault(); applyJointHeightNumber(); this.blur(); }
  });
  $("jointHeightNum").addEventListener("change", applyJointHeightNumber);

  function toggleAllPlates(){
    if (!state.model){ setStatus(L("Chưa có mô hình.", "No model loaded.")); return; }
    setPlateView(state.plateView === "plates" ? "assembled" : "plates");
  }
  $("btnViewAllPlatesTop").addEventListener("click", toggleAllPlates);
  $("btnExport3MFAll").addEventListener("click", exportMultiPlate3MF);
  document.querySelectorAll("[data-bed]").forEach(function(btn){
    btn.addEventListener("click", function(){
      var v = parseInt(btn.getAttribute("data-bed"), 10);
      state.bed = { x: v, y: v };
      document.querySelectorAll("[data-bed]").forEach(function(b2){
        b2.setAttribute("aria-pressed", parseInt(b2.getAttribute("data-bed"), 10) === v);
      });
    });
  });

  $("btnExport").addEventListener("click", exportAll);
  bindPaintUI();
  syncSplitParamInputs();
  renderSplitPanel();
}
document.addEventListener("DOMContentLoaded", function(){
  bindUI();
  if (typeof THREE === "undefined"){
    var box = $("alerts");
    var d = document.createElement("div"); d.className = "alert err";
    d.textContent = "Không tải được Three.js.";
    box.appendChild(d);
    return;
  }
  initViewer();
});
