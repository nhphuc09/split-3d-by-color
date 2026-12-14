"use strict";
/* ============================================================
   Engine tô màu cơ bản cho model chưa có màu (kiểu Bambu Studio):
   - Topology: hàn đỉnh, tam giác kề qua cạnh, pháp tuyến, trọng tâm.
   - BVH (Morton + radix sort) để raycast / quét cọ / dải chiều cao
     nhanh cả với model gần 1 triệu tam giác.
   - 4 phương pháp: Tô thông minh (lan theo góc cạnh), Cọ (quét theo
     bán kính + góc cạnh), Tô vùng (vùng cùng màu liền nhau + tỉa
     mảng nhỏ bên trong), Dải chiều cao (mọi tam giác trong dải Z).
   File thuần hình học, không phụ thuộc DOM / Three.js.
   ============================================================ */
var PaintEngine = (function () {

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  /* ---------- Topology ---------- */
  function buildTopology(positions, triCount) {
    var n = triCount;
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
    var normals = new Float32Array(n * 3);
    var centroids = new Float32Array(n * 3);
    var areas = new Float32Array(n);
    var triRadius = new Float32Array(n);
    for (var t = 0; t < n; t++) {
      var o = t * 9;
      for (var c = 0; c < 3; c++)
        cornerVert[t * 3 + c] = vid(positions[o + c * 3], positions[o + c * 3 + 1], positions[o + c * 3 + 2]);
      var ax = positions[o], ay = positions[o + 1], az = positions[o + 2];
      var bx = positions[o + 3], by = positions[o + 4], bz = positions[o + 5];
      var cx = positions[o + 6], cy = positions[o + 7], cz = positions[o + 8];
      var ux = bx - ax, uy = by - ay, uz = bz - az;
      var vx = cx - ax, vy = cy - ay, vz = cz - az;
      var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      var len = Math.sqrt(nx * nx + ny * ny + nz * nz);
      areas[t] = len / 2;
      if (len > 1e-12) { nx /= len; ny /= len; nz /= len; }
      normals[t * 3] = nx; normals[t * 3 + 1] = ny; normals[t * 3 + 2] = nz;
      var gx = (ax + bx + cx) / 3, gy = (ay + by + cy) / 3, gz = (az + bz + cz) / 3;
      centroids[t * 3] = gx; centroids[t * 3 + 1] = gy; centroids[t * 3 + 2] = gz;
      triRadius[t] = Math.max(
        Math.hypot(ax - gx, ay - gy, az - gz),
        Math.hypot(bx - gx, by - gy, bz - gz),
        Math.hypot(cx - gx, cy - gy, cz - gz));
    }
    var neighbors = new Int32Array(n * 3);
    neighbors.fill(-1);
    var edgeFirst = new Map();   /* khoá cạnh -> tri*3+slot của tam giác đầu */
    for (var t2 = 0; t2 < n; t2++) {
      for (var e = 0; e < 3; e++) {
        var va = cornerVert[t2 * 3 + e], vb = cornerVert[t2 * 3 + (e + 1) % 3];
        if (va === vb) continue;
        var key = va < vb ? va * vertCount + vb : vb * vertCount + va;
        var first = edgeFirst.get(key);
        if (first === undefined) {
          edgeFirst.set(key, t2 * 3 + e);
        } else {
          var firstTri = Math.floor(first / 3), firstSlot = first % 3;
          if (neighbors[t2 * 3 + e] < 0) neighbors[t2 * 3 + e] = firstTri;
          if (neighbors[firstTri * 3 + firstSlot] < 0)
            neighbors[firstTri * 3 + firstSlot] = t2;
        }
      }
    }
    return {
      triCount: n, vertCount: vertCount, cornerVert: cornerVert,
      neighbors: neighbors, normals: normals, centroids: centroids,
      areas: areas, triRadius: triRadius,
      _stamp: new Int32Array(n), _stampCur: 0
    };
  }

  /* BFS lan qua cạnh kề; accept(fromTri, toTri) quyết định có lan sang. */
  function flood(topo, seed, accept, maxTris) {
    var stamp = ++topo._stampCur;
    if (stamp >= 2147483000) { topo._stamp.fill(0); topo._stampCur = stamp = 1; }
    var out = [];
    var stack = [seed];
    topo._stamp[seed] = stamp;
    while (stack.length) {
      var t = stack.pop();
      out.push(t);
      if (maxTris && out.length > maxTris) break;
      for (var e = 0; e < 3; e++) {
        var nb = topo.neighbors[t * 3 + e];
        if (nb < 0 || topo._stamp[nb] === stamp) continue;
        if (!accept(t, nb)) continue;
        topo._stamp[nb] = stamp;
        stack.push(nb);
      }
    }
    return out;
  }
  function angleCos(topo, a, b) {
    return topo.normals[a * 3] * topo.normals[b * 3] +
           topo.normals[a * 3 + 1] * topo.normals[b * 3 + 1] +
           topo.normals[a * 3 + 2] * topo.normals[b * 3 + 2];
  }

  /* Tô thông minh: lan từ điểm bấm, dừng ở mép sắc hơn góc cạnh. */
  function smartRegion(topo, seed, edgeAngleDeg) {
    var cosMin = Math.cos(clamp(edgeAngleDeg, 0, 180) * Math.PI / 180) - 1e-9;
    return flood(topo, seed, function (from, to) {
      return angleCos(topo, from, to) >= cosMin;
    });
  }

  /* Tô vùng: vùng cùng màu liền nhau chứa điểm bấm, cộng các mảng nhỏ
     nằm lọt bên trong vùng (diện tích <= trimPct% diện tích vùng). */
  function fillRegion(topo, triColor, seed, trimPct) {
    var seedColor = triColor[seed];
    var region = flood(topo, seed, function (from, to) {
      return triColor[to] === seedColor;
    });
    if (!trimPct || trimPct <= 0) return region;
    var inRegion = new Set(region);
    var regionArea = 0;
    region.forEach(function (t) { regionArea += topo.areas[t]; });
    var trimLimit = regionArea * trimPct / 100;
    if (trimLimit <= 0) return region;
    var visitedIsland = new Set();
    var extra = [];
    region.forEach(function (t) {
      for (var e = 0; e < 3; e++) {
        var nb = topo.neighbors[t * 3 + e];
        if (nb < 0 || inRegion.has(nb) || visitedIsland.has(nb)) continue;
        /* Lan mảng kề này nhưng dừng sớm nếu diện tích vượt ngưỡng tỉa
           (mảng bao quanh lớn sẽ bị loại ngay, không quét cả model). */
        var islandColor = triColor[nb];
        var island = [];
        var islandArea = 0, enclosed = true, tooBig = false;
        var stack = [nb];
        var seen = new Set([nb]);
        while (stack.length) {
          var cur = stack.pop();
          island.push(cur);
          islandArea += topo.areas[cur];
          if (islandArea > trimLimit || island.length > 200000) { tooBig = true; break; }
          for (var e2 = 0; e2 < 3; e2++) {
            var n2 = topo.neighbors[cur * 3 + e2];
            if (n2 < 0 || seen.has(n2)) continue;
            if (triColor[n2] === islandColor) { seen.add(n2); stack.push(n2); }
            else if (!inRegion.has(n2)) enclosed = false;
          }
        }
        island.forEach(function (x) { visitedIsland.add(x); });
        if (!tooBig && enclosed && islandArea <= trimLimit)
          island.forEach(function (x) { extra.push(x); });
      }
    });
    return region.concat(extra);
  }

  /* Cọ: tam giác trong bán kính cọ, lan qua cạnh kề và dừng ở mép sắc. */
  function brushRegion(topo, seed, center, radius, edgeAngleDeg) {
    var cosMin = Math.cos(clamp(edgeAngleDeg, 0, 180) * Math.PI / 180) - 1e-9;
    function within(t) {
      var dx = topo.centroids[t * 3] - center[0];
      var dy = topo.centroids[t * 3 + 1] - center[1];
      var dz = topo.centroids[t * 3 + 2] - center[2];
      var reach = radius + topo.triRadius[t] * 0.6;
      return dx * dx + dy * dy + dz * dz <= reach * reach;
    }
    return flood(topo, seed, function (from, to) {
      return within(to) && angleCos(topo, from, to) >= cosMin;
    });
  }

  /* ---------- BVH ---------- */
  function part1by2(x) {
    x &= 0x3ff;
    x = (x | (x << 16)) & 0xff0000ff;
    x = (x | (x << 8)) & 0x0300f00f;
    x = (x | (x << 4)) & 0x030c30c3;
    x = (x | (x << 2)) & 0x09249249;
    return x;
  }
  function buildBVH(topo) {
    var n = topo.triCount;
    var centroids = topo.centroids;
    var min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (var t = 0; t < n; t++)
      for (var k = 0; k < 3; k++) {
        var v = centroids[t * 3 + k];
        if (v < min[k]) min[k] = v;
        if (v > max[k]) max[k] = v;
      }
    var codes = new Uint32Array(n);
    var order = new Uint32Array(n);
    for (var t2 = 0; t2 < n; t2++) {
      order[t2] = t2;
      var q = [0, 0, 0];
      for (var k2 = 0; k2 < 3; k2++) {
        var span = max[k2] - min[k2];
        q[k2] = span > 0 ? clamp(Math.floor((centroids[t2 * 3 + k2] - min[k2]) / span * 1023), 0, 1023) : 0;
      }
      codes[t2] = (part1by2(q[0]) << 2) | (part1by2(q[1]) << 1) | part1by2(q[2]);
    }
    /* Radix sort chỉ số theo mã Morton (3 lượt 10 bit). */
    var tmp = new Uint32Array(n);
    for (var pass = 0; pass < 3; pass++) {
      var shift = pass * 10;
      var counts = new Uint32Array(1024);
      for (var i = 0; i < n; i++) counts[(codes[order[i]] >> shift) & 1023]++;
      var sum = 0;
      for (var b = 0; b < 1024; b++) { var c0 = counts[b]; counts[b] = sum; sum += c0; }
      for (var i2 = 0; i2 < n; i2++) {
        var idx = order[i2];
        tmp[counts[(codes[idx] >> shift) & 1023]++] = idx;
      }
      var swap = order; order = tmp; tmp = swap;
    }
    var nodes = [];
    function build(start, end) {
      var nodeIdx = nodes.length;
      nodes.push(null);
      if (end - start <= 16) {
        var lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
        for (var i = start; i < end; i++) {
          var ti = order[i], r = topo.triRadius[ti];
          for (var k = 0; k < 3; k++) {
            var cv = centroids[ti * 3 + k];
            if (cv - r < lo[k]) lo[k] = cv - r;
            if (cv + r > hi[k]) hi[k] = cv + r;
          }
        }
        nodes[nodeIdx] = { lo: lo, hi: hi, start: start, end: end, left: -1, right: -1 };
        return nodeIdx;
      }
      var mid = (start + end) >> 1;
      var left = build(start, mid);
      var right = build(mid, end);
      var L = nodes[left], R = nodes[right];
      nodes[nodeIdx] = {
        lo: [Math.min(L.lo[0], R.lo[0]), Math.min(L.lo[1], R.lo[1]), Math.min(L.lo[2], R.lo[2])],
        hi: [Math.max(L.hi[0], R.hi[0]), Math.max(L.hi[1], R.hi[1]), Math.max(L.hi[2], R.hi[2])],
        start: start, end: end, left: left, right: right
      };
      return nodeIdx;
    }
    var root = n ? build(0, n) : -1;
    return { nodes: nodes, order: order, root: root };
  }
  function rayHitNode(node, origin, invDir) {
    var tmin = 0, tmax = Infinity;
    for (var k = 0; k < 3; k++) {
      var t1 = (node.lo[k] - origin[k]) * invDir[k];
      var t2 = (node.hi[k] - origin[k]) * invDir[k];
      if (t1 > t2) { var tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return -1;
    }
    return tmin;
  }
  /* Raycast nhanh nhất: trả {tri, t} gần nhất thoả filter (nếu có). */
  function raycast(bvh, positions, origin, dir, filter) {
    if (!bvh || bvh.root < 0) return null;
    var invDir = [1 / dir[0], 1 / dir[1], 1 / dir[2]];
    var bestT = Infinity, bestTri = -1;
    var stack = [bvh.root];
    while (stack.length) {
      var node = bvh.nodes[stack.pop()];
      var tNode = rayHitNode(node, origin, invDir);
      if (tNode < 0 || tNode > bestT) continue;
      if (node.left >= 0) { stack.push(node.left, node.right); continue; }
      for (var i = node.start; i < node.end; i++) {
        var ti = bvh.order[i];
        if (filter && !filter(ti)) continue;
        var o = ti * 9;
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
        if (dist > 1e-6 && dist < bestT) { bestT = dist; bestTri = ti; }
      }
    }
    return bestTri < 0 ? null : { tri: bestTri, t: bestT };
  }
  /* Mọi tam giác có trọng tâm trong dải [lo, hi] theo trục axis (0/1/2). */
  function slabRegion(bvh, topo, axis, lo, hi) {
    var out = [];
    if (!bvh || bvh.root < 0) return out;
    var stack = [bvh.root];
    while (stack.length) {
      var node = bvh.nodes[stack.pop()];
      if (node.hi[axis] < lo || node.lo[axis] > hi) continue;
      if (node.left >= 0) { stack.push(node.left, node.right); continue; }
      for (var i = node.start; i < node.end; i++) {
        var ti = bvh.order[i];
        var c = topo.centroids[ti * 3 + axis];
        if (c >= lo && c <= hi) out.push(ti);
      }
    }
    return out;
  }

  return {
    buildTopology: buildTopology, buildBVH: buildBVH, raycast: raycast,
    smartRegion: smartRegion, fillRegion: fillRegion,
    brushRegion: brushRegion, slabRegion: slabRegion, flood: flood
  };
})();

if (typeof module !== "undefined" && module.exports) module.exports = PaintEngine;
