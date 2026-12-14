"use strict";
/* ============================================================
   Engine tách một vùng màu thành 2 khối kín (plug khảm + thân có hốc).

   Ý tưởng hình học:
   - Vùng chọn là một mảng bề mặt (patch) có biên. Plug gồm: mặt trên là
     chính mảng đó, thành bên đi từ biên thu vào trong, và đáy là mặt chiếu
     nằm sâu `depth` mm dưới vùng chọn, thu nhỏ sao cho diện tích mặt chiếu
     bằng `areaPct`% diện tích vùng chọn. Đáy có hai kiểu: "inlay" đi theo
     độ cong bề mặt (sâu đều khắp vùng, hợp vùng cong/ôm vòng) và "flat"
     là mặt phẳng chiếu (đáy phẳng để đặt lên bàn in, hợp vùng gần phẳng).
   - Thân chính giữ phần bề mặt còn lại và được lấp bằng đúng bề mặt giao
     diện đó (thành hốc + đáy hốc) theo chiều ngược lại, nên plug + thân
     cộng lại đúng bằng mẫu gốc và cả hai đều là khối kín.
   - Khe hở: plug thu thêm vào trong và đáy hốc sâu thêm đúng độ hở.
     Thành hốc đi theo đúng thành plug đã thu, nên phần khe ở thành
     bên thuộc về khối bao quanh (màu bao quanh, nhập chung thành
     một khối với vùng bao quanh) — không còn viền khe hở xám / lệch
     màu quanh vùng tách, tách tiếp khối bao quanh thì phần đó đi
     cùng. Độ hở còn lại ở đáy hốc (và lỗ trụ) để plug ngồi xuống
     không đội đáy.
   - Đáy mặt chiếu chỉ dựng từ vòng biên của vùng chọn (earcut trên mặt
     phẳng chiếu, có lỗ cho khớp nối), không lấy đỉnh ở giữa của bề mặt
     gốc và không quạt từ tâm — nên đáy phẳng là một mặt phẳng toán học
     duy nhất, không còn vùng chính giữa lồi/lõm. Kiểu khảm nội suy mịn
     chiều cao đáy từ vòng biên vào trong.
   - Khớp nối là trụ tròn thẳng, đầu phẳng, trục vuông góc mặt chiếu:
     trụ lồi nằm ở thân chính (đáy hốc), plug chỉ có lỗ lõm hình trụ
     tương ứng nên mặt phẳng đáy plug vẫn phẳng hoàn toàn để đặt lên
     bàn in, không bị chốt đội lên.
   - Cách cắt "patch" (Vá mặt): không chiếu plug vào trong. Mặt cắt
     được vá thẳng ngay tại vòng biên của vùng chọn — plug gồm mảng
     bề mặt vùng chọn + mặt vá căng đúng vòng biên đó, thân chính
     được vá bằng chính mặt vá ấy theo chiều ngược lại (màu bao
     quanh, nhập chung thành một khối với vùng bao quanh như phần
     bù thường). Không diện tích / độ sâu mặt chiếu, không khe hở,
     không khớp nối. Cả hai khối vẫn kín và cộng lại đúng mẫu gốc.
   - Vùng gồm nhiều mảnh rời nhau: mỗi mảnh tính mặt chiếu theo tâm và
     hướng riêng của nó, nhưng cùng thuộc một plate theo màu.
   - Mảnh vốn đã là khối kín riêng (không có biên): chuyển nguyên khối
     sang plate, không tạo hốc.
   - Vùng vành khuyên kiểu bánh torus (có vòng biên trong / lỗ giữa):
     giữ nguyên vành khuyên, đĩa giữa ở lại thân chính. Không cắt cả
     mặt phẳng đế nữa — mặt hốc trên thân được app bù màu của vùng bao
     quanh (ví dụ hốc mắt thành màu skin) nên bài toán torus tự chuẩn.
   - Phần bù nhập chung thành một khối với vùng bao quanh: khi tách
     tiếp vùng bao quanh, app truyền mặt hốc bù (extraSoup) vào
     prepare() cùng các tam giác gốc của vùng. Vành khuyên + hốc bù
     hàn thành một mảng bề mặt duy nhất (vòng biên trong biến mất),
     plug sinh ra chứa cả hốc lõm bên trong — ví dụ tách con ngươi
     trước, tách mắt trắng sau thì mắt + phần bù trắng đi cùng nhau
     thành một plug, con ngươi vẫn cắm vừa vào hốc trên plug mắt.
     Độ sâu / diện tích mặt chiếu tự tăng khi cần để đáy plug ôm hết
     phần bù (đáy không cắt xuyên hốc lõm).

   File này thuần hình học, không phụ thuộc DOM / Three.js, để kiểm chứng
   độc lập bằng Node. Ma trận dùng định dạng cột (column-major) 16 phần tử
   giống THREE.Matrix4.elements.
   ============================================================ */
var SplitEngine = (function () {

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }
  function norm(a) {
    var l = Math.sqrt(dot(a, a));
    return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 1];
  }

  /* ---------- Chuẩn bị vùng chọn: hàn đỉnh, cạnh biên, mảnh rời ----------
     extraSoup (tuỳ chọn): mặt hốc bù đã nhập vào vùng bao quanh, dạng
     soup tam giác với pháp tuyến hướng ra ngoài thân chính (đúng chiều
     bề mặt gốc). Các tam giác này được nối vào cuối mảng vị trí; nếu
     mẫu gốc ngược chiều (sign < 0) thì đảo chiều extraSoup trước để
     mọi logic đảo chiều theo sign áp dụng thống nhất. */
  function prepare(positions, triIndices, orientationSign, extraSoup) {
    var sign = orientationSign < 0 ? -1 : 1;
    var baseTriCount = positions.length / 9;
    var extraTriCount = extraSoup ? Math.floor(extraSoup.length / 9) : 0;
    if (extraTriCount > 0) {
      var combined = new Float32Array(positions.length + extraTriCount * 9);
      combined.set(positions);
      for (var et = 0; et < extraTriCount; et++) {
        var eo = et * 9, co = positions.length + eo;
        combined[co] = extraSoup[eo]; combined[co + 1] = extraSoup[eo + 1]; combined[co + 2] = extraSoup[eo + 2];
        if (sign > 0) {
          combined[co + 3] = extraSoup[eo + 3]; combined[co + 4] = extraSoup[eo + 4]; combined[co + 5] = extraSoup[eo + 5];
          combined[co + 6] = extraSoup[eo + 6]; combined[co + 7] = extraSoup[eo + 7]; combined[co + 8] = extraSoup[eo + 8];
        } else {
          combined[co + 3] = extraSoup[eo + 6]; combined[co + 4] = extraSoup[eo + 7]; combined[co + 5] = extraSoup[eo + 8];
          combined[co + 6] = extraSoup[eo + 3]; combined[co + 7] = extraSoup[eo + 4]; combined[co + 8] = extraSoup[eo + 5];
        }
      }
      positions = combined;
      triIndices = triIndices.slice();
      for (var ei0 = 0; ei0 < extraTriCount; ei0++) triIndices.push(baseTriCount + ei0);
    }
    /* Bỏ tam giác suy biến (diện tích ~0): chúng không đóng góp bề mặt. */
    var tris = [];
    var degenerate = 0;
    for (var i = 0; i < triIndices.length; i++) {
      var ti = triIndices[i], o = ti * 9;
      var ax = positions[o], ay = positions[o + 1], az = positions[o + 2];
      var ux = positions[o + 3] - ax, uy = positions[o + 4] - ay, uz = positions[o + 5] - az;
      var vx = positions[o + 6] - ax, vy = positions[o + 7] - ay, vz = positions[o + 8] - az;
      var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      if (nx * nx + ny * ny + nz * nz < 1e-14) { degenerate++; continue; }
      tris.push(ti);
    }
    var n = tris.length;
    if (!n) throw new Error("Vùng chọn không có tam giác bề mặt nào dùng được.");

    /* Hàn đỉnh theo toạ độ làm tròn 1 µm, băm số nguyên cho nhanh. */
    var vertPos = [];                 /* x,y,z,... */
    var vertQ = new Int32Array(1 << 15);
    var vertQLen = 0;
    var buckets = new Map();
    var cornerVert = new Int32Array(n * 3);
    function vid(x, y, z) {
      var ix = Math.round(x * 1000), iy = Math.round(y * 1000), iz = Math.round(z * 1000);
      var h = (Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791)) >>> 0;
      var bucket = buckets.get(h);
      if (bucket) {
        for (var k = 0; k < bucket.length; k++) {
          var id = bucket[k];
          if (vertQ[id * 3] === ix && vertQ[id * 3 + 1] === iy && vertQ[id * 3 + 2] === iz) return id;
        }
      } else { bucket = []; buckets.set(h, bucket); }
      var nid = vertPos.length / 3;
      if (vertQLen + 3 > vertQ.length) {
        var nq = new Int32Array(vertQ.length * 2); nq.set(vertQ); vertQ = nq;
      }
      vertQ[vertQLen++] = ix; vertQ[vertQLen++] = iy; vertQ[vertQLen++] = iz;
      vertPos.push(x, y, z);
      bucket.push(nid);
      return nid;
    }
    for (var t = 0; t < n; t++) {
      var oo = tris[t] * 9;
      for (var c = 0; c < 3; c++)
        cornerVert[t * 3 + c] = vid(positions[oo + c * 3], positions[oo + c * 3 + 1], positions[oo + c * 3 + 2]);
    }
    var V = vertPos.length / 3;

    /* Cạnh: đếm số tam giác dùng cạnh, ghi tam giác đầu tiên + chiều gốc.
       Đồng thời union-find để tách mảnh rời (kề nhau qua cạnh). */
    var parent = new Int32Array(n);
    for (var p = 0; p < n; p++) parent[p] = p;
    function find(x) { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; }
    function union(a, b) { a = find(a); b = find(b); if (a !== b) parent[b] = a; }

    var edgeMap = new Map();          /* khoá số -> chỉ số cạnh */
    var eA = [], eB = [], eCount = [], eTri = [], eCornerA = [], eCornerB = [];
    var nonManifoldEdges = 0;
    for (var t2 = 0; t2 < n; t2++) {
      for (var e = 0; e < 3; e++) {
        var ca = e, cb = (e + 1) % 3;
        var va = cornerVert[t2 * 3 + ca], vb = cornerVert[t2 * 3 + cb];
        if (va === vb) continue;
        var key = va < vb ? va * V + vb : vb * V + va;
        var ei = edgeMap.get(key);
        if (ei === undefined) {
          ei = eA.length;
          edgeMap.set(key, ei);
          eA.push(va); eB.push(vb); eCount.push(1);
          eTri.push(t2); eCornerA.push(ca); eCornerB.push(cb);
        } else {
          eCount[ei]++;
          if (eCount[ei] === 3) nonManifoldEdges++;
          union(eTri[ei], t2);
        }
      }
    }

    /* Gom tam giác theo mảnh. */
    var compIndexByRoot = new Map();
    var triComp = new Uint32Array(n);
    var comps = [];
    for (var t3 = 0; t3 < n; t3++) {
      var root = find(t3);
      var ci = compIndexByRoot.get(root);
      if (ci === undefined) {
        ci = comps.length;
        compIndexByRoot.set(root, ci);
        comps.push({
          index: ci, tris: [], area: 0, centroid: [0, 0, 0], normalSum: [0, 0, 0],
          boundaryEdges: [], closed: false, bboxMin: [Infinity, Infinity, Infinity],
          bboxMax: [-Infinity, -Infinity, -Infinity]
        });
      }
      triComp[t3] = ci;
      comps[ci].tris.push(t3);
    }

    /* Thống kê từng mảnh. */
    for (var t4 = 0; t4 < n; t4++) {
      var comp = comps[triComp[t4]];
      var o4 = tris[t4] * 9;
      var Ax = positions[o4], Ay = positions[o4 + 1], Az = positions[o4 + 2];
      var Bx = positions[o4 + 3], By = positions[o4 + 4], Bz = positions[o4 + 5];
      var Cx = positions[o4 + 6], Cy = positions[o4 + 7], Cz = positions[o4 + 8];
      var ux2 = Bx - Ax, uy2 = By - Ay, uz2 = Bz - Az;
      var vx2 = Cx - Ax, vy2 = Cy - Ay, vz2 = Cz - Az;
      var nx2 = (uy2 * vz2 - uz2 * vy2) * sign;
      var ny2 = (uz2 * vx2 - ux2 * vz2) * sign;
      var nz2 = (ux2 * vy2 - uy2 * vx2) * sign;
      var area2 = Math.sqrt(nx2 * nx2 + ny2 * ny2 + nz2 * nz2);   /* = 2 * diện tích */
      comp.area += area2 / 2;
      comp.normalSum[0] += nx2 / 2; comp.normalSum[1] += ny2 / 2; comp.normalSum[2] += nz2 / 2;
      var w = area2 / 2;
      comp.centroid[0] += (Ax + Bx + Cx) / 3 * w;
      comp.centroid[1] += (Ay + By + Cy) / 3 * w;
      comp.centroid[2] += (Az + Bz + Cz) / 3 * w;
      if (Ax < comp.bboxMin[0]) comp.bboxMin[0] = Ax;
      if (Ay < comp.bboxMin[1]) comp.bboxMin[1] = Ay;
      if (Az < comp.bboxMin[2]) comp.bboxMin[2] = Az;
      if (Bx < comp.bboxMin[0]) comp.bboxMin[0] = Bx;
      if (By < comp.bboxMin[1]) comp.bboxMin[1] = By;
      if (Bz < comp.bboxMin[2]) comp.bboxMin[2] = Bz;
      if (Cx < comp.bboxMin[0]) comp.bboxMin[0] = Cx;
      if (Cy < comp.bboxMin[1]) comp.bboxMin[1] = Cy;
      if (Cz < comp.bboxMin[2]) comp.bboxMin[2] = Cz;
      if (Ax > comp.bboxMax[0]) comp.bboxMax[0] = Ax;
      if (Ay > comp.bboxMax[1]) comp.bboxMax[1] = Ay;
      if (Az > comp.bboxMax[2]) comp.bboxMax[2] = Az;
      if (Bx > comp.bboxMax[0]) comp.bboxMax[0] = Bx;
      if (By > comp.bboxMax[1]) comp.bboxMax[1] = By;
      if (Bz > comp.bboxMax[2]) comp.bboxMax[2] = Bz;
      if (Cx > comp.bboxMax[0]) comp.bboxMax[0] = Cx;
      if (Cy > comp.bboxMax[1]) comp.bboxMax[1] = Cy;
      if (Cz > comp.bboxMax[2]) comp.bboxMax[2] = Cz;
    }

    var totalArea = 0, totalBoundary = 0;
    comps.forEach(function (comp) {
      totalArea += comp.area;
      if (comp.area > 0) {
        comp.centroid[0] /= comp.area;
        comp.centroid[1] /= comp.area;
        comp.centroid[2] /= comp.area;
      }
      var nlen = Math.sqrt(dot(comp.normalSum, comp.normalSum));
      comp.alignment = comp.area > 0 ? nlen / comp.area : 0;   /* 1 = phẳng một hướng, gần 0 = ôm vòng quanh */
      if (nlen > 1e-9) comp.normal = [comp.normalSum[0] / nlen, comp.normalSum[1] / nlen, comp.normalSum[2] / nlen];
      else {
        /* Pháp tuyến trung bình triệt tiêu (mảnh ôm kín): lấy pháp tuyến của tam giác lớn nhất. */
        var bestT = comp.tris[0], bestA = -1;
        comp.tris.forEach(function (lt) {
          var oo2 = tris[lt] * 9;
          var ux3 = positions[oo2 + 3] - positions[oo2], uy3 = positions[oo2 + 4] - positions[oo2 + 1], uz3 = positions[oo2 + 5] - positions[oo2 + 2];
          var vx3 = positions[oo2 + 6] - positions[oo2], vy3 = positions[oo2 + 7] - positions[oo2 + 1], vz3 = positions[oo2 + 8] - positions[oo2 + 2];
          var a3 = (uy3 * vz3 - uz3 * vy3) * sign, b3 = (uz3 * vx3 - ux3 * vz3) * sign, c3 = (ux3 * vy3 - uy3 * vx3) * sign;
          var m3 = a3 * a3 + b3 * b3 + c3 * c3;
          if (m3 > bestA) { bestA = m3; comp.normal = norm([a3, b3, c3]); bestT = lt; }
        });
        void bestT;
      }
      /* Hệ trục tiếp tuyến (T, B) vuông góc với pháp tuyến N. */
      var helper = Math.abs(comp.normal[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
      comp.tangent = norm(cross(helper, comp.normal));
      comp.bitangent = cross(comp.normal, comp.tangent);
      comp.avgEdge = Math.sqrt(4 * comp.area / (Math.sqrt(3) * Math.max(1, comp.tris.length)));
    });

    /* Cạnh biên của từng mảnh (cạnh chỉ thuộc 1 tam giác trong vùng chọn). */
    for (var ei2 = 0; ei2 < eA.length; ei2++) {
      if (eCount[ei2] === 1) {
        comps[triComp[eTri[ei2]]].boundaryEdges.push(ei2);
        totalBoundary++;
      }
    }
    comps.forEach(function (comp) { comp.closed = comp.boundaryEdges.length === 0; });

    /* Diện tích chiếu lên mặt phẳng pháp tuyến + ứng viên tâm chốt. */
    comps.forEach(function (comp) {
      var signed = 0, absSum = 0;
      var tMin = Infinity, tMax = -Infinity;
      var Cx0 = comp.centroid[0], Cy0 = comp.centroid[1], Cz0 = comp.centroid[2];
      var Tx = comp.tangent[0], Ty = comp.tangent[1], Tz = comp.tangent[2];
      var Bx2 = comp.bitangent[0], By2 = comp.bitangent[1], Bz2 = comp.bitangent[2];
      var Nx = comp.normal[0], Ny = comp.normal[1], Nz = comp.normal[2];
      for (var pti = 0; pti < comp.tris.length; pti++) {
        var lt = comp.tris[pti];
        var u0=0,w0=0,u1=0,w1=0,u2=0,w2=0;
        for (var c2 = 0; c2 < 3; c2++) {
          var vId = cornerVert[lt * 3 + c2];
          var rx = vertPos[vId * 3] - Cx0, ry = vertPos[vId * 3 + 1] - Cy0, rz = vertPos[vId * 3 + 2] - Cz0;
          var uu = rx * Tx + ry * Ty + rz * Tz;
          var ww = rx * Bx2 + ry * By2 + rz * Bz2;
          var tv = rx * Nx + ry * Ny + rz * Nz;
          if (tv < tMin) tMin = tv;
          if (tv > tMax) tMax = tv;
          if (c2 === 0) { u0 = uu; w0 = ww; }
          else if (c2 === 1) { u1 = uu; w1 = ww; }
          else { u2 = uu; w2 = ww; }
        }
        var a = 0.5 * ((u1 - u0) * (w2 - w0) - (w1 - w0) * (u2 - u0)) * sign;
        signed += a; absSum += Math.abs(a);
      }
      comp.projAreaSigned = signed;
      comp.projAreaAbs = absSum;
      comp.normalRange = tMax - tMin;
      comp.flipRatio = absSum > 1e-9 ? clamp((absSum - signed) / (2 * absSum), 0, 1) : 0;

      comp.pinCandidates = [];
      if (!comp.closed && comp.boundaryEdges.length) {
        /* Đoạn biên trong mặt phẳng tiếp tuyến (lấy mẫu tối đa ~2000 đoạn). */
        var segs = [];
        var strideB = Math.max(1, Math.floor(comp.boundaryEdges.length / 2000));
        for (var bi = 0; bi < comp.boundaryEdges.length; bi += strideB) {
          var be = comp.boundaryEdges[bi];
          var pa = [vertPos[eA[be] * 3], vertPos[eA[be] * 3 + 1], vertPos[eA[be] * 3 + 2]];
          var pb = [vertPos[eB[be] * 3], vertPos[eB[be] * 3 + 1], vertPos[eB[be] * 3 + 2]];
          var ra = [pa[0] - comp.centroid[0], pa[1] - comp.centroid[1], pa[2] - comp.centroid[2]];
          var rb = [pb[0] - comp.centroid[0], pb[1] - comp.centroid[1], pb[2] - comp.centroid[2]];
          segs.push([dot(ra, comp.tangent), dot(ra, comp.bitangent), dot(rb, comp.tangent), dot(rb, comp.bitangent)]);
        }
        function distToBoundary(u, w) {
          var best = Infinity;
          for (var si = 0; si < segs.length; si++) {
            var s = segs[si];
            var dx = s[2] - s[0], dy = s[3] - s[1];
            var len2 = dx * dx + dy * dy;
            var tt = len2 > 0 ? clamp(((u - s[0]) * dx + (w - s[1]) * dy) / len2, 0, 1) : 0;
            var px = s[0] + dx * tt - u, py = s[1] + dy * tt - w;
            var d = px * px + py * py;
            if (d < best) best = d;
          }
          return Math.sqrt(best);
        }
        /* Ứng viên tâm chốt: các đỉnh trong của mảnh (lấy mẫu tối đa ~700).
           Tâm chốt đặt đúng tại một đỉnh đáy để chốt đạt đủ chiều cao,
           không bị hụt vì lưới thô không có đỉnh ở giữa. */
        var compVerts = new Set();
        var strideSample = Math.max(1, Math.floor(comp.tris.length / 700));
        for (var sti = 0; sti < comp.tris.length; sti += strideSample) {
          var slt = comp.tris[sti];
          /* Không đặt tâm chốt trên phần bù (đáy hốc lõm): lỗ chốt ở
             đáy plug sẽ đội xuyên lên hốc của plug trong. */
          if (tris[slt] >= baseTriCount) continue;
          compVerts.add(cornerVert[slt * 3]);
          compVerts.add(cornerVert[slt * 3 + 1]);
          compVerts.add(cornerVert[slt * 3 + 2]);
        }
        var vertList = Array.from(compVerts);
        var cands = [];
        var strideT = Math.max(1, Math.floor(vertList.length / 700));
        for (var ti2 = 0; ti2 < vertList.length; ti2 += strideT) {
          var vId2 = vertList[ti2];
          var cxp = vertPos[vId2 * 3] - comp.centroid[0];
          var cyp = vertPos[vId2 * 3 + 1] - comp.centroid[1];
          var czp = vertPos[vId2 * 3 + 2] - comp.centroid[2];
          var u = cxp * comp.tangent[0] + cyp * comp.tangent[1] + czp * comp.tangent[2];
          var w2 = cxp * comp.bitangent[0] + cyp * comp.bitangent[1] + czp * comp.bitangent[2];
          cands.push({ u: u, w: w2, boundaryDist: distToBoundary(u, w2), vert: vId2 });
        }
        cands.sort(function (a, b) { return b.boundaryDist - a.boundaryDist; });
        /* Giữ vài ứng viên tốt nhất nhưng cách xa nhau để làm chốt thứ hai.
           Giữ thêm ứng viên dự phòng (cách nhau > 2 mm): khối thống nhất
           gồm phần bù thì ứng viên tốt nhất thường nằm sát hốc lõm và bị
           loại, chốt phải lùi ra vành ngoài của vùng. */
        for (var ci2 = 0; ci2 < cands.length && comp.pinCandidates.length < 24; ci2++) {
          var cand = cands[ci2];
          var spacing = comp.pinCandidates.length < 6
            ? Math.max(4, cand.boundaryDist * 1.5) : 2;
          var farEnough = comp.pinCandidates.every(function (kept) {
            return Math.hypot(kept.u - cand.u, kept.w - cand.w) > spacing;
          });
          if (farEnough || comp.pinCandidates.length === 0) comp.pinCandidates.push(cand);
        }
      }
    });

    comps.sort(function (a, b) { return b.area - a.area; });
    /* triComp phải khớp thứ tự mới của comps. */
    var remap = new Int32Array(comps.length);
    comps.forEach(function (comp, idx) { remap[comp.index] = idx; comp.index = idx; });
    for (var t5 = 0; t5 < n; t5++) triComp[t5] = remap[triComp[t5]];

    var prepObj = {
      positions: positions, tris: tris, triCount: n, sign: sign,
      baseTriCount: baseTriCount, extraTriCount: extraTriCount,
      vertPos: new Float32Array(vertPos), cornerVert: cornerVert,
      edgeA: eA, edgeB: eB, edgeCount: eCount, edgeTri: eTri,
      edgeCornerA: eCornerA, edgeCornerB: eCornerB,
      triComp: triComp, comps: comps,
      totalArea: totalArea, totalBoundaryEdges: totalBoundary,
      nonManifoldEdges: nonManifoldEdges, degenerate: degenerate
    };
    /* Nhận diện vùng vành khuyên: vòng biên trong (lỗ giữa) của từng
       mảnh, để giao diện báo đĩa giữa ở lại thân chính. */
    comps.forEach(function (comp) {
      comp.holeCount = 0; comp.holeArea = 0; comp.outerArea = 0;
      comp.holeCentroidUV = null;
      if (comp.closed || !comp.boundaryEdges.length) return;
      var loops = boundaryLoops(prepObj, comp);
      var cls = classifyLoops(loops);
      cls.outers.forEach(function (loop) { comp.outerArea += Math.abs(loop.signedArea); });
      var cu = 0, cw = 0, wSum = 0;
      cls.holes.forEach(function (loop) {
        var area = Math.abs(loop.signedArea);
        comp.holeArea += area;
        var pts = loop.verts.map(function (vId) { return vertUV(prepObj, comp, vId); });
        var c = polygonCentroid(pts);
        cu += c[0] * area; cw += c[1] * area; wSum += area;
      });
      comp.holeCount = cls.holes.length;
      if (wSum > 0) comp.holeCentroidUV = [cu / wSum, cw / wSum];
    });
    prepObj.holeCount = comps.reduce(function (sum, c) { return sum + (c.holeCount || 0); }, 0);
    prepObj.holeArea = comps.reduce(function (sum, c) { return sum + (c.holeArea || 0); }, 0);
    /* Thống kê phần bù (extraSoup) theo từng mảnh: độ lõm sâu nhất,
       bán kính chiếu xa nhất và từng cụm hốc riêng (mỗi hốc một cụm)
       để plan() tự tăng độ sâu / diện tích mặt chiếu cho đáy plug ôm
       hết phần bù, và validatePins() không đặt chốt dưới hốc lõm. */
    comps.forEach(function (comp) {
      comp.fillTriCount = 0;
      comp.fillMinT = null;          /* t nhỏ nhất của phần bù theo pháp tuyến */
      comp.fillMaxT = null;          /* t lớn nhất (miệng hốc bù) */
      comp.fillMaxRadius = 0;        /* bán kính UV xa nhất tính từ tâm mảnh */
      comp.boundaryMaxRadius = 0;
      comp.fillClusters = [];        /* [{centerUV, radius, minT, triCount}] */
      comp.boundaryEdges.forEach(function (ei3) {
        [eA[ei3], eB[ei3]].forEach(function (vId) {
          var uv = vertUV(prepObj, comp, vId);
          var r = Math.hypot(uv[0], uv[1]);
          if (r > comp.boundaryMaxRadius) comp.boundaryMaxRadius = r;
        });
      });
      var fillLocal = comp.tris.filter(function (lt) { return tris[lt] >= baseTriCount; });
      comp.fillTriCount = fillLocal.length;
      if (!fillLocal.length) return;
      /* Cụm hốc: các tam giác bù nối nhau qua cạnh chung. */
      var fParent = new Int32Array(fillLocal.length);
      for (var fp = 0; fp < fillLocal.length; fp++) fParent[fp] = fp;
      function fFind(x) { while (fParent[x] !== x) { fParent[x] = fParent[fParent[x]]; x = fParent[x]; } return x; }
      var fEdgeFirst = new Map();
      fillLocal.forEach(function (lt, fi) {
        for (var e = 0; e < 3; e++) {
          var va = cornerVert[lt * 3 + e], vb = cornerVert[lt * 3 + (e + 1) % 3];
          if (va === vb) continue;
          var key = va < vb ? va * V + vb : vb * V + va;
          var first = fEdgeFirst.get(key);
          if (first === undefined) fEdgeFirst.set(key, fi);
          else {
            var ra = fFind(first), rb = fFind(fi);
            if (ra !== rb) fParent[rb] = ra;
          }
        }
      });
      var clusters = new Map();
      fillLocal.forEach(function (lt, fi) {
        var root = fFind(fi);
        var cl = clusters.get(root);
        if (!cl) {
          cl = { triCount: 0, area: 0, cu: 0, cw: 0, minT: Infinity, verts: [] };
          clusters.set(root, cl);
        }
        cl.triCount++;
        var o = tris[lt] * 9;
        var ax = positions[o], ay = positions[o + 1], az = positions[o + 2];
        var ux = positions[o + 3] - ax, uy = positions[o + 4] - ay, uz = positions[o + 5] - az;
        var vx = positions[o + 6] - ax, vy = positions[o + 7] - ay, vz = positions[o + 8] - az;
        var area = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
        var cx = (ax + positions[o + 3] + positions[o + 6]) / 3 - comp.centroid[0];
        var cy = (ay + positions[o + 4] + positions[o + 7]) / 3 - comp.centroid[1];
        var cz = (az + positions[o + 5] + positions[o + 8]) / 3 - comp.centroid[2];
        cl.area += area;
        cl.cu += dot([cx, cy, cz], comp.tangent) * area;
        cl.cw += dot([cx, cy, cz], comp.bitangent) * area;
        for (var c = 0; c < 3; c++) {
          var vId = cornerVert[lt * 3 + c];
          var rel = [vertPos[vId * 3] - comp.centroid[0],
                     vertPos[vId * 3 + 1] - comp.centroid[1],
                     vertPos[vId * 3 + 2] - comp.centroid[2]];
          var t = dot(rel, comp.normal);
          if (t < cl.minT) cl.minT = t;
          if (comp.fillMinT == null || t < comp.fillMinT) comp.fillMinT = t;
          if (comp.fillMaxT == null || t > comp.fillMaxT) comp.fillMaxT = t;
          var uv2 = [dot(rel, comp.tangent), dot(rel, comp.bitangent)];
          var r2 = Math.hypot(uv2[0], uv2[1]);
          if (r2 > comp.fillMaxRadius) comp.fillMaxRadius = r2;
          cl.verts.push(uv2);
        }
      });
      clusters.forEach(function (cl) {
        var center = cl.area > 0 ? [cl.cu / cl.area, cl.cw / cl.area] : [0, 0];
        var radius = 0;
        cl.verts.forEach(function (uv) {
          var r = Math.hypot(uv[0] - center[0], uv[1] - center[1]);
          if (r > radius) radius = r;
        });
        comp.fillClusters.push({
          centerUV: center, radius: radius,
          minT: cl.minT, triCount: cl.triCount
        });
      });
    });
    prepObj.fillTriCount = comps.reduce(function (sum, c) { return sum + (c.fillTriCount || 0); }, 0);
    return prepObj;
  }

  /* ---------- Kế hoạch mặt chiếu theo thông số người dùng ---------- */
  function plan(prep, params) {
    /* Vá mặt: vá thẳng mặt cắt tại vòng biên, không mặt chiếu plug
       vào trong nên diện tích / độ sâu / khe hở / khớp nối không
       áp dụng — mặt vá căng đúng vòng biên (scale 1, sâu 0). */
    var patch = params.cutStyle === "patch";
    var areaPct = patch ? 100 : clamp(params.areaPct, 5, 100);
    var depth = patch ? 0 : Math.max(0.1, params.depth);
    var clearance = !patch && params.clearanceOn ? clamp(params.clearance, 0, 1) : 0;
    var jointDiameter = clamp(params.jointDiameter || 2, 0.8, 8);
    var jointCountMode = params.jointCount === 1 || params.jointCount === 2
      ? params.jointCount : "auto";
    /* Vành khuyên luôn giữ lỗ giữa, đảo giữa ở lại thân và hốc được
       bù màu bao quanh ở tầng app — không cắt cả mặt phẳng đế. */
    /* Chiều cao trụ: 0 = tự động (độ sâu trừ 0,5 mm), >0 = anh đặt cố định. */
    var jointHeight = Math.max(0, params.jointHeight || 0);
    var compPlans = prep.comps.map(function (comp) {
      var s = 1, actualPct = 100, capped = false;
      if (!patch && !comp.closed && comp.projAreaAbs > 1e-9 && comp.area > 0) {
        s = Math.sqrt((areaPct / 100) * comp.area / comp.projAreaAbs);
        if (s > 1) { s = 1; capped = true; }
        s = Math.max(0.05, s);
        actualPct = comp.projAreaAbs * s * s / comp.area * 100;
      }
      /* Khối thống nhất gồm phần bù: mặt chiếu phải đủ rộng và đủ sâu
         để ôm hết hốc lõm bên trong, không thì thành / đáy plug cắt
         xuyên phần bù. Tự tăng khi thông số anh đặt nhỏ hơn mức cần:
         đáy sâu hơn điểm lõm nhất 0,6 mm, vòng mặt chiếu rộng hơn
         phần bù 0,6 mm. */
      var compDepth = depth, depthRaised = false, scaleRaised = false;
      var minScale = 0;
      if (!patch && !comp.closed && comp.fillTriCount > 0) {
        if (comp.fillMinT != null) {
          /* Đáy phẳng: mặt phẳng đáy dưới điểm lõm nhất 0,6 mm.
             Đáy khảm đi theo bề mặt nên chỉ cần sâu hơn chiều sâu
             của chính hốc bù 0,6 mm. */
          var requiredDepth = params.cutMode === "inlay" && comp.fillMaxT != null
            ? (comp.fillMaxT - comp.fillMinT) + 0.6
            : -comp.fillMinT + 0.6;
          if (requiredDepth > compDepth) { compDepth = requiredDepth; depthRaised = true; }
        }
        if (comp.boundaryMaxRadius > 1e-9) {
          minScale = Math.min(1, (comp.fillMaxRadius + 0.6) / comp.boundaryMaxRadius);
          if (minScale > s) {
            s = minScale; scaleRaised = true;
            if (comp.projAreaAbs > 1e-9 && comp.area > 0)
              actualPct = comp.projAreaAbs * s * s / comp.area * 100;
          }
        }
      }
      var footprintArea = comp.projAreaAbs * s * s;
      var meanRadius = Math.sqrt(Math.max(footprintArea, 0.01) / Math.PI);
      var plugScale = clearance > 0 ? s * Math.max(0.4, 1 - clearance / Math.max(meanRadius, 0.5)) : s;
      if (minScale > 0) plugScale = Math.max(plugScale, Math.min(s, minScale));
      var pins = [];
      var pinCands = comp.pinCandidates.slice();
      if (!patch && params.jointOn && !comp.closed && pinCands.length && compDepth > 1.0) {
        var desiredR = jointDiameter / 2;
        var maxPins = jointCountMode === 1 ? 1 : 2;
        for (var pi = 0; pi < pinCands.length && pins.length < maxPins; pi++) {
          var cand = pinCands[pi];
          var room = cand.boundaryDist * s;
          var R = Math.min(desiredR, room - 0.6, meanRadius * 0.65);
          /* Chốt không nằm dưới cụm phần bù (hốc lõm chứa plug trong):
             tâm chốt ở mặt đáy phải cách cụm hốc ít nhất bán kính chốt
             + 0,35 mm, không thì bỏ ứng viên này, xét ứng viên kế. */
          if (comp.fillClusters && comp.fillClusters.length) {
            var pinU = cand.u * s, pinW = cand.w * s;
            for (var fc = 0; fc < comp.fillClusters.length; fc++) {
              var cl = comp.fillClusters[fc];
              var fillRoom = Math.hypot(pinU - cl.centerUV[0], pinW - cl.centerUV[1]) -
                cl.radius - 0.35;
              if (fillRoom < R) R = fillRoom;
            }
          }
          if (R < 0.45) continue;
          if (pins.length === 1) {
            if (jointCountMode === "auto" && footprintArea < 500) break;
            var sep = Math.hypot(cand.u - pins[0].srcU, cand.w - pins[0].srcW) * s;
            if (sep < Math.max(4 * R + 2, 3 * jointDiameter)) continue;
          }
          var autoHeight = Math.max(0.4, compDepth - 0.5);
          pins.push({
            u: cand.u * s, w: cand.w * s, srcU: cand.u, srcW: cand.w,
            radius: R, diameter: 2 * R,
            /* Trụ lồi ở thân chính cao depth-0,5 (hoặc chiều cao anh đặt,
               không vượt depth-0,5); lỗ lõm trong plug sâu đúng bằng
               chiều cao trụ nên nóc lỗ còn dày 0,5 mm và khe hở ở đáy
               hốc tạo khoảng trống đầu trụ khi lắp. */
            height: jointHeight > 0 ? Math.min(autoHeight, jointHeight) : autoHeight,
            capped: R < desiredR - 0.01
          });
        }
      }
      return {
        scale: s, plugScale: plugScale, actualPct: actualPct, capped: capped,
        footprintArea: footprintArea, depth: compDepth,
        depthRaised: depthRaised, scaleRaised: scaleRaised,
        fillTriCount: comp.fillTriCount || 0,
        pins: pins, holeCount: comp.holeCount || 0, holeArea: comp.holeArea || 0
      };
    });
    var weightedPct = 0, wSum = 0, pinCount = 0, maxPinHeight = 0, pinCapped = false;
    var effectiveDepth = depth, anyDepthRaised = false, anyScaleRaised = false;
    compPlans.forEach(function (cp) {
      if (cp.depth > effectiveDepth) effectiveDepth = cp.depth;
      if (cp.depthRaised) anyDepthRaised = true;
      if (cp.scaleRaised) anyScaleRaised = true;
    });
    prep.comps.forEach(function (comp, i) {
      if (!comp.closed) { weightedPct += compPlans[i].actualPct * comp.area; wSum += comp.area; }
      pinCount += compPlans[i].pins.length;
      compPlans[i].pins.forEach(function (pin) {
        maxPinHeight = Math.max(maxPinHeight, pin.height);
        if (pin.capped) pinCapped = true;
      });
    });
    return {
      areaPct: areaPct, depth: effectiveDepth, requestedDepth: depth,
      depthRaised: anyDepthRaised, scaleRaised: anyScaleRaised,
      fillTriCount: prep.fillTriCount || 0,
      clearance: clearance,
      cutStyle: patch ? "patch" : "plug",
      cutMode: params.cutMode === "inlay" ? "inlay" : "flat",
      pocketExtra: patch ? 0 : clamp(params.pocketExtra || 0, 0, 0.5),
      holeCount: prep.holeCount || 0, holeArea: prep.holeArea || 0,
      jointOn: !patch && !!params.jointOn, jointDiameter: jointDiameter,
      jointHeight: jointHeight,
      jointCountMode: jointCountMode, compPlans: compPlans,
      actualPct: wSum > 0 ? weightedPct / wSum : 100,
      pinCount: pinCount, maxPinHeight: maxPinHeight, pinCapped: pinCapped
    };
  }

  /* ---------- Vòng biên của một mảnh (theo chiều mặt trên) ---------- */
  function vertUV(prep, comp, vId) {
    var rx = prep.vertPos[vId * 3] - comp.centroid[0];
    var ry = prep.vertPos[vId * 3 + 1] - comp.centroid[1];
    var rz = prep.vertPos[vId * 3 + 2] - comp.centroid[2];
    return [dot([rx, ry, rz], comp.tangent), dot([rx, ry, rz], comp.bitangent)];
  }
  function polygonCentroid(pts) {
    var a = 0, cx = 0, cy = 0;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i], q = pts[(i + 1) % pts.length];
      var cr = p[0] * q[1] - q[0] * p[1];
      a += cr; cx += (p[0] + q[0]) * cr; cy += (p[1] + q[1]) * cr;
    }
    if (Math.abs(a) < 1e-12) {
      var sx = 0, sy = 0;
      pts.forEach(function (p) { sx += p[0]; sy += p[1]; });
      return [sx / Math.max(1, pts.length), sy / Math.max(1, pts.length)];
    }
    return [cx / (3 * a), cy / (3 * a)];
  }
  /* Phân loại vòng biên: vòng ngoài (diện tích chiếu dương) và vòng lỗ
     trong (âm). Vùng ôm vòng khiến mọi vòng đảo dấu thì vòng lớn nhất
     là vòng ngoài, các vòng còn lại là lỗ. */
  function classifyLoops(loops) {
    var outers = [], holes = [];
    loops.forEach(function (loop) {
      if (loop.signedArea >= 0) outers.push(loop); else holes.push(loop);
    });
    if (!outers.length && loops.length) {
      var biggest = loops[0];
      loops.forEach(function (loop) {
        if (Math.abs(loop.signedArea) > Math.abs(biggest.signedArea)) biggest = loop;
      });
      outers = [biggest];
      holes = loops.filter(function (loop) { return loop !== biggest; });
    }
    return { outers: outers, holes: holes };
  }
  function boundaryLoops(prep, comp) {
    if (comp._loops) return comp._loops;
    var sign = prep.sign;
    var edges = comp.boundaryEdges.map(function (ei) {
      var lt = prep.edgeTri[ei];
      var ca = prep.edgeCornerA[ei], cb = prep.edgeCornerB[ei];
      if (sign < 0) { var tmp = ca; ca = cb; cb = tmp; }
      return {
        ei: ei, lt: lt, ca: ca, cb: cb,
        va: prep.cornerVert[lt * 3 + ca], vb: prep.cornerVert[lt * 3 + cb],
        used: false
      };
    });
    var outgoing = new Map();
    edges.forEach(function (e, idx) {
      if (!outgoing.has(e.va)) outgoing.set(e.va, []);
      outgoing.get(e.va).push(idx);
    });
    var uvCache = new Map();
    function uv(vId) {
      if (!uvCache.has(vId)) uvCache.set(vId, vertUV(prep, comp, vId));
      return uvCache.get(vId);
    }
    var loops = [];
    edges.forEach(function (startEdge) {
      if (startEdge.used) return;
      var verts = [], loopEdges = [];
      var cur = startEdge;
      while (cur && !cur.used) {
        cur.used = true;
        loopEdges.push(cur);
        verts.push(cur.va);
        var cands = (outgoing.get(cur.vb) || []).filter(function (idx) { return !edges[idx].used; });
        if (!cands.length) break;
        if (cands.length === 1) { cur = edges[cands[0]]; continue; }
        /* Điểm chạm nhau (pinch): chọn cạnh ra theo quy tắc DCEL —
           cạnh kề trước hướng ngược của cạnh vào khi quét ngược chiều
           kim đồng hồ — để vòng biên không tự cắt tại điểm chạm. */
        var a = uv(cur.va), b = uv(cur.vb);
        var reverseAngle = Math.atan2(a[1] - b[1], a[0] - b[0]);
        var best = null, bestDelta = Infinity;
        cands.forEach(function (idx) {
          var e = edges[idx];
          var c = uv(e.vb);
          var ang = Math.atan2(c[1] - b[1], c[0] - b[0]);
          var delta = reverseAngle - ang;
          while (delta <= 0) delta += Math.PI * 2;
          while (delta > Math.PI * 2) delta -= Math.PI * 2;
          if (delta < bestDelta) { bestDelta = delta; best = e; }
        });
        cur = best;
      }
      if (verts.length >= 3) {
        var signedArea = 0;
        for (var i = 0; i < verts.length; i++) {
          var p = uv(verts[i]), q = uv(verts[(i + 1) % verts.length]);
          signedArea += p[0] * q[1] - q[0] * p[1];
        }
        loops.push({ verts: verts, edges: loopEdges, signedArea: signedArea / 2 });
      }
    });
    comp._loops = loops;
    return loops;
  }
  /* ---------- Earcut: tam giác hoá đa giác có lỗ ----------
     Chỉ dùng các đỉnh vòng biên (và vòng lỗ trụ), không thêm đỉnh giữa
     của bề mặt gốc, không quạt từ tâm. Đỉnh thẳng hàng trên biên vẫn
     được giữ làm đỉnh tam giác để khớp cạnh với thành bên. */
  function signedArea2(pts) {
    var a = 0;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i], q = pts[(i + 1) % pts.length];
      a += p[0] * q[1] - q[0] * p[1];
    }
    return a / 2;
  }
  function pointInPolygon(pt, poly) {
    var inside = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if (((yi > pt[1]) !== (yj > pt[1])) &&
          pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function segmentsCross(p1, p2, p3, p4) {
    function orient(a, b, c) {
      return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    }
    function samePt(a, b) { return Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9; }
    if (samePt(p1, p3) || samePt(p1, p4) || samePt(p2, p3) || samePt(p2, p4)) return false;
    var d1 = orient(p3, p4, p1), d2 = orient(p3, p4, p2);
    var d3 = orient(p1, p2, p3), d4 = orient(p1, p2, p4);
    if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
        ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
    /* Chạm / chồng lên nhau ở giữa đoạn cũng coi là cắt. */
    function onSeg(a, b, c) { /* b nằm trên đoạn a-c */
      return Math.abs(orient(a, c, b)) < 1e-10 &&
        b[0] >= Math.min(a[0], c[0]) - 1e-9 && b[0] <= Math.max(a[0], c[0]) + 1e-9 &&
        b[1] >= Math.min(a[1], c[1]) - 1e-9 && b[1] <= Math.max(a[1], c[1]) + 1e-9;
    }
    return onSeg(p3, p1, p4) || onSeg(p3, p2, p4) || onSeg(p1, p3, p2) || onSeg(p1, p4, p2);
  }
  function earClip(points, seq) {
    var n = seq.length;
    if (n < 3) return { tris: [], fallback: false };
    var prev = new Int32Array(n), next = new Int32Array(n), alive = new Uint8Array(n);
    for (var i = 0; i < n; i++) {
      prev[i] = (i + n - 1) % n; next[i] = (i + 1) % n; alive[i] = 1;
    }
    var seqPts = seq.map(function (idx) { return points[idx]; });
    var orientation = signedArea2(seqPts) >= 0 ? 1 : -1;
    /* Lưới không gian để hỏi "điểm nào nằm trong tai này" cho nhanh
       khi vòng biên có hàng nghìn đỉnh. */
    var minU = Infinity, minW = Infinity, maxU = -Infinity, maxW = -Infinity;
    seqPts.forEach(function (p) {
      if (p[0] < minU) minU = p[0]; if (p[0] > maxU) maxU = p[0];
      if (p[1] < minW) minW = p[1]; if (p[1] > maxW) maxW = p[1];
    });
    var diag = Math.max(maxU - minU, maxW - minW, 1e-6);
    var cell = Math.max(diag / Math.sqrt(n), 1e-6);
    var grid = new Map();
    for (var gi = 0; gi < n; gi++) {
      var key = Math.floor((seqPts[gi][0] - minU) / cell) + "," + Math.floor((seqPts[gi][1] - minW) / cell);
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(gi);
    }
    function cross2(a, b, c) {
      return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    }
    function blockers(i) {
      var a = seqPts[prev[i]], b = seqPts[i], c = seqPts[next[i]];
      if (cross2(a, b, c) * orientation <= 1e-10) return -1; /* lõm / thẳng hàng */
      var loU = Math.min(a[0], b[0], c[0]), hiU = Math.max(a[0], b[0], c[0]);
      var loW = Math.min(a[1], b[1], c[1]), hiW = Math.max(a[1], b[1], c[1]);
      var count = 0;
      function testNode(j) {
        if (!alive[j] || j === i || j === prev[i] || j === next[i]) return;
        var p = seqPts[j];
        if (p[0] < loU - 1e-9 || p[0] > hiU + 1e-9 || p[1] < loW - 1e-9 || p[1] > hiW + 1e-9) return;
        var s1 = cross2(a, b, p) * orientation;
        var s2 = cross2(b, c, p) * orientation;
        var s3 = cross2(c, a, p) * orientation;
        if (s1 >= -1e-10 && s2 >= -1e-10 && s3 >= -1e-10) {
          /* Trùng toạ độ với đỉnh tai (đỉnh cầu nối lỗ) thì không chặn. */
          var coincident = [a, b, c].some(function (q) {
            return Math.abs(q[0] - p[0]) < 1e-9 && Math.abs(q[1] - p[1]) < 1e-9;
          });
          if (!coincident) count++;
        }
      }
      var cu0 = Math.floor((loU - minU) / cell), cu1 = Math.floor((hiU - minU) / cell);
      var cw0 = Math.floor((loW - minW) / cell), cw1 = Math.floor((hiW - minW) / cell);
      if ((cu1 - cu0 + 1) * (cw1 - cw0 + 1) > n * 2) {
        for (var j = 0; j < n; j++) testNode(j);
      } else {
        for (var cu = cu0; cu <= cu1; cu++)
          for (var cw = cw0; cw <= cw1; cw++) {
            var bucket = grid.get(cu + "," + cw);
            if (bucket) bucket.forEach(testNode);
          }
      }
      return count;
    }
    var tris = [], remaining = n, fallback = false;
    var queue = [], inQueue = new Uint8Array(n);
    function enqueue(i) { if (alive[i] && !inQueue[i]) { inQueue[i] = 1; queue.push(i); } }
    for (var q = 0; q < n; q++) if (blockers(q) === 0) enqueue(q);
    function clip(i) {
      tris.push([seq[prev[i]], seq[i], seq[next[i]]]);
      alive[i] = 0;
      next[prev[i]] = next[i];
      prev[next[i]] = prev[i];
      remaining--;
      enqueue(prev[i]); enqueue(next[i]);
    }
    var guard = 0;
    while (remaining > 3 && guard++ < n * 4 + 100) {
      var progressed = false;
      while (queue.length && remaining > 3) {
        var i2 = queue.pop();
        inQueue[i2] = 0;
        if (!alive[i2]) continue;
        if (blockers(i2) === 0) { clip(i2); progressed = true; }
      }
      if (remaining <= 3) break;
      if (!progressed) {
        /* Quét lại toàn bộ: đỉnh bị chặn bởi đỉnh vừa cắt ở xa có thể
           vừa thành tai. */
        for (var s = 0; s < n; s++)
          if (alive[s] && blockers(s) === 0) enqueue(s);
        if (!queue.length) {
          /* Không còn tai sạch (vòng biên tự cắt do vùng ôm vòng):
             cắt tai lồi ít điểm chặn nhất để vẫn đóng kín khối. */
          var bestI = -1, bestBlock = Infinity;
          for (var s2 = 0; s2 < n; s2++) {
            if (!alive[s2]) continue;
            var bl = blockers(s2);
            if (bl >= 0 && bl < bestBlock) { bestBlock = bl; bestI = s2; }
          }
          if (bestI < 0) break;
          fallback = true;
          clip(bestI);
        }
      }
    }
    if (remaining === 3) {
      var rest = [];
      for (var r = 0; r < n; r++) if (alive[r]) rest.push(r);
      /* Giữ đúng thứ tự vòng. */
      var ordered = [rest[0], next[rest[0]], next[next[rest[0]]]];
      tris.push([seq[ordered[0]], seq[ordered[1]], seq[ordered[2]]]);
    }
    return { tris: tris, fallback: fallback };
  }
  /* Đa giác ngoài + các lỗ -> tam giác theo chỉ số điểm gộp. */
  function triangulatePolygon(outer, holes) {
    var points = outer.slice();
    var holeOffsets = [];
    holes.forEach(function (hole) {
      holeOffsets.push(points.length);
      hole.forEach(function (p) { points.push(p); });
    });
    var seq = outer.map(function (_, i) { return i; });
    if (signedArea2(outer) < 0) seq.reverse();
    var fallback = false;
    holes.forEach(function (hole, hi) {
      var off = holeOffsets[hi];
      var holeSeq = hole.map(function (_, i) { return off + i; });
      if (signedArea2(hole) > 0) holeSeq.reverse();
      /* Điểm cầu nối: điểm lỗ phải nhất. */
      var bridgePos = 0;
      holeSeq.forEach(function (idx, pos) {
        if (points[idx][0] > points[holeSeq[bridgePos]][0]) bridgePos = pos;
      });
      var holePt = points[holeSeq[bridgePos]];
      var rotated = holeSeq.slice(bridgePos).concat(holeSeq.slice(0, bridgePos));
      /* Ứng viên đỉnh ngoài gần nhất mà đoạn cầu nối không cắt biên. */
      var candidates = seq.map(function (idx, pos) {
        return { idx: idx, pos: pos, d: Math.hypot(points[idx][0] - holePt[0], points[idx][1] - holePt[1]) };
      }).sort(function (a, b) { return a.d - b.d; });
      var chosen = null;
      var seenPos = new Set();
      for (var ci = 0; ci < candidates.length && ci < 400; ci++) {
        var cand = candidates[ci];
        if (seenPos.has(cand.idx)) continue;
        seenPos.add(cand.idx);
        var target = points[cand.idx];
        var mid = [(holePt[0] + target[0]) / 2, (holePt[1] + target[1]) / 2];
        if (!pointInPolygon(mid, outer)) continue;
        var inHole = holes.some(function (h) { return pointInPolygon(mid, h); });
        if (inHole) continue;
        var crosses = false;
        for (var ei = 0; ei < seq.length && !crosses; ei++) {
          var a = points[seq[ei]], b = points[seq[(ei + 1) % seq.length]];
          if (segmentsCross(holePt, target, a, b)) crosses = true;
        }
        for (var hj = 0; hj < holes.length && !crosses; hj++) {
          var h2 = holes[hj];
          for (var ej = 0; ej < h2.length; ej++)
            if (segmentsCross(holePt, target, h2[ej], h2[(ej + 1) % h2.length])) { crosses = true; break; }
        }
        if (!crosses) { chosen = cand; break; }
      }
      if (!chosen) { chosen = candidates[0]; fallback = true; }
      seq = seq.slice(0, chosen.pos + 1)
        .concat(rotated, [rotated[0], chosen.idx], seq.slice(chosen.pos + 1));
    });
    var clipped = earClip(points, seq);
    return { tris: clipped.tris, fallback: fallback || clipped.fallback };
  }

  /* ---------- Đáy mặt chiếu từ vòng biên ---------- */
  function distToSegments(pt, loopsUV) {
    var best = Infinity;
    loopsUV.forEach(function (poly) {
      for (var i = 0; i < poly.length; i++) {
        var a = poly[i], b = poly[(i + 1) % poly.length];
        var dx = b[0] - a[0], dy = b[1] - a[1];
        var len2 = dx * dx + dy * dy;
        var t = len2 > 0 ? clamp(((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / len2, 0, 1) : 0;
        var px = a[0] + dx * t - pt[0], py = a[1] + dy * t - pt[1];
        var d = px * px + py * py;
        if (d < best) best = d;
      }
    });
    return Math.sqrt(best);
  }
  /* Lọc chốt nào thật sự nằm trong mặt chiếu (không rơi vào lỗ đảo). */
  function validatePins(prep, comp, cp) {
    if (!cp.pins.length) return [];
    var loops = boundaryLoops(prep, comp);
    var cls = classifyLoops(loops);
    function loopUV(loop) {
      return loop.verts.map(function (vId) {
        var uv = vertUV(prep, comp, vId);
        return [uv[0] * cp.scale, uv[1] * cp.scale];
      });
    }
    var outers = cls.outers.map(loopUV);
    var holes = cls.holes.map(loopUV);
    var distLoops = outers.concat(holes);
    return cp.pins.filter(function (pin) {
      var pt = [pin.u, pin.w];
      var inOuter = outers.some(function (poly) { return pointInPolygon(pt, poly); });
      var inHole = holes.some(function (poly) { return pointInPolygon(pt, poly); });
      if (!inOuter || inHole || distToSegments(pt, distLoops) < pin.radius + 0.35)
        return false;
      /* Chốt không nằm dưới cụm phần bù: lỗ chốt ở đáy plug đội lên
         sẽ xuyên vào hốc lõm chứa plug trong. */
      var underFill = (comp.fillClusters || []).some(function (cl) {
        return Math.hypot(pt[0] - cl.centerUV[0], pt[1] - cl.centerUV[1]) <
          cl.radius + pin.radius + 0.35;
      });
      return !underFill;
    });
  }
  function buildCap(prep, comp, cp, planObj, kind) {
    var isPlug = kind === "plug";
    /* Thành hốc dùng đúng plugScale như plug: phần khe hở ở thành
       bên được khối bao quanh lấp đầy và mang màu bao quanh, nhập
       chung thành một khối với vùng bao quanh. Khe hở thật còn ở
       đáy hốc sâu thêm (depthEff dưới đây) và lỗ trụ rộng thêm. */
    /* Lệch vi mô chống trùng mặt (0,05 mm): khi TẮT khe hở, thành +
       đáy hốc trước đây trùng khít 100% với thành + đáy plug, nên
       màu hốc và vùng bao quanh lẫn vào nhau (z-fighting, bấm chọn
       nhầm plug thay vì vùng bao quanh) — bật khe hở thì đáy hốc
       sâu hơn nên không trùng và trông đúng. Lệch 0,02 mm ở bản
       trước vẫn mỏng hơn độ chính xác chiều sâu của khung xem ở
       khoảng cách xem toàn mẫu nên lần tách đầu (mặc định tắt khe
       hở) vẫn lẫn màu. Nay hốc luôn rộng hơn plug ~0,05 mm ở thành
       và sâu hơn 0,05 mm ở đáy ngay từ lần tách đầu tiên, phần lệch
       này thuộc khối bao quanh như khe hở thường. 0,05 mm vẫn nhỏ
       hơn sai số in FDM nên plug vẫn khít, nhưng hai mặt không còn
       trùng nhau ở bất kỳ chế độ khe hở nào. */
    var EPS_GAP = 0.05;
    /* Vá mặt: mặt vá căng đúng vòng biên vùng chọn cho cả plug lẫn
       thân — không thu nhỏ, không đẩy sâu, không lệch vi mô, để mặt
       vá hàn khít vào biên bề mặt còn lại và nhập chung thành một
       khối với vùng bao quanh khi tách tiếp. Hai mặt vá trùng nhau
       chỉ khi lắp ráp, nằm trong lòng mẫu nên không lẫn màu bề mặt. */
    var patch = planObj.cutStyle === "patch";
    var meanRadius0 = Math.sqrt(Math.max(cp.footprintArea, 0.01) / Math.PI);
    var scale = patch ? 1
      : isPlug ? cp.plugScale
      : cp.plugScale + EPS_GAP / Math.max(meanRadius0, 0.2);
    /* pocketExtra: đáy hốc sâu thêm một chút rất nhỏ khi tách vùng kề
       vùng đã tách trước (con ngươi rồi mắt), tránh hai đáy hốc lồng
       nhau trùng mặt phẳng gây cạnh non-manifold trên thân chính. */
    var depthEff = patch ? 0
      : (cp.depth != null ? cp.depth : planObj.depth) +
        (isPlug ? 0 : planObj.clearance + (planObj.pocketExtra || 0) + EPS_GAP);
    var flat = !patch && planObj.cutMode === "flat";
    var N = comp.normal, T = comp.tangent, B = comp.bitangent, C = comp.centroid;
    var loops = boundaryLoops(prep, comp);

    /* Điểm đáy của từng đỉnh biên: chiếu xuống mặt phẳng (flat) hoặc
       sâu đều dưới điểm biên (inlay). Chỉ đỉnh biên, không đỉnh giữa. */
    var bottomByVert = new Map();
    function boundaryPoint(vId) {
      if (bottomByVert.has(vId)) return bottomByVert.get(vId);
      var rel = [
        prep.vertPos[vId * 3] - C[0],
        prep.vertPos[vId * 3 + 1] - C[1],
        prep.vertPos[vId * 3 + 2] - C[2]
      ];
      var tn = dot(rel, N);
      var u = dot(rel, T) * scale, w = dot(rel, B) * scale;
      var h = flat ? -depthEff : tn - depthEff;
      var pt = {
        uv: [u, w], h: h,
        p: [C[0] + u * T[0] + w * B[0] + h * N[0],
            C[1] + u * T[1] + w * B[1] + h * N[1],
            C[2] + u * T[2] + w * B[2] + h * N[2]]
      };
      bottomByVert.set(vId, pt);
      return pt;
    }
    var loopPts = loops.map(function (loop) {
      return loop.verts.map(function (vId) { return boundaryPoint(vId); });
    });
    /* Nội suy chiều cao đáy khảm từ vòng biên (IDW mịn), không dùng
       đỉnh giữa của bề mặt gốc nên không còn chóp/lõm ở chính giữa. */
    var idwSamples = [];
    loopPts.forEach(function (pts) {
      var stride = Math.max(1, Math.floor(pts.length / 180));
      for (var i = 0; i < pts.length; i += stride) idwSamples.push(pts[i]);
    });
    var meanRadius = Math.sqrt(Math.max(cp.footprintArea, 0.01) / Math.PI);
    var idwEps = Math.pow(Math.max(meanRadius * 0.12, 0.3), 2);
    function heightAt(u, w) {
      if (flat) return -depthEff;
      var num = 0, den = 0;
      for (var i = 0; i < idwSamples.length; i++) {
        var s = idwSamples[i];
        var du = u - s.uv[0], dw = w - s.uv[1];
        var weight = 1 / (du * du + dw * dw + idwEps);
        num += weight * s.h; den += weight;
      }
      return den > 0 ? num / den : -depthEff;
    }
    function pointAtUV(u, w) {
      var h = heightAt(u, w);
      return {
        uv: [u, w], h: h,
        p: [C[0] + u * T[0] + w * B[0] + h * N[0],
            C[1] + u * T[1] + w * B[1] + h * N[1],
            C[2] + u * T[2] + w * B[2] + h * N[2]]
      };
    }

    /* Phân loại vòng ngoài / vòng lỗ theo dấu diện tích chiếu: đáy
       vành khuyên giữ lỗ giữa, đảo giữa ở lại thân chính. */
    var cls = classifyLoops(loops);
    var groups = cls.outers.map(function (loop) {
      var pts = loopPts[loops.indexOf(loop)];
      return {
        outer: loop.signedArea >= 0 ? pts : pts.slice().reverse(),
        holes: [], pinHoles: []
      };
    });
    var holeLoops = cls.holes.map(function (loop) {
      return loopPts[loops.indexOf(loop)];
    });
    holeLoops.forEach(function (pts) {
      var uv0 = pts[0].uv;
      var target = groups[0];
      groups.forEach(function (g) {
        if (pointInPolygon(uv0, g.outer.map(function (p) { return p.uv; }))) target = g;
      });
      target.holes.push(pts);
    });

    /* Vòng lỗ trụ khớp nối trên đáy. */
    var pinRims = [];
    cp.pins.forEach(function (pin) {
      /* Lỗ trụ trong plug rộng hơn trụ ít nhất EPS_GAP kể cả khi tắt
         khe hở, tránh mặt trụ trùng khít mặt lỗ như thành hốc. */
      var radius = pin.radius + (isPlug ? Math.max(planObj.clearance, EPS_GAP) : 0);
      var segs = clamp(Math.round(2 * Math.PI * radius / 0.25), 24, 64);
      var rim = [];
      for (var i = 0; i < segs; i++) {
        var ang = -i / segs * Math.PI * 2;   /* chiều kim đồng hồ = lỗ */
        rim.push(pointAtUV(pin.u + radius * Math.cos(ang), pin.w + radius * Math.sin(ang)));
      }
      var center = pointAtUV(pin.u, pin.w);
      pinRims.push({ pin: pin, rim: rim, center: center, radius: radius });
      var target = null;
      groups.forEach(function (g) {
        if (pointInPolygon([pin.u, pin.w], g.outer.map(function (p) { return p.uv; }))) target = g;
      });
      if (target) target.pinHoles.push(rim);
    });

    var capTris = [];
    var fallback = false;
    var flatness = 0;
    var planeOffset = dot(C, N) - depthEff;
    groups.forEach(function (g) {
      var allPts = g.outer.slice();
      var holesUV = [];
      g.holes.concat(g.pinHoles).forEach(function (pts) {
        holesUV.push(pts.map(function (p) { return p.uv; }));
        pts.forEach(function (p) { allPts.push(p); });
      });
      var result = triangulatePolygon(
        g.outer.map(function (p) { return p.uv; }), holesUV);
      if (result.fallback) fallback = true;
      var tris = result.tris;
      /* Vá mặt giữ nguyên tam giác earcut trên vòng biên, không chia
         nhỏ / nội suy thêm: mặt vá thẳng ngay tại mặt cắt. */
      if (!flat && !patch) tris = subdivideCap(allPts, tris, pointAtUV, meanRadius);
      tris.forEach(function (tri) {
        var a = allPts[tri[0]], b = allPts[tri[1]], c = allPts[tri[2]];
        if (!a || !b || !c) return;
        /* Đáy plug pháp tuyến -N, đáy hốc pháp tuyến +N. */
        var nrm = cross(
          [b.p[0] - a.p[0], b.p[1] - a.p[1], b.p[2] - a.p[2]],
          [c.p[0] - a.p[0], c.p[1] - a.p[1], c.p[2] - a.p[2]]);
        var wantPositive = !isPlug;
        if ((dot(nrm, N) > 0) !== wantPositive) { var tmp = b; b = c; c = tmp; }
        capTris.push([a.p, b.p, c.p]);
        if (flat) {
          [a, b, c].forEach(function (pt) {
            var dev = Math.abs(dot(pt.p, N) - planeOffset);
            if (dev > flatness) flatness = dev;
          });
        }
      });
    });
    return {
      tris: capTris, loops: loops, loopPts: loopPts,
      bottomByVert: bottomByVert, pinRims: pinRims,
      flatness: flat ? flatness : null, planeOffset: planeOffset,
      fallback: fallback
    };
  }
  /* Chia nhỏ cạnh trong của đáy khảm để chiều cao nội suy mịn dần,
     không đụng cạnh biên nên vẫn khớp thành bên / thành trụ. */
  function subdivideCap(points, tris, pointAtUV, meanRadius) {
    var thresh = clamp(meanRadius * 0.4, 2.5, 9);
    var work = tris.map(function (t) { return t.slice(); });
    for (var iter = 0; iter < 3000; iter++) {
      var edgeMap = new Map();
      work.forEach(function (tri, ti) {
        for (var e = 0; e < 3; e++) {
          var a = tri[e], b = tri[(e + 1) % 3];
          var key = a < b ? a + "_" + b : b + "_" + a;
          if (!edgeMap.has(key)) edgeMap.set(key, []);
          edgeMap.get(key).push(ti);
        }
      });
      var bestKey = null, bestLen = thresh;
      edgeMap.forEach(function (tis, key) {
        if (tis.length !== 2) return;
        var parts = key.split("_");
        var a = points[+parts[0]].uv, b = points[+parts[1]].uv;
        var len = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (len > bestLen) { bestLen = len; bestKey = key; }
      });
      if (!bestKey) break;
      var bp = bestKey.split("_");
      var va = +bp[0], vb = +bp[1];
      var midUV = [
        (points[va].uv[0] + points[vb].uv[0]) / 2,
        (points[va].uv[1] + points[vb].uv[1]) / 2
      ];
      var midIdx = points.length;
      points.push(pointAtUV(midUV[0], midUV[1]));
      var tis = edgeMap.get(bestKey).slice().sort(function (x, y) { return y - x; });
      tis.forEach(function (ti) {
        var tri = work[ti];
        /* Xoay tam giác để cạnh chung đứng đầu theo đúng chiều. */
        var rot = null;
        for (var e = 0; e < 3; e++) {
          if ((tri[e] === va && tri[(e + 1) % 3] === vb) ||
              (tri[e] === vb && tri[(e + 1) % 3] === va)) {
            rot = [tri[e], tri[(e + 1) % 3], tri[(e + 2) % 3]];
            break;
          }
        }
        if (!rot) return;
        work.splice(ti, 1, [rot[0], midIdx, rot[2]], [midIdx, rot[1], rot[2]]);
      });
    }
    return work;
  }

  function pushTri(arr, a, b, c) {
    arr.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  }
  /* Đẩy tam giác với pháp tuyến hướng theo desiredDir. */
  function pushTriOriented(arr, a, b, c, desiredDir) {
    var nrm = cross(
      [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      [c[0] - a[0], c[1] - a[1], c[2] - a[2]]);
    if (dot(nrm, desiredDir) < 0) pushTri(arr, a, c, b);
    else pushTri(arr, a, b, c);
  }
  function cornerOf(positions, triIndex, corner) {
    var o = triIndex * 9 + corner * 3;
    return [positions[o], positions[o + 1], positions[o + 2]];
  }

  /* ---------- Sinh plug (từng mảnh) + bề mặt hốc ---------- */
  function generate(prep, params) {
    var planObj = plan(prep, params);
    var patch = planObj.cutStyle === "patch";
    var sign = prep.sign;
    var fragments = [];
    var pocket = [];
    var maxFlatness = 0, anyFallback = false;

    prep.comps.forEach(function (comp, ci) {
      var cp = planObj.compPlans[ci];
      cp.pins = validatePins(prep, comp, cp);
      var plug = [];
      var flatness = null, bottomOffset = null, capTriCount = 0;
      /* Mặt trên: chính mảng bề mặt vùng chọn (đảo chiều nếu mẫu gốc ngược). */
      comp.tris.forEach(function (lt) {
        var ti = prep.tris[lt];
        var a = cornerOf(prep.positions, ti, 0);
        var b = cornerOf(prep.positions, ti, 1);
        var c = cornerOf(prep.positions, ti, 2);
        if (sign > 0) pushTri(plug, a, b, c); else pushTri(plug, a, c, b);
      });
      if (!comp.closed) {
        var plugCap = buildCap(prep, comp, cp, planObj, "plug");
        var pocketCap = buildCap(prep, comp, cp, planObj, "pocket");
        flatness = plugCap.flatness;
        bottomOffset = !patch && planObj.cutMode === "flat" ? plugCap.planeOffset : null;
        capTriCount = plugCap.tris.length;
        if (plugCap.fallback || pocketCap.fallback) anyFallback = true;
        if (flatness != null && flatness > maxFlatness) maxFlatness = flatness;
        plugCap.tris.forEach(function (tri) { pushTri(plug, tri[0], tri[1], tri[2]); });
        pocketCap.tris.forEach(function (tri) { pushTri(pocket, tri[0], tri[1], tri[2]); });
        /* Thành bên: nối biên mặt trên xuống vòng biên mặt chiếu,
           gồm cả vòng biên trong của vành khuyên. Vá mặt không có
           thành bên: mặt vá đã căng đúng vòng biên. */
        if (!patch) comp.boundaryEdges.forEach(function (ei) {
          var lt = prep.edgeTri[ei];
          var ti = prep.tris[lt];
          var ca = prep.edgeCornerA[ei], cb = prep.edgeCornerB[ei];
          if (sign < 0) { var tmp = ca; ca = cb; cb = tmp; }
          var va = prep.cornerVert[lt * 3 + ca], vb = prep.cornerVert[lt * 3 + cb];
          var topA = cornerOf(prep.positions, ti, ca);
          var topB = cornerOf(prep.positions, ti, cb);
          var botA = plugCap.bottomByVert.get(va).p;
          var botB = plugCap.bottomByVert.get(vb).p;
          pushTri(plug, topA, botA, botB);
          pushTri(plug, topA, botB, topB);
          var pBotA = pocketCap.bottomByVert.get(va).p;
          var pBotB = pocketCap.bottomByVert.get(vb).p;
          pushTri(pocket, topA, pBotB, pBotA);
          pushTri(pocket, topA, topB, pBotB);
        });
        /* Khớp trụ tròn: plug có lỗ lõm, thân chính có trụ lồi. */
        var N = comp.normal;
        plugCap.pinRims.forEach(function (pr) {
          var ceil = pr.rim.map(function (pt) {
            return [pt.p[0] + N[0] * pr.pin.height,
                    pt.p[1] + N[1] * pr.pin.height,
                    pt.p[2] + N[2] * pr.pin.height];
          });
          var ceilCenter = [
            pr.center.p[0] + N[0] * pr.pin.height,
            pr.center.p[1] + N[1] * pr.pin.height,
            pr.center.p[2] + N[2] * pr.pin.height
          ];
          for (var i = 0; i < pr.rim.length; i++) {
            var j = (i + 1) % pr.rim.length;
            var mid = [
              (pr.rim[i].p[0] + pr.rim[j].p[0]) / 2 - pr.center.p[0],
              (pr.rim[i].p[1] + pr.rim[j].p[1]) / 2 - pr.center.p[1],
              (pr.rim[i].p[2] + pr.rim[j].p[2]) / 2 - pr.center.p[2]
            ];
            var inward = [-mid[0], -mid[1], -mid[2]];
            pushTriOriented(plug, pr.rim[i].p, pr.rim[j].p, ceil[j], inward);
            pushTriOriented(plug, pr.rim[i].p, ceil[j], ceil[i], inward);
            pushTriOriented(plug, ceilCenter, ceil[i], ceil[j],
              [-N[0], -N[1], -N[2]]);
          }
        });
        pocketCap.pinRims.forEach(function (pr) {
          var top = pr.rim.map(function (pt) {
            return [pt.p[0] + N[0] * pr.pin.height,
                    pt.p[1] + N[1] * pr.pin.height,
                    pt.p[2] + N[2] * pr.pin.height];
          });
          var topCenter = [
            pr.center.p[0] + N[0] * pr.pin.height,
            pr.center.p[1] + N[1] * pr.pin.height,
            pr.center.p[2] + N[2] * pr.pin.height
          ];
          for (var i = 0; i < pr.rim.length; i++) {
            var j = (i + 1) % pr.rim.length;
            var outward = [
              (pr.rim[i].p[0] + pr.rim[j].p[0]) / 2 - pr.center.p[0],
              (pr.rim[i].p[1] + pr.rim[j].p[1]) / 2 - pr.center.p[1],
              (pr.rim[i].p[2] + pr.rim[j].p[2]) / 2 - pr.center.p[2]
            ];
            pushTriOriented(pocket, pr.rim[i].p, pr.rim[j].p, top[j], outward);
            pushTriOriented(pocket, pr.rim[i].p, top[j], top[i], outward);
            pushTriOriented(pocket, topCenter, top[i], top[j], N);
          }
        });
      }
      var soup = new Float32Array(plug);
      fragments.push({
        soup: soup, compIndex: ci, normal: comp.normal.slice(),
        centroid: comp.centroid.slice(), area: comp.area,
        triCount: soup.length / 9, closed: comp.closed,
        pins: cp.pins.length,
        pinDiameter: cp.pins.length ? cp.pins[0].diameter : 0,
        pinHeight: cp.pins.length ? cp.pins[0].height : 0,
        flatness: flatness, bottomOffset: bottomOffset,
        capTriCount: capTriCount,
        holeCount: comp.holeCount || 0,
        fillTriCount: comp.fillTriCount || 0,
        depth: cp.depth != null ? cp.depth : planObj.depth,
        firstTri: (function () {
          for (var ft = 0; ft < comp.tris.length; ft++)
            if (prep.tris[comp.tris[ft]] < prep.baseTriCount)
              return prep.tris[comp.tris[ft]];
          return -1;
        })(),
        volume: Math.abs(soupVolume(soup))
      });
    });

    /* Đếm lại chốt sau khi lọc chốt rơi ngoài mặt chiếu. */
    planObj.pinCount = fragments.reduce(function (s, f) { return s + f.pins; }, 0);
    var pocketSoup = new Float32Array(pocket);
    var plugVolume = fragments.reduce(function (s, f) { return s + f.volume; }, 0);
    return {
      plan: planObj, fragments: fragments, pocketSoup: pocketSoup,
      plugVolume: plugVolume, pocketTriCount: pocketSoup.length / 9,
      flatness: !patch && planObj.cutMode === "flat" ? maxFlatness : null,
      capFallback: anyFallback,
      holeCount: planObj.holeCount
    };
  }

  /* ---------- Hình chiếu xem trước trên mẫu ---------- */
  function preview(prep, params) {
    var planObj = plan(prep, params);
    var patch = planObj.cutStyle === "patch";
    var walls = [], outline = [], depthLines = [], pinLines = [], bottom = [];
    var maxFlatness = 0, anyFallback = false;
    prep.comps.forEach(function (comp, ci) {
      if (comp.closed) return;
      var cp = planObj.compPlans[ci];
      cp.pins = validatePins(prep, comp, cp);
      var cap = buildCap(prep, comp, cp, planObj, "plug");
      if (cap.fallback) anyFallback = true;
      if (cap.flatness != null && cap.flatness > maxFlatness) maxFlatness = cap.flatness;
      cap.tris.forEach(function (tri) { pushTri(bottom, tri[0], tri[1], tri[2]); });
      var strutStride = Math.max(1, Math.floor(comp.boundaryEdges.length / 28));
      comp.boundaryEdges.forEach(function (ei, eIdx) {
        var lt = prep.edgeTri[ei];
        var ti = prep.tris[lt];
        var ca = prep.edgeCornerA[ei], cb = prep.edgeCornerB[ei];
        if (prep.sign < 0) { var tmp = ca; ca = cb; cb = tmp; }
        var va = prep.cornerVert[lt * 3 + ca], vb = prep.cornerVert[lt * 3 + cb];
        var topA = cornerOf(prep.positions, ti, ca);
        var topB = cornerOf(prep.positions, ti, cb);
        if (patch){
          /* Vá mặt: chỉ viền vòng biên + mặt vá, không thành / sâu. */
          outline.push(topA[0], topA[1], topA[2], topB[0], topB[1], topB[2]);
          return;
        }
        var botA = cap.bottomByVert.get(va).p;
        var botB = cap.bottomByVert.get(vb).p;
        pushTri(walls, topA, botA, botB);
        pushTri(walls, topA, botB, topB);
        outline.push(botA[0], botA[1], botA[2], botB[0], botB[1], botB[2]);
        outline.push(topA[0], topA[1], topA[2], topB[0], topB[1], topB[2]);
        if (eIdx % strutStride === 0)
          depthLines.push(topA[0], topA[1], topA[2], botA[0], botA[1], botA[2]);
      });
      var C = comp.centroid, N = comp.normal;
      var compDepth = cp.depth != null ? cp.depth : planObj.depth;
      if (!patch) depthLines.push(
        C[0], C[1], C[2],
        C[0] - N[0] * compDepth, C[1] - N[1] * compDepth, C[2] - N[2] * compDepth
      );
      /* Vòng lỗ trụ trên mặt phẳng đáy + vòng nóc lỗ, để thấy khớp nối. */
      cap.pinRims.forEach(function (pr) {
        for (var i = 0; i < pr.rim.length; i++) {
          var j = (i + 1) % pr.rim.length;
          pinLines.push(
            pr.rim[i].p[0], pr.rim[i].p[1], pr.rim[i].p[2],
            pr.rim[j].p[0], pr.rim[j].p[1], pr.rim[j].p[2]);
          pinLines.push(
            pr.rim[i].p[0], pr.rim[i].p[1], pr.rim[i].p[2],
            pr.rim[i].p[0] + N[0] * pr.pin.height,
            pr.rim[i].p[1] + N[1] * pr.pin.height,
            pr.rim[i].p[2] + N[2] * pr.pin.height);
        }
      });
    });
    planObj.pinCount = planObj.compPlans.reduce(function (s, cp) { return s + cp.pins.length; }, 0);
    return {
      plan: planObj, bottom: new Float32Array(bottom),
      walls: new Float32Array(walls),
      outline: new Float32Array(outline),
      depthLines: new Float32Array(depthLines),
      pinLines: new Float32Array(pinLines),
      flatness: !patch && planObj.cutMode === "flat" ? maxFlatness : null,
      capFallback: anyFallback,
      holeCount: planObj.holeCount
    };
  }

  /* ---------- Độ dày mẫu tại vùng chọn (tia vào trong) ---------- */
  function rayThickness(positions, totalTris, skipMask, origin, dir) {
    var best = Infinity;
    for (var t = 0; t < totalTris; t++) {
      if (skipMask && skipMask[t]) continue;
      var o = t * 9;
      var ax = positions[o], ay = positions[o + 1], az = positions[o + 2];
      var e1x = positions[o + 3] - ax, e1y = positions[o + 4] - ay, e1z = positions[o + 5] - az;
      var e2x = positions[o + 6] - ax, e2y = positions[o + 7] - ay, e2z = positions[o + 8] - az;
      var px = dir[1] * e2z - dir[2] * e2y;
      var py = dir[2] * e2x - dir[0] * e2z;
      var pz = dir[0] * e2y - dir[1] * e2x;
      var det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-12) continue;
      var inv = 1 / det;
      var tx = origin[0] - ax, ty = origin[1] - ay, tz = origin[2] - az;
      var u = (tx * px + ty * py + tz * pz) * inv;
      if (u < -1e-9 || u > 1 + 1e-9) continue;
      var qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
      var v = (dir[0] * qx + dir[1] * qy + dir[2] * qz) * inv;
      if (v < -1e-9 || u + v > 1 + 1e-9) continue;
      var dist = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (dist > 0.2 && dist < best) best = dist;
    }
    return best === Infinity ? null : best;
  }

  /* ---------- Tiện ích soup / ma trận / xếp plate ---------- */
  function soupVolume(soup) {
    var v6 = 0;
    for (var i = 0; i < soup.length; i += 9) {
      var ax = soup[i], ay = soup[i + 1], az = soup[i + 2];
      var bx = soup[i + 3], by = soup[i + 4], bz = soup[i + 5];
      var cx = soup[i + 6], cy = soup[i + 7], cz = soup[i + 8];
      v6 += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
    }
    return v6 / 6;
  }
  function soupBBox(soup) {
    var min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (var i = 0; i < soup.length; i += 3)
      for (var k = 0; k < 3; k++) {
        var v = soup[i + k];
        if (v < min[k]) min[k] = v;
        if (v > max[k]) max[k] = v;
      }
    if (min[0] === Infinity) { min = [0, 0, 0]; max = [0, 0, 0]; }
    return { min: min, max: max, dims: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
  }
  function identityMatrix() { return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }
  function translationMatrix(x, y, z) {
    var m = identityMatrix(); m[12] = x; m[13] = y; m[14] = z; return m;
  }
  function multiplyMatrix(a, b) {   /* a * b, column-major */
    var out = new Array(16);
    for (var col = 0; col < 4; col++)
      for (var row = 0; row < 4; row++) {
        var s = 0;
        for (var k = 0; k < 4; k++) s += a[k * 4 + row] * b[col * 4 + k];
        out[col * 4 + row] = s;
      }
    return out;
  }
  function applyMatrix(m, x, y, z) {
    return [
      m[0] * x + m[4] * y + m[8] * z + m[12],
      m[1] * x + m[5] * y + m[9] * z + m[13],
      m[2] * x + m[6] * y + m[10] * z + m[14]
    ];
  }
  function transformSoup(soup, m) {
    var out = new Float32Array(soup.length);
    for (var i = 0; i < soup.length; i += 3) {
      var p = applyMatrix(m, soup[i], soup[i + 1], soup[i + 2]);
      out[i] = p[0]; out[i + 1] = p[1]; out[i + 2] = p[2];
    }
    return out;
  }
  /* Ma trận quay đưa pháp tuyến mặt chiếu về +Z (đáy plug nằm trên bàn in). */
  function rotationToZ(normal) {
    var n = norm(normal);
    var d = clamp(n[2], -1, 1);
    if (d > 0.999999) return identityMatrix();
    if (d < -0.999999) return [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1];
    var axis = norm(cross(n, [0, 0, 1]));
    var angle = Math.acos(d);
    var c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
    var x = axis[0], y = axis[1], z = axis[2];
    /* Rodrigues, viết theo hàng rồi chuyển sang column-major. */
    var r00 = t * x * x + c, r01 = t * x * y - s * z, r02 = t * x * z + s * y;
    var r10 = t * x * y + s * z, r11 = t * y * y + c, r12 = t * y * z - s * x;
    var r20 = t * x * z - s * y, r21 = t * y * z + s * x, r22 = t * z * z + c;
    return [r00, r10, r20, 0, r01, r11, r21, 0, r02, r12, r22, 0, 0, 0, 0, 1];
  }

  /* Xếp các mảnh plug của một màu lên cùng một plate: đáy xuống bàn (z=0),
     các mảnh gom cạnh nhau theo hàng, toàn bộ căn giữa gốc toạ độ. */
  function layoutPlate(fragments, gap) {
    gap = gap == null ? 6 : gap;
    var items = fragments.map(function (frag, idx) {
      var rot = rotationToZ(frag.normal);
      var rotated = transformSoup(frag.soup, rot);
      var bb = soupBBox(rotated);
      return { idx: idx, rot: rot, bb: bb, w: Math.max(bb.dims[0], 0.1), d: Math.max(bb.dims[1], 0.1) };
    });
    var totalArea = items.reduce(function (s, it) { return s + (it.w + gap) * (it.d + gap); }, 0);
    var rowWidth = clamp(Math.sqrt(totalArea) * 1.35, 60, 240);
    items.forEach(function (it) { rowWidth = Math.max(rowWidth, Math.min(it.w, 240)); });
    var order = items.slice().sort(function (a, b) { return b.d - a.d; });
    var x = 0, y = 0, rowDepth = 0, maxX = 0;
    order.forEach(function (it) {
      if (x > 0 && x + it.w > rowWidth) { x = 0; y += rowDepth + gap; rowDepth = 0; }
      it.placeX = x; it.placeY = y;
      x += it.w + gap;
      rowDepth = Math.max(rowDepth, it.d);
      maxX = Math.max(maxX, x - gap);
    });
    var totalDepth = y + rowDepth;
    var matrices = new Array(fragments.length);
    var plateBBox = { min: [-maxX / 2, -totalDepth / 2, 0], max: [maxX / 2, totalDepth / 2, 0] };
    items.forEach(function (it) {
      var tx = it.placeX - maxX / 2 - it.bb.min[0];
      var ty = it.placeY - totalDepth / 2 - it.bb.min[1];
      /* Đáy phẳng: mặt phẳng đáy nằm đúng z=0 trên bàn in (phép quay đưa
         pháp tuyến về +Z nên z sau quay của điểm đáy = dot(p, normal)).
         Đáy khảm / khối kín: điểm thấp nhất chạm bàn. */
      var frag = fragments[it.idx];
      var tz = frag.bottomOffset != null ? -frag.bottomOffset : -it.bb.min[2];
      matrices[it.idx] = multiplyMatrix(translationMatrix(tx, ty, tz), it.rot);
      plateBBox.max[2] = Math.max(plateBBox.max[2], it.bb.max[2] + tz);
      plateBBox.min[2] = Math.min(plateBBox.min[2], it.bb.min[2] + tz);
    });
    plateBBox.dims = [
      plateBBox.max[0] - plateBBox.min[0],
      plateBBox.max[1] - plateBBox.min[1],
      plateBBox.max[2] - plateBBox.min[2]
    ];
    return { matrices: matrices, bbox: plateBBox };
  }

  /* Kiểm tra kín: đếm cạnh sau khi hàn đỉnh theo toạ độ. Dùng cho test
     và để báo cáo trung thực sau khi tách. */
  function manifoldReport(soup) {
    var vertMap = new Map();
    var edgeMap = new Map();
    var V = 0;
    function vid(x, y, z) {
      var key = Math.round(x * 1000) + "," + Math.round(y * 1000) + "," + Math.round(z * 1000);
      var id = vertMap.get(key);
      if (id === undefined) { id = V++; vertMap.set(key, id); }
      return id;
    }
    var triCount = soup.length / 9;
    var ids = new Int32Array(triCount * 3);
    for (var t = 0; t < triCount; t++)
      for (var c = 0; c < 3; c++) {
        var o = t * 9 + c * 3;
        ids[t * 3 + c] = vid(soup[o], soup[o + 1], soup[o + 2]);
      }
    var open = 0, nonManifold = 0;
    var directed = new Map();
    for (var t2 = 0; t2 < triCount; t2++)
      for (var e = 0; e < 3; e++) {
        var a = ids[t2 * 3 + e], b = ids[t2 * 3 + (e + 1) % 3];
        if (a === b) continue;
        var key = a < b ? a * V + b : b * V + a;
        edgeMap.set(key, (edgeMap.get(key) || 0) + 1);
        var dKey = a * V + b;
        directed.set(dKey, (directed.get(dKey) || 0) + 1);
      }
    edgeMap.forEach(function (cnt) {
      if (cnt === 1) open++;
      else if (cnt > 2) nonManifold++;
    });
    var directedMismatches = 0;
    directed.forEach(function (cnt, dKey) {
      var a2 = Math.floor(dKey / V), b2 = dKey % V;
      if ((directed.get(b2 * V + a2) || 0) !== cnt) directedMismatches++;
    });
    return {
      triCount: triCount, openEdges: open, nonManifoldEdges: nonManifold,
      directedMismatches: directedMismatches, volume: soupVolume(soup)
    };
  }

  /* ---------- Mảnh liền nhau trong một tập tam giác ----------
     Dùng để tách các vùng cùng màu rời nhau thành từng vùng riêng:
     hai tam giác cùng vùng khi nối nhau qua cạnh chung (hàn đỉnh). */
  function connectedComponents(positions, triIndices, triArea) {
    var n = triIndices.length;
    if (!n) return [];
    var vertQ = new Int32Array(1 << 15), vertQLen = 0, vertCount = 0;
    var buckets = new Map();
    var cornerVert = new Int32Array(n * 3);
    function vid(x, y, z) {
      var ix = Math.round(x * 1000), iy = Math.round(y * 1000), iz = Math.round(z * 1000);
      var h = (Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791)) >>> 0;
      var bucket = buckets.get(h);
      if (bucket) {
        for (var k = 0; k < bucket.length; k++) {
          var id = bucket[k];
          if (vertQ[id * 3] === ix && vertQ[id * 3 + 1] === iy && vertQ[id * 3 + 2] === iz) return id;
        }
      } else { bucket = []; buckets.set(h, bucket); }
      var nid = vertCount++;
      if (vertQLen + 3 > vertQ.length) {
        var nq = new Int32Array(vertQ.length * 2); nq.set(vertQ); vertQ = nq;
      }
      vertQ[vertQLen++] = ix; vertQ[vertQLen++] = iy; vertQ[vertQLen++] = iz;
      bucket.push(nid);
      return nid;
    }
    for (var t = 0; t < n; t++) {
      var o = triIndices[t] * 9;
      for (var c = 0; c < 3; c++)
        cornerVert[t * 3 + c] = vid(positions[o + c * 3], positions[o + c * 3 + 1], positions[o + c * 3 + 2]);
    }
    var parent = new Int32Array(n);
    for (var p = 0; p < n; p++) parent[p] = p;
    function find(x) { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; }
    function union(a, b) { a = find(a); b = find(b); if (a !== b) parent[b] = a; }
    var edgeFirst = new Map();
    for (var t2 = 0; t2 < n; t2++) {
      for (var e = 0; e < 3; e++) {
        var va = cornerVert[t2 * 3 + e], vb = cornerVert[t2 * 3 + (e + 1) % 3];
        if (va === vb) continue;
        var key = va < vb ? va * vertCount + vb : vb * vertCount + va;
        var first = edgeFirst.get(key);
        if (first === undefined) edgeFirst.set(key, t2);
        else union(first, t2);
      }
    }
    var byRoot = new Map();
    for (var t3 = 0; t3 < n; t3++) {
      var root = find(t3);
      if (!byRoot.has(root)) byRoot.set(root, []);
      byRoot.get(root).push(triIndices[t3]);
    }
    var comps = Array.from(byRoot.values());
    comps.sort(function (a, b) {
      if (triArea) {
        var areaA = 0, areaB = 0;
        a.forEach(function (ti) { areaA += triArea[ti]; });
        b.forEach(function (ti) { areaB += triArea[ti]; });
        return areaB - areaA;
      }
      return b.length - a.length;
    });
    return comps;
  }


  return {
    prepare: prepare, connectedComponents: connectedComponents,
    triangulatePolygon: triangulatePolygon, plan: plan, preview: preview, generate: generate,
    pointInPolygon: pointInPolygon,
    rayThickness: rayThickness, soupVolume: soupVolume, soupBBox: soupBBox,
    transformSoup: transformSoup, layoutPlate: layoutPlate,
    identityMatrix: identityMatrix, translationMatrix: translationMatrix,
    multiplyMatrix: multiplyMatrix,
    manifoldReport: manifoldReport
  };
})();

if (typeof module !== "undefined" && module.exports) module.exports = SplitEngine;
