/* -*- coding: utf-8 -*-
 * Công cụ kiểm tra file DXF chạy trực tiếp trên trình duyệt — AI CHECK FILE CNC
 * Không tải tệp lên máy chủ. Dùng thư viện dxf-parser@1.1.2 (window.DxfParser).
 */
(function (global) {
  'use strict';

  var INSUNITS_MAP = {
    0: { code: 'unitless', label: 'Chưa khai báo ($INSUNITS = 0)', short: 'Chưa rõ', toMm: null },
    1: { code: 'in', label: 'Inch ($INSUNITS = 1)', short: 'inch', toMm: 25.4 },
    2: { code: 'ft', label: 'Feet ($INSUNITS = 2)', short: 'feet', toMm: 304.8 },
    3: { code: 'mi', label: 'Dặm ($INSUNITS = 3)', short: 'dặm', toMm: 1609344 },
    4: { code: 'mm', label: 'Milimét ($INSUNITS = 4)', short: 'mm', toMm: 1 },
    5: { code: 'cm', label: 'Xentimét ($INSUNITS = 5)', short: 'cm', toMm: 10 },
    6: { code: 'm', label: 'Mét ($INSUNITS = 6)', short: 'm', toMm: 1000 },
    7: { code: 'km', label: 'Kilômét ($INSUNITS = 7)', short: 'km', toMm: 1e6 },
    8: { code: 'uin', label: 'Microinch ($INSUNITS = 8)', short: 'µin', toMm: 25.4e-6 },
    9: { code: 'mil', label: 'Mil ($INSUNITS = 9)', short: 'mil', toMm: 0.0254 },
    10: { code: 'yd', label: 'Yard ($INSUNITS = 10)', short: 'yard', toMm: 914.4 },
    14: { code: 'dm', label: 'Đềximét ($INSUNITS = 14)', short: 'dm', toMm: 100 }
  };

  var UNIT_OVERRIDES = {
    mm: { short: 'mm', label: 'Milimét (chọn thủ công)', toMm: 1 },
    cm: { short: 'cm', label: 'Xentimét (chọn thủ công)', toMm: 10 },
    m: { short: 'm', label: 'Mét (chọn thủ công)', toMm: 1000 },
    in: { short: 'inch', label: 'Inch (chọn thủ công)', toMm: 25.4 }
  };

  var ACADVER_MAP = {
    AC1009: 'R12',
    AC1012: 'R13',
    AC1014: 'R14',
    AC1015: '2000',
    AC1018: '2004',
    AC1021: '2007',
    AC1024: '2010',
    AC1027: '2013',
    AC1032: '2018+'
  };

  var SMALL_PART_THRESHOLD_M2 = 0.05; // 50,000 mm²
  var TOL_MM = 0.05; // 0.05 mm tolerance for endpoint matching & duplicate detection

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtNum(n, dec) {
    if (!isFinite(n)) return '—';
    var d = typeof dec === 'number' ? dec : 1;
    return Number(n).toLocaleString('vi-VN', {
      minimumFractionDigits: d,
      maximumFractionDigits: d
    });
  }

  function fmtInt(n) {
    return Number(n || 0).toLocaleString('vi-VN');
  }

  function dist2D(a, b) {
    var dx = a.x - b.x;
    var dy = a.y - b.y;
    return Math.sqrt(dx * dx + dy * dy);
  }

  function normAngle(a) {
    var twoPi = Math.PI * 2;
    var r = a % twoPi;
    return r < 0 ? r + twoPi : r;
  }

  // Phân loại layer theo quy ước xưởng CNC / ABF / DXF TO NC PLUS
  function classifyLayer(name, allLayerNames) {
    var raw = String(name || '0').trim();
    var u = raw.toUpperCase();

    var hasNewCut = allLayerNames.some(function (n) {
      var nu = String(n || '').toUpperCase();
      return (
        nu === '_ABF_CUT_CHONG_VANG' ||
        nu === '_ABF_CUT_CHONG_VANG_X2' ||
        nu === 'NEW_ABF_CUTTING_LINES'
      );
    });

    if (
      /^(_ABF_SHEET_MATERIAL|_ABF_SHEET_ID|_ABF_MARK_|STT($|[-_])|DIEM[-_]?XUONG[-_]?DAO|ABF_LABEL|ABF_TEXT|DEFPOINTS|TEXT|LABEL|GHI_CHU|CHU|DIM|KICH_THUOC)/i.test(u)
    ) {
      return { role: 'annotation', label: 'Nhãn / Ký hiệu' };
    }

    if (/^(_ABF_SHEET_BORDER|SHEET_BORDER|KHUNG_VAN|KHO_VAN|BORDER)$/i.test(u)) {
      return { role: 'border', label: 'Khổ ván' };
    }

    if (hasNewCut && (u === 'OLD_ABF_CUTTING_LINES' || u === 'DXF2GCODE_SMALL')) {
      return { role: 'reference', label: 'Tham khảo / Gốc cũ' };
    }

    if (/^ABF_PROFILE_ON/i.test(u)) {
      return { role: 'centerline', label: 'Rãnh / Chạy tâm dao' };
    }

    if (
      /^(ABF_D\d+|ABF_DSIDE|ABF_GROOVE|ABF_POCKET|ABF_PROFILE_IN|ABF_NGAMCHO|DRILL|KHOAN|RANH|GROOVE|POCKET|CAM|CHOT)/i.test(u)
    ) {
      return { role: 'aux', label: 'Lỗ khoan / Rãnh / Hốc' };
    }

    if (
      /^(_ABF_CUTTING_LINES|_ABF_CUT_CHONG_VANG|_ABF_CUT_CHONG_VANG_X2|NEW_ABF_CUTTING_LINES|OLD_ABF_CUTTING_LINES|DXF2GCODE_SMALL|_ABF_PART_BORDER|CUTR\d+|CUT($|[-_])|OUTLINE|CONTOUR|PROFILE_OUT|CAT($|[-_]))/i.test(u)
    ) {
      return { role: 'cut', label: 'Đường cắt chi tiết' };
    }

    return { role: 'general', label: 'Hình học chung' };
  }

  // Biến đổi tọa độ khi bung INSERT block
  function transformPoint(pt, tf) {
    if (!tf) return { x: pt.x, y: pt.y };
    var sx = pt.x * tf.sx;
    var sy = pt.y * tf.sy;
    var rx = sx * tf.cos - sy * tf.sin;
    var ry = sx * tf.sin + sy * tf.cos;
    return { x: rx + tf.tx, y: ry + tf.ty };
  }

  function flattenEntities(dxf) {
    var out = [];
    var blocks = (dxf && dxf.blocks) || {};

    function visit(list, parentLayer, tf, depth) {
      if (!Array.isArray(list) || depth > 8) return;
      for (var i = 0; i < list.length; i++) {
        var e = list[i];
        if (!e || !e.type) continue;
        var lyr = e.layer && e.layer !== '0' ? e.layer : parentLayer || e.layer || '0';
        if (e.type === 'INSERT' && e.name && blocks[e.name]) {
          var blk = blocks[e.name];
          var pos = e.position || { x: 0, y: 0 };
          var rot = ((e.rotation || 0) * Math.PI) / 180;
          var sx = e.xScale != null ? e.xScale : 1;
          var sy = e.yScale != null ? e.yScale : 1;
          var base = blk.position || { x: 0, y: 0 };
          var c = Math.cos(rot);
          var s = Math.sin(rot);
          // Compose transform
          var localTf = {
            sx: sx,
            sy: sy,
            cos: c,
            sin: s,
            tx: pos.x - (base.x * sx * c - base.y * sy * s),
            ty: pos.y - (base.x * sx * s + base.y * sy * c)
          };
          var combined = tf
            ? {
                sx: tf.sx * localTf.sx,
                sy: tf.sy * localTf.sy,
                cos: tf.cos * localTf.cos - tf.sin * localTf.sin,
                sin: tf.sin * localTf.cos + tf.cos * localTf.sin,
                tx: transformPoint({ x: localTf.tx, y: localTf.ty }, tf).x,
                ty: transformPoint({ x: localTf.tx, y: localTf.ty }, tf).y
              }
            : localTf;
          visit(blk.entities || [], lyr, combined, depth + 1);
          continue;
        }
        out.push({ raw: e, layer: lyr, tf: tf });
      }
    }

    visit((dxf && dxf.entities) || [], '', null, 0);
    return out;
  }

  // Nội suy cung tròn từ 2 đỉnh + bulge DXF thành danh sách điểm
  function sampleBulge(p1, p2, bulge) {
    var dx = p2.x - p1.x;
    var dy = p2.y - p1.y;
    var chord = Math.sqrt(dx * dx + dy * dy);
    if (chord < 1e-9 || !bulge || Math.abs(bulge) < 1e-7) {
      return [p1, p2];
    }
    var theta = 4 * Math.atan(bulge);
    var absSin = Math.abs(Math.sin(theta / 2));
    if (absSin < 1e-9) return [p1, p2];
    var radius = chord / (2 * absSin);
    var midX = (p1.x + p2.x) / 2;
    var midY = (p1.y + p2.y) / 2;
    // Khoảng cách có dấu từ trung điểm dây cung tới tâm cung
    var h = (chord / 2) * ((1 - bulge * bulge) / (2 * bulge));
    // Pháp tuyến trái của vector p1->p2 là (-dy/chord, dx/chord)
    var nx = -dy / chord;
    var ny = dx / chord;
    var cx = midX + nx * h;
    var cy = midY + ny * h;
    var startAngle = Math.atan2(p1.y - cy, p1.x - cx);
    var steps = Math.max(8, Math.min(64, Math.ceil(Math.abs(theta) / (Math.PI / 18))));
    var pts = [p1];
    for (var k = 1; k < steps; k++) {
      var ang = startAngle + (theta * k) / steps;
      pts.push({ x: cx + radius * Math.cos(ang), y: cy + radius * Math.sin(ang) });
    }
    pts.push(p2);
    return pts;
  }

  // Tính diện tích có dấu và chu vi của polyline kín có hỗ trợ bulge
  function polyMetrics(verts, closed) {
    var n = verts.length;
    if (n < 2) return { area: 0, length: 0, sampled: verts.slice() };
    var segCount = closed ? n : n - 1;
    var shoelace = 0;
    var bulgeArea = 0;
    var totalLen = 0;
    var sampled = [];

    for (var i = 0; i < segCount; i++) {
      var p1 = verts[i];
      var p2 = verts[(i + 1) % n];
      var b = p1.bulge || 0;
      var dx = p2.x - p1.x;
      var dy = p2.y - p1.y;
      var chord = Math.sqrt(dx * dx + dy * dy);

      if (closed) {
        shoelace += p1.x * p2.y - p2.x * p1.y;
      }
      if (Math.abs(b) > 1e-7 && chord > 1e-9) {
        var theta = 4 * Math.atan(b);
        var radius = chord / (2 * Math.abs(Math.sin(theta / 2)));
        totalLen += radius * Math.abs(theta);
        if (closed) {
          bulgeArea += 0.5 * radius * radius * (theta - Math.sin(theta));
        }
        var arcPts = sampleBulge(p1, p2, b);
        for (var k = 0; k < arcPts.length - 1; k++) sampled.push(arcPts[k]);
      } else {
        totalLen += chord;
        sampled.push(p1);
      }
    }
    if (!closed) {
      sampled.push(verts[n - 1]);
    } else if (sampled.length > 0) {
      sampled.push(sampled[0]);
    }

    var signedArea = closed ? 0.5 * shoelace + bulgeArea : 0;
    return { area: Math.abs(signedArea), length: totalLen, sampled: sampled };
  }

  function bboxOfPoints(pts) {
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i];
      if (!isFinite(p.x) || !isFinite(p.y)) continue;
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    if (!isFinite(minX)) return null;
    return { minX: minX, minY: minY, maxX: maxX, maxY: maxY };
  }

  function mergeBbox(a, b) {
    if (!b) return a;
    if (!a) return { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY };
    return {
      minX: Math.min(a.minX, b.minX),
      minY: Math.min(a.minY, b.minY),
      maxX: Math.max(a.maxX, b.maxX),
      maxY: Math.max(a.maxY, b.maxY)
    };
  }

  function cleanPolylineVertices(rawVerts, tf, flipBulge) {
    var pts = [];
    for (var i = 0; i < rawVerts.length; i++) {
      var v = rawVerts[i];
      if (!v || !isFinite(v.x) || !isFinite(v.y)) continue;
      var tp = transformPoint(v, tf);
      var b = v.bulge || 0;
      if (flipBulge) b = -b;
      if (pts.length > 0 && dist2D(pts[pts.length - 1], tp) < 1e-5) {
        // Nếu đỉnh trùng liền trước mà đỉnh sau có bulge, giữ bulge mới
        if (Math.abs(b) > 1e-7) pts[pts.length - 1].bulge = b;
        continue;
      }
      pts.push({ x: tp.x, y: tp.y, bulge: b });
    }
    return pts;
  }

  // Rút gọn các đỉnh thẳng hàng (bulge = 0) để so sánh trùng hình học chính xác hơn
  function simplifyCollinear(verts, closed, tol) {
    var n = verts.length;
    if (n < 3) return verts.slice();
    var out = [];
    for (var i = 0; i < n; i++) {
      if (!closed && (i === 0 || i === n - 1)) {
        out.push(verts[i]);
        continue;
      }
      var prev = verts[(i - 1 + n) % n];
      var cur = verts[i];
      var next = verts[(i + 1) % n];
      if (Math.abs(prev.bulge || 0) > 1e-5 || Math.abs(cur.bulge || 0) > 1e-5) {
        out.push(cur);
        continue;
      }
      var vx1 = cur.x - prev.x;
      var vy1 = cur.y - prev.y;
      var vx2 = next.x - cur.x;
      var vy2 = next.y - cur.y;
      var l1 = Math.sqrt(vx1 * vx1 + vy1 * vy1);
      var l2 = Math.sqrt(vx2 * vx2 + vy2 * vy2);
      if (l1 < 1e-6 || l2 < 1e-6) continue;
      var cross = Math.abs(vx1 * vy2 - vy1 * vx2) / (l1 * l2);
      var dot = (vx1 * vx2 + vy1 * vy2) / (l1 * l2);
      // Nếu góc gần 0 độ (cùng chiều thẳng hàng) và độ lệch vuông góc < tol
      var perpDist = Math.abs((next.y - prev.y) * cur.x - (next.x - prev.x) * cur.y + next.x * prev.y - next.y * prev.x) /
        Math.max(1e-9, dist2D(prev, next));
      if (dot > 0.9999 && cross < 1e-3 && perpDist <= tol) {
        continue;
      }
      out.push(cur);
    }
    return out.length >= (closed ? 3 : 2) ? out : verts.slice();
  }

  function entitiesMatchGeometry(a, b, tol) {
    if (!a.bbox || !b.bbox) return false;
    if (
      Math.abs(a.bbox.minX - b.bbox.minX) > tol ||
      Math.abs(a.bbox.minY - b.bbox.minY) > tol ||
      Math.abs(a.bbox.maxX - b.bbox.maxX) > tol ||
      Math.abs(a.bbox.maxY - b.bbox.maxY) > tol
    ) {
      return false;
    }

    if (a.geomKind === 'circle' && b.geomKind === 'circle') {
      return dist2D(a.center, b.center) <= tol && Math.abs(a.radius - b.radius) <= tol;
    }

    if (a.geomKind === 'arc' && b.geomKind === 'arc') {
      return (
        dist2D(a.center, b.center) <= tol &&
        Math.abs(a.radius - b.radius) <= tol &&
        ((dist2D(a.startPt, b.startPt) <= tol && dist2D(a.endPt, b.endPt) <= tol) ||
          (dist2D(a.startPt, b.endPt) <= tol && dist2D(a.endPt, b.startPt) <= tol)) &&
        dist2D(a.midPt, b.midPt) <= tol * 2
      );
    }

    if (a.geomKind === 'ellipse' && b.geomKind === 'ellipse') {
      return (
        dist2D(a.center, b.center) <= tol &&
        Math.abs(a.rx - b.rx) <= tol &&
        Math.abs(a.ry - b.ry) <= tol &&
        a.closed === b.closed
      );
    }

    if (a.geomKind === 'poly' && b.geomKind === 'poly') {
      if (a.closed !== b.closed) return false;
      var va = a.simpleVerts;
      var vb = b.simpleVerts;
      if (va.length !== vb.length || va.length < 2) return false;
      var n = va.length;

      if (!a.closed) {
        // So sánh xuôi
        var fwd = true;
        for (var i = 0; i < n; i++) {
          if (dist2D(va[i], vb[i]) > tol || (i < n - 1 && Math.abs((va[i].bulge || 0) - (vb[i].bulge || 0)) > 0.02)) {
            fwd = false;
            break;
          }
        }
        if (fwd) return true;
        // So sánh ngược
        var rev = true;
        for (var j = 0; j < n; j++) {
          var oj = n - 1 - j;
          if (dist2D(va[j], vb[oj]) > tol) {
            rev = false;
            break;
          }
          if (j < n - 1) {
            var ba = va[j].bulge || 0;
            var bb = -(vb[oj - 1].bulge || 0);
            if (Math.abs(ba - bb) > 0.02) {
              rev = false;
              break;
            }
          }
        }
        return rev;
      } else {
        // Polyline khép kín: thử mọi điểm bắt đầu khớp đỉnh va[0], cả hai chiều
        for (var s = 0; s < n; s++) {
          if (dist2D(va[0], vb[s]) > tol) continue;
          var okFwd = true;
          for (var k = 0; k < n; k++) {
            var idx = (s + k) % n;
            if (
              dist2D(va[k], vb[idx]) > tol ||
              Math.abs((va[k].bulge || 0) - (vb[idx].bulge || 0)) > 0.02
            ) {
              okFwd = false;
              break;
            }
          }
          if (okFwd) return true;

          var okRev = true;
          for (var m = 0; m < n; m++) {
            var rIdx = (s - m + n) % n;
            var prevRIdx = (rIdx - 1 + n) % n;
            if (
              dist2D(va[m], vb[rIdx]) > tol ||
              Math.abs((va[m].bulge || 0) + (vb[prevRIdx].bulge || 0)) > 0.02
            ) {
              okRev = false;
              break;
            }
          }
          if (okRev) return true;
        }
        return false;
      }
    }

    return false;
  }

  // Nối các đoạn LINE / ARC / polyline hở đầu-cuối trên cùng layer để nhận biết biên dạng khép kín từ đoạn rời
  function chainOpenCurves(openItems, tol) {
    if (!openItems.length) return { closedLoops: [], openChains: [] };

    // Gom theo layer
    var byLayer = {};
    for (var i = 0; i < openItems.length; i++) {
      var it = openItems[i];
      if (!byLayer[it.layer]) byLayer[it.layer] = [];
      byLayer[it.layer].push(it);
    }

    var closedLoops = [];
    var openChains = [];

    Object.keys(byLayer).forEach(function (lyr) {
      var segs = byLayer[lyr];
      // Đánh dấu những đoạn có thể nối (LINE, ARC, open poly)
      var used = new Array(segs.length);
      var cellSize = Math.max(tol * 2, 1e-3);
      var grid = {};

      function keyOf(ix, iy) {
        return ix + ',' + iy;
      }
      function addEndpoint(pt, segIdx, endIdx) {
        var ix = Math.floor(pt.x / cellSize);
        var iy = Math.floor(pt.y / cellSize);
        var k = keyOf(ix, iy);
        if (!grid[k]) grid[k] = [];
        grid[k].push({ segIdx: segIdx, endIdx: endIdx, pt: pt });
      }
      function findNeighbors(pt, excludeSeg) {
        var ix = Math.floor(pt.x / cellSize);
        var iy = Math.floor(pt.y / cellSize);
        var found = [];
        for (var dx = -1; dx <= 1; dx++) {
          for (var dy = -1; dy <= 1; dy++) {
            var bucket = grid[keyOf(ix + dx, iy + dy)];
            if (!bucket) continue;
            for (var b = 0; b < bucket.length; b++) {
              var cand = bucket[b];
              if (cand.segIdx === excludeSeg || used[cand.segIdx]) continue;
              if (dist2D(pt, cand.pt) <= tol) found.push(cand);
            }
          }
        }
        return found;
      }

      for (var s = 0; s < segs.length; s++) {
        if (!segs[s].startPt || !segs[s].endPt) continue;
        addEndpoint(segs[s].startPt, s, 0);
        addEndpoint(segs[s].endPt, s, 1);
      }

      function clonePts(arr, reverse) {
        var out = [];
        if (!reverse) {
          for (var k = 0; k < arr.length; k++) out.push({ x: arr[k].x, y: arr[k].y });
        } else {
          for (var r = arr.length - 1; r >= 0; r--) out.push({ x: arr[r].x, y: arr[r].y });
        }
        return out;
      }

      for (var i2 = 0; i2 < segs.length; i2++) {
        if (used[i2]) continue;
        var seed = segs[i2];
        used[i2] = true;
        var chainSegs = [seed];
        var pts = clonePts(seed.sampled, false);

        // Nối mở rộng về phía cuối
        var guard = 0;
        while (guard++ < segs.length + 2) {
          var tail = pts[pts.length - 1];
          var head = pts[0];
          if (chainSegs.length >= 2 && dist2D(head, tail) <= tol) break;
          var nbs = findNeighbors(tail, -1);
          if (nbs.length !== 1) break;
          var nb = nbs[0];
          used[nb.segIdx] = true;
          var nextSeg = segs[nb.segIdx];
          chainSegs.push(nextSeg);
          var addPts = clonePts(nextSeg.sampled, nb.endIdx === 1);
          for (var p = 1; p < addPts.length; p++) pts.push(addPts[p]);
        }

        // Nếu chưa khép kín, thử nối mở rộng về phía đầu
        guard = 0;
        while (guard++ < segs.length + 2) {
          var head2 = pts[0];
          var tail2 = pts[pts.length - 1];
          if (chainSegs.length >= 2 && dist2D(head2, tail2) <= tol) break;
          var nbs2 = findNeighbors(head2, -1);
          if (nbs2.length !== 1) break;
          var nb2 = nbs2[0];
          used[nb2.segIdx] = true;
          var prevSeg = segs[nb2.segIdx];
          chainSegs.unshift(prevSeg);
          var prePts = clonePts(prevSeg.sampled, nb2.endIdx === 0);
          prePts.pop();
          pts = prePts.concat(pts);
        }

        var closed = chainSegs.length >= 2 && pts.length >= 4 && dist2D(pts[0], pts[pts.length - 1]) <= tol;
        var totalLen = 0;
        for (var cs = 0; cs < chainSegs.length; cs++) totalLen += chainSegs[cs].length || 0;
        var bb = bboxOfPoints(pts);

        if (closed) {
          var m = polyMetrics(pts.slice(0, -1), true);
          closedLoops.push({
            layer: lyr,
            type: 'CHAIN',
            segCount: chainSegs.length,
            sampled: pts,
            bbox: bb,
            area: m.area,
            length: totalLen,
            segments: chainSegs
          });
        } else {
          var gap = dist2D(pts[0], pts[pts.length - 1]);
          openChains.push({
            layer: lyr,
            type: chainSegs.length === 1 ? chainSegs[0].type : 'CHAIN (' + chainSegs.length + ' đoạn)',
            segCount: chainSegs.length,
            sampled: pts,
            startPt: pts[0],
            endPt: pts[pts.length - 1],
            gap: gap,
            length: totalLen,
            bbox: bb,
            segments: chainSegs
          });
        }
      }
    });

    return { closedLoops: closedLoops, openChains: openChains };
  }

  function analyzeDxfText(dxfText, fileName, options) {
    options = options || {};
    if (typeof global.DxfParser !== 'function') {
      throw new Error('Thư viện đọc DXF chưa tải xong. Vui lòng kiểm tra kết nối mạng và tải lại trang.');
    }
    var parser = new global.DxfParser();
    var dxf = parser.parseSync(dxfText);
    if (!dxf || !Array.isArray(dxf.entities)) {
      throw new Error('Không đọc được dữ liệu thực thể trong tệp DXF này.');
    }

    var flat = flattenEntities(dxf);

    // Thu thập tên tất cả layer từ TABLES và ENTITIES
    var layerSet = {};
    if (dxf.tables && dxf.tables.layer && dxf.tables.layer.layers) {
      Object.keys(dxf.tables.layer.layers).forEach(function (k) {
        layerSet[k] = true;
      });
    }
    for (var i = 0; i < flat.length; i++) {
      layerSet[flat[i].layer || '0'] = true;
    }
    var allLayerNames = Object.keys(layerSet);
    var layerRoles = {};
    allLayerNames.forEach(function (ln) {
      layerRoles[ln] = classifyLayer(ln, allLayerNames);
    });

    // Chuyển đổi từng thực thể sang biểu diễn hình học thống nhất (tạm tính tol=0.05 trước để tính bbox tổng)
    var header = dxf.header || {};
    var insunitsRaw = header.$INSUNITS != null ? Number(header.$INSUNITS) : null;
    var measurementRaw = header.$MEASUREMENT != null ? Number(header.$MEASUREMENT) : null;
    var acadVerRaw = header.$ACADVER ? String(header.$ACADVER).trim() : '';

    // Lần quét 1: tính bbox tổng sơ bộ để suy đoán đơn vị khi $INSUNITS không khai báo
    var prelimBbox = null;
    var geomList = [];
    var nonGeomCount = 0;
    var entityTypeCounts = {};

    for (var idx = 0; idx < flat.length; idx++) {
      var item = flat[idx];
      var e = item.raw;
      var lyr = item.layer || '0';
      var tf = item.tf;
      entityTypeCounts[e.type] = (entityTypeCounts[e.type] || 0) + 1;

      if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') {
        var flip = tf ? tf.sx * tf.sy < 0 : false;
        var rawV = cleanPolylineVertices(e.vertices || [], tf, flip);
        if (rawV.length < 2) continue;
        var hasAnyBulge = rawV.some(function (v) { return Math.abs(v.bulge || 0) > 1e-6; });
        var firstP = rawV[0];
        var lastP = rawV[rawV.length - 1];
        var endGap = dist2D(firstP, lastP);
        // Xác định khép kín tạm thời (sau khi biết đơn vị sẽ kiểm lại gap <= tol)
        var flagClosed = Boolean(e.shape);
        var verts = rawV.slice();
        if (verts.length >= 3 && endGap < 1e-4) {
          verts.pop();
        }
        var m = polyMetrics(verts, flagClosed || (rawV.length >= 3 && endGap < 1e-4));
        var bb = bboxOfPoints(m.sampled);
        prelimBbox = mergeBbox(prelimBbox, bb);
        geomList.push({
          id: idx,
          layer: lyr,
          type: e.type,
          geomKind: 'poly',
          rawVerts: rawV,
          verts: verts,
          flagClosed: flagClosed,
          hasBulge: hasAnyBulge,
          endGap: endGap,
          sampled: m.sampled,
          bbox: bb,
          length: m.length,
          area: m.area
        });
      } else if (e.type === 'LINE') {
        var lv = e.vertices || [];
        if (lv.length < 2) continue;
        var p0 = transformPoint(lv[0], tf);
        var p1 = transformPoint(lv[1], tf);
        var lLen = dist2D(p0, p1);
        if (lLen < 1e-7) continue;
        var lbb = bboxOfPoints([p0, p1]);
        prelimBbox = mergeBbox(prelimBbox, lbb);
        geomList.push({
          id: idx,
          layer: lyr,
          type: 'LINE',
          geomKind: 'poly',
          verts: [{ x: p0.x, y: p0.y, bulge: 0 }, { x: p1.x, y: p1.y, bulge: 0 }],
          flagClosed: false,
          hasBulge: false,
          endGap: lLen,
          sampled: [p0, p1],
          startPt: p0,
          endPt: p1,
          bbox: lbb,
          length: lLen,
          area: 0
        });
      } else if (e.type === 'CIRCLE') {
        if (!e.center || !isFinite(e.radius) || e.radius <= 0) continue;
        var c = transformPoint(e.center, tf);
        var rScale = tf ? (Math.abs(tf.sx) + Math.abs(tf.sy)) / 2 : 1;
        var rad = e.radius * rScale;
        var cbb = { minX: c.x - rad, minY: c.y - rad, maxX: c.x + rad, maxY: c.y + rad };
        prelimBbox = mergeBbox(prelimBbox, cbb);
        geomList.push({
          id: idx,
          layer: lyr,
          type: 'CIRCLE',
          geomKind: 'circle',
          center: c,
          radius: rad,
          closed: true,
          bbox: cbb,
          length: 2 * Math.PI * rad,
          area: Math.PI * rad * rad
        });
      } else if (e.type === 'ARC') {
        if (!e.center || !isFinite(e.radius) || e.radius <= 0) continue;
        var ac = transformPoint(e.center, tf);
        var aScale = tf ? (Math.abs(tf.sx) + Math.abs(tf.sy)) / 2 : 1;
        var ar = e.radius * aScale;
        var sa = e.startAngle || 0;
        var ea = e.endAngle || 0;
        var sweep = normAngle(ea - sa);
        if (sweep < 1e-6) sweep = Math.PI * 2;
        var steps = Math.max(10, Math.min(64, Math.ceil(sweep / (Math.PI / 18))));
        var apts = [];
        for (var k = 0; k <= steps; k++) {
          var ang = sa + (sweep * k) / steps;
          apts.push({ x: ac.x + ar * Math.cos(ang), y: ac.y + ar * Math.sin(ang) });
        }
        var abb = bboxOfPoints(apts);
        prelimBbox = mergeBbox(prelimBbox, abb);
        geomList.push({
          id: idx,
          layer: lyr,
          type: 'ARC',
          geomKind: 'arc',
          center: ac,
          radius: ar,
          startAngle: sa,
          endAngle: ea,
          sweep: sweep,
          closed: sweep >= Math.PI * 2 - 1e-4,
          sampled: apts,
          startPt: apts[0],
          endPt: apts[apts.length - 1],
          midPt: apts[Math.floor(apts.length / 2)],
          bbox: abb,
          length: ar * sweep,
          area: sweep >= Math.PI * 2 - 1e-4 ? Math.PI * ar * ar : 0
        });
      } else if (e.type === 'ELLIPSE') {
        if (!e.center || !e.majorAxisEndPoint) continue;
        var ec = transformPoint(e.center, tf);
        var maj = e.majorAxisEndPoint;
        var rx = Math.sqrt(maj.x * maj.x + maj.y * maj.y) * (tf ? Math.abs(tf.sx) : 1);
        var ry = rx * (e.axisRatio || 1);
        var rotE = Math.atan2(maj.y, maj.x);
        var esa = e.startAngle != null ? e.startAngle : 0;
        var eea = e.endAngle != null ? e.endAngle : Math.PI * 2;
        var esweep = Math.abs(eea - esa);
        var eClosed = esweep >= Math.PI * 2 - 1e-3;
        var epts = [];
        var esteps = 48;
        for (var ek = 0; ek <= esteps; ek++) {
          var t = esa + ((eea - esa) * ek) / esteps;
          var lx = rx * Math.cos(t);
          var ly = ry * Math.sin(t);
          epts.push({
            x: ec.x + lx * Math.cos(rotE) - ly * Math.sin(rotE),
            y: ec.y + lx * Math.sin(rotE) + ly * Math.cos(rotE)
          });
        }
        var ebb = bboxOfPoints(epts);
        prelimBbox = mergeBbox(prelimBbox, ebb);
        geomList.push({
          id: idx,
          layer: lyr,
          type: 'ELLIPSE',
          geomKind: 'ellipse',
          center: ec,
          rx: rx,
          ry: ry,
          closed: eClosed,
          sampled: epts,
          startPt: epts[0],
          endPt: epts[epts.length - 1],
          bbox: ebb,
          length: Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry))) * (eClosed ? 1 : esweep / (Math.PI * 2)),
          area: eClosed ? Math.PI * rx * ry : 0
        });
      } else if (e.type === 'SPLINE') {
        var cps = (e.fitPoints && e.fitPoints.length >= 2 ? e.fitPoints : e.controlPoints) || [];
        if (cps.length < 2) continue;
        var spts = cps.map(function (p) { return transformPoint(p, tf); });
        var sgap = dist2D(spts[0], spts[spts.length - 1]);
        var sClosed = Boolean(e.closed) || (spts.length >= 3 && sgap < 1e-3);
        var sm = polyMetrics(sClosed && sgap < 1e-4 ? spts.slice(0, -1) : spts, sClosed);
        var sbb = bboxOfPoints(sm.sampled);
        prelimBbox = mergeBbox(prelimBbox, sbb);
        geomList.push({
          id: idx,
          layer: lyr,
          type: 'SPLINE',
          geomKind: 'poly',
          verts: spts.map(function (p) { return { x: p.x, y: p.y, bulge: 0 }; }),
          flagClosed: Boolean(e.closed),
          hasBulge: false,
          endGap: sgap,
          sampled: sm.sampled,
          startPt: spts[0],
          endPt: spts[spts.length - 1],
          bbox: sbb,
          length: sm.length,
          area: sm.area
        });
      } else {
        nonGeomCount++;
        if (e.position && isFinite(e.position.x) && isFinite(e.position.y)) {
          var tp2 = transformPoint(e.position, tf);
          prelimBbox = mergeBbox(prelimBbox, { minX: tp2.x, minY: tp2.y, maxX: tp2.x, maxY: tp2.y });
        }
      }
    }

    // Xác định đơn vị đo
    var unitInfo;
    var overrideKey = options.unitOverride && options.unitOverride !== 'auto' ? options.unitOverride : null;
    if (overrideKey && UNIT_OVERRIDES[overrideKey]) {
      unitInfo = {
        short: UNIT_OVERRIDES[overrideKey].short,
        label: UNIT_OVERRIDES[overrideKey].label,
        toMm: UNIT_OVERRIDES[overrideKey].toMm,
        inferred: false,
        overridden: true,
        insunits: insunitsRaw
      };
    } else if (insunitsRaw != null && INSUNITS_MAP[insunitsRaw] && INSUNITS_MAP[insunitsRaw].toMm != null) {
      var mapped = INSUNITS_MAP[insunitsRaw];
      unitInfo = {
        short: mapped.short,
        label: mapped.label,
        toMm: mapped.toMm,
        inferred: false,
        overridden: false,
        insunits: insunitsRaw
      };
    } else {
      var maxSpan = prelimBbox
        ? Math.max(prelimBbox.maxX - prelimBbox.minX, prelimBbox.maxY - prelimBbox.minY)
        : 0;
      var guessedShort = 'mm';
      var guessedToMm = 1;
      if (maxSpan > 0 && maxSpan < 10) {
        guessedShort = 'm';
        guessedToMm = 1000;
      } else if (maxSpan >= 10 && maxSpan < 100 && measurementRaw === 0) {
        guessedShort = 'inch';
        guessedToMm = 25.4;
      }
      unitInfo = {
        short: guessedShort,
        label: 'Chưa khai báo trong header — tạm tính ' + guessedShort,
        toMm: guessedToMm,
        inferred: true,
        overridden: false,
        insunits: insunitsRaw
      };
    }

    var toMm = unitInfo.toMm;
    var tol = TOL_MM / toMm;

    // Lần quét 2: chốt trạng thái khép kín, simpleVerts, diện tích chính xác với tol theo đơn vị thật
    for (var g = 0; g < geomList.length; g++) {
      var it = geomList[g];
      if (it.geomKind === 'poly') {
        if (it.type === 'LINE') {
          it.closed = false;
        } else {
          var vCount = it.verts.length;
          var isClosedGeom =
            (it.flagClosed && (vCount >= 3 || (vCount === 2 && it.hasBulge))) ||
            (vCount >= 3 && it.endGap <= tol);
          it.closed = isClosedGeom;
          if (it.closed) {
            if (it.verts.length >= 3 && dist2D(it.verts[0], it.verts[it.verts.length - 1]) <= tol) {
              it.verts = it.verts.slice(0, -1);
            }
            var pm = polyMetrics(it.verts, true);
            it.area = pm.area;
            it.length = pm.length;
            it.sampled = pm.sampled;
            it.bbox = bboxOfPoints(pm.sampled);
          } else {
            it.startPt = it.verts[0];
            it.endPt = it.verts[it.verts.length - 1];
          }
        }
        it.simpleVerts = simplifyCollinear(it.verts, it.closed, tol);
      }
    }

    // Tổng hợp thống kê theo layer
    var layerStats = {};
    allLayerNames.forEach(function (ln) {
      layerStats[ln] = {
        name: ln,
        role: layerRoles[ln].role,
        roleLabel: layerRoles[ln].label,
        total: 0,
        closed: 0,
        open: 0,
        circles: 0,
        other: 0
      };
    });
    for (var fi = 0; fi < flat.length; fi++) {
      var ln2 = flat[fi].layer || '0';
      if (!layerStats[ln2]) {
        layerStats[ln2] = { name: ln2, role: 'general', roleLabel: 'Hình học chung', total: 0, closed: 0, open: 0, circles: 0, other: 0 };
      }
      layerStats[ln2].total++;
    }
    for (var gi = 0; gi < geomList.length; gi++) {
      var ge = geomList[gi];
      var st = layerStats[ge.layer];
      if (ge.type === 'CIRCLE') {
        st.circles++;
        st.closed++;
      } else if (ge.closed) {
        st.closed++;
      } else {
        st.open++;
      }
    }
    Object.keys(layerStats).forEach(function (ln) {
      var st = layerStats[ln];
      st.other = Math.max(0, st.total - st.closed - st.open);
    });

    var includeAuxLayers = Boolean(options.includeAnnotationLayers);

    // 1. Phát hiện ĐƯỜNG TRÙNG (cùng layer & khác layer) bằng sweep-and-prune theo bbox.minX
    var sortedIdx = geomList.map(function (_, idx2) { return idx2; });
    sortedIdx.sort(function (a, b) {
      return (geomList[a].bbox ? geomList[a].bbox.minX : 0) - (geomList[b].bbox ? geomList[b].bbox.minX : 0);
    });

    var dupSameLayer = [];
    var dupCrossLayer = [];
    var dupSameIds = {};
    var dupCrossIds = {};
    var sameLayerVisitedDup = {};

    for (var aPos = 0; aPos < sortedIdx.length; aPos++) {
      var ia = sortedIdx[aPos];
      var ea = geomList[ia];
      if (!ea.bbox) continue;
      var roleA = layerRoles[ea.layer] ? layerRoles[ea.layer].role : 'general';
      if (!includeAuxLayers && roleA === 'annotation') continue;

      for (var bPos = aPos + 1; bPos < sortedIdx.length; bPos++) {
        var ib = sortedIdx[bPos];
        var eb = geomList[ib];
        if (!eb.bbox) continue;
        if (eb.bbox.minX - ea.bbox.minX > tol) break;
        var roleB = layerRoles[eb.layer] ? layerRoles[eb.layer].role : 'general';
        if (!includeAuxLayers && roleB === 'annotation') continue;

        if (entitiesMatchGeometry(ea, eb, tol)) {
          var wMm = (ea.bbox.maxX - ea.bbox.minX) * toMm;
          var hMm = (ea.bbox.maxY - ea.bbox.minY) * toMm;
          if (ea.layer === eb.layer) {
            if (!sameLayerVisitedDup[ib]) {
              sameLayerVisitedDup[ib] = true;
              dupSameIds[ia] = true;
              dupSameIds[ib] = true;
              dupSameLayer.push({
                idA: ia,
                idB: ib,
                layer: ea.layer,
                type: ea.type,
                widthMm: wMm,
                heightMm: hMm,
                lengthMm: (ea.length || 0) * toMm,
                cxMm: ((ea.bbox.minX + ea.bbox.maxX) / 2) * toMm,
                cyMm: ((ea.bbox.minY + ea.bbox.maxY) / 2) * toMm
              });
            }
          } else {
            dupCrossIds[ia] = true;
            dupCrossIds[ib] = true;
            dupCrossLayer.push({
              idA: ia,
              idB: ib,
              layerA: ea.layer,
              layerB: eb.layer,
              type: ea.type,
              widthMm: wMm,
              heightMm: hMm
            });
          }
        }
      }
    }

    // 2. Phát hiện ĐƯỜNG KHÔNG KHÉP KÍN (nét hở) — bỏ qua thực thể trùng lặp đã đếm & nối đoạn LINE/ARC
    var openCandidates = [];
    var excludedAnnotationOpenCount = 0;
    for (var oi = 0; oi < geomList.length; oi++) {
      var oe = geomList[oi];
      if (oe.closed) continue;
      if (sameLayerVisitedDup[oi]) continue;
      var oRole = layerRoles[oe.layer] ? layerRoles[oe.layer].role : 'general';
      if (oRole === 'annotation') {
        excludedAnnotationOpenCount++;
        if (!includeAuxLayers) continue;
      }
      if (!includeAuxLayers && oRole === 'reference') continue;
      openCandidates.push(oe);
    }

    var chained = chainOpenCurves(openCandidates, tol);
    var openPaths = chained.openChains.map(function (ch) {
      var rInfo = layerRoles[ch.layer] || { role: 'general', label: 'Hình học chung' };
      return {
        layer: ch.layer,
        role: rInfo.role,
        roleLabel: rInfo.label,
        type: ch.type,
        segCount: ch.segCount,
        lengthMm: ch.length * toMm,
        gapMm: ch.gap * toMm,
        startMm: { x: ch.startPt.x * toMm, y: ch.startPt.y * toMm },
        endMm: { x: ch.endPt.x * toMm, y: ch.endPt.y * toMm },
        sampled: ch.sampled,
        startPt: ch.startPt,
        endPt: ch.endPt,
        isIntentionalCenterline: rInfo.role === 'centerline'
      };
    });

    // 3. Phát hiện CHI TIẾT NHỎ DƯỚI 0.05 m² (50,000 mm²)
    // Nếu file có layer cắt đứt rõ ràng (cut), ưu tiên kiểm tra trên layer cut (tránh đếm nhầm lỗ cam/rãnh ABF).
    // Nếu file CAD thông thường không có tên layer chuẩn ABF, kiểm tra toàn bộ biên dạng kín trên layer general.
    var hasDedicatedCutLayers = allLayerNames.some(function (ln) {
      return layerRoles[ln] && layerRoles[ln].role === 'cut' && layerStats[ln].closed > 0;
    });

    var closedContoursForParts = [];
    for (var ci = 0; ci < geomList.length; ci++) {
      var ce = geomList[ci];
      if (!ce.closed || sameLayerVisitedDup[ci]) continue;
      var cRole = layerRoles[ce.layer] ? layerRoles[ce.layer].role : 'general';
      if (cRole === 'border') continue;
      if (!includeAuxLayers && (cRole === 'annotation' || cRole === 'reference')) continue;
      if (hasDedicatedCutLayers) {
        if (cRole !== 'cut' && !(includeAuxLayers && cRole === 'general')) continue;
      } else {
        if (cRole === 'aux') continue;
        // Trên DXF không có quy ước layer ABF: bỏ qua lỗ khoan tròn nhỏ (đường kính <= 40mm)
        if (ce.type === 'CIRCLE' && ce.radius * 2 * toMm <= 40) continue;
      }
      closedContoursForParts.push({
        id: ci,
        layer: ce.layer,
        type: ce.type,
        areaMm2: ce.area * toMm * toMm,
        lengthMm: ce.length * toMm,
        widthMm: (ce.bbox.maxX - ce.bbox.minX) * toMm,
        heightMm: (ce.bbox.maxY - ce.bbox.minY) * toMm,
        bbox: ce.bbox,
        sampled: ce.sampled || null,
        circle: ce.type === 'CIRCLE' ? { center: ce.center, radius: ce.radius } : null
      });
    }

    // Thêm cả biên dạng kín được ghép từ các đoạn LINE/ARC
    for (var li = 0; li < chained.closedLoops.length; li++) {
      var loop = chained.closedLoops[li];
      var lRole = layerRoles[loop.layer] ? layerRoles[loop.layer].role : 'general';
      if (lRole === 'border' || lRole === 'aux') continue;
      if (!includeAuxLayers && (lRole === 'annotation' || lRole === 'reference')) continue;
      if (hasDedicatedCutLayers && lRole !== 'cut') continue;
      closedContoursForParts.push({
        id: 'chain-' + li,
        layer: loop.layer,
        type: 'Biên dạng ghép (' + loop.segCount + ' đoạn)',
        areaMm2: loop.area * toMm * toMm,
        lengthMm: loop.length * toMm,
        widthMm: (loop.bbox.maxX - loop.bbox.minX) * toMm,
        heightMm: (loop.bbox.maxY - loop.bbox.minY) * toMm,
        bbox: loop.bbox,
        sampled: loop.sampled,
        circle: null
      });
    }

    var smallParts = [];
    var smallPartIds = {};
    var totalCutParts = 0;
    for (var pi = 0; pi < closedContoursForParts.length; pi++) {
      var part = closedContoursForParts[pi];
      if (part.areaMm2 < 1) continue; // Bỏ qua nét suy biến diện tích ~0
      totalCutParts++;
      var areaM2 = part.areaMm2 / 1e6;
      if (areaM2 < SMALL_PART_THRESHOLD_M2) {
        smallPartIds[part.id] = true;
        var minSide = Math.min(part.widthMm, part.heightMm);
        smallParts.push({
          id: part.id,
          layer: part.layer,
          type: part.type,
          areaM2: areaM2,
          areaMm2: part.areaMm2,
          widthMm: part.widthMm,
          heightMm: part.heightMm,
          minSideMm: minSide,
          highRisk: areaM2 < 0.02 || minSide < 80,
          bbox: part.bbox,
          sampled: part.sampled,
          circle: part.circle
        });
      }
    }
    smallParts.sort(function (a, b) { return a.areaM2 - b.areaM2; });

    // Kích thước khổ ván nếu có layer _ABF_SHEET_BORDER
    var sheetBorder = null;
    for (var si = 0; si < geomList.length; si++) {
      var se = geomList[si];
      if (layerRoles[se.layer] && layerRoles[se.layer].role === 'border' && se.bbox) {
        sheetBorder = {
          layer: se.layer,
          widthMm: (se.bbox.maxX - se.bbox.minX) * toMm,
          heightMm: (se.bbox.maxY - se.bbox.minY) * toMm
        };
        break;
      }
    }

    var bboxRaw = prelimBbox || { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    var widthRaw = bboxRaw.maxX - bboxRaw.minX;
    var heightRaw = bboxRaw.maxY - bboxRaw.minY;
    var widthMm = widthRaw * toMm;
    var heightMm = heightRaw * toMm;

    // Danh sách layer sắp xếp: ưu tiên layer có đối tượng trước
    var layerList = Object.keys(layerStats)
      .map(function (k) { return layerStats[k]; })
      .sort(function (a, b) {
        if (b.total !== a.total) return b.total - a.total;
        return a.name.localeCompare(b.name);
      });

    var activeLayerCount = layerList.filter(function (l) { return l.total > 0; }).length;

    // Gom thống kê trùng khác layer theo cặp layer
    var crossLayerPairs = {};
    for (var ci2 = 0; ci2 < dupCrossLayer.length; ci2++) {
      var dc = dupCrossLayer[ci2];
      var pair = [dc.layerA, dc.layerB].sort().join(' ↔ ');
      crossLayerPairs[pair] = (crossLayerPairs[pair] || 0) + 1;
    }

    var nonCenterlineOpenCount = openPaths.filter(function (o) { return !o.isIntentionalCenterline; }).length;
    var centerlineOpenCount = openPaths.length - nonCenterlineOpenCount;

    return {
      fileName: fileName || 'ban-ve.dxf',
      acadVer: acadVerRaw ? (ACADVER_MAP[acadVerRaw] ? acadVerRaw + ' (AutoCAD ' + ACADVER_MAP[acadVerRaw] + ')' : acadVerRaw) : 'Không ghi',
      unit: unitInfo,
      bbox: {
        raw: bboxRaw,
        widthRaw: widthRaw,
        heightRaw: heightRaw,
        widthMm: widthMm,
        heightMm: heightMm,
        areaM2: (widthMm * heightMm) / 1e6
      },
      sheetBorder: sheetBorder,
      totalEntities: flat.length,
      nonGeomCount: nonGeomCount,
      entityTypeCounts: entityTypeCounts,
      layers: layerList,
      activeLayerCount: activeLayerCount,
      totalLayerCount: layerList.length,
      openPaths: openPaths,
      nonCenterlineOpenCount: nonCenterlineOpenCount,
      centerlineOpenCount: centerlineOpenCount,
      excludedAnnotationOpenCount: excludedAnnotationOpenCount,
      dupSameLayer: dupSameLayer,
      dupCrossLayer: dupCrossLayer,
      crossLayerPairs: crossLayerPairs,
      smallParts: smallParts,
      totalCutParts: totalCutParts,
      hasDedicatedCutLayers: hasDedicatedCutLayers,
      includeAnnotationLayers: includeAuxLayers,
      // Dữ liệu để vẽ Canvas
      _draw: {
        geomList: geomList,
        layerRoles: layerRoles,
        dupSameIds: dupSameIds,
        smallPartIds: smallPartIds,
        openPaths: openPaths,
        smallParts: smallParts
      }
    };
  }

  // Tạo bản vẽ DXF mẫu minh họa chạy ngay trên trình duyệt
  function makeSampleDxf() {
    var lines = [
      '0', 'SECTION', '2', 'HEADER',
      '9', '$ACADVER', '1', 'AC1015',
      '9', '$INSUNITS', '70', '4',
      '9', '$MEASUREMENT', '70', '1',
      '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES'
    ];
    function addRect(layer, x, y, w, h, closed, gap) {
      lines.push('0', 'LWPOLYLINE', '8', layer, '90', closed ? '4' : '5', '70', closed ? '1' : '0');
      lines.push('10', String(x), '20', String(y));
      lines.push('10', String(x + w), '20', String(y));
      lines.push('10', String(x + w), '20', String(y + h));
      lines.push('10', String(x), '20', String(y + h));
      if (!closed) {
        lines.push('10', String(x), '20', String(y + (gap || 3)));
      }
    }
    function addCircle(layer, cx, cy, r) {
      lines.push('0', 'CIRCLE', '8', layer, '10', String(cx), '20', String(cy), '40', String(r));
    }
    // Khổ ván tiêu chuẩn 1220 x 2440 mm
    addRect('_ABF_SHEET_BORDER', 0, 0, 1220, 2440, true);
    // 2 tấm lớn bình thường
    addRect('_ABF_CUTTING_LINES', 20, 20, 560, 1180, true);
    addRect('_ABF_CUTTING_LINES', 600, 20, 590, 1180, true);
    // 1 tấm lớn bị vẽ TRÙNG nét trên cùng layer
    addRect('_ABF_CUTTING_LINES', 20, 1230, 560, 720, true);
    addRect('_ABF_CUTTING_LINES', 20, 1230, 560, 720, true);
    // 1 chi tiết bị NÉT HỞ (hở 3.5 mm ở góc)
    addRect('_ABF_CUTTING_LINES', 600, 1230, 580, 720, false, 3.5);
    // 3 chi tiết nhỏ dưới 0.05 m² (nguy cơ văng phôi)
    addRect('_ABF_CUTTING_LINES', 20, 1980, 180, 160, true);   // 0.0288 m²
    addRect('_ABF_CUTTING_LINES', 220, 1980, 95, 380, true);   // 0.0361 m²
    addRect('_ABF_CUTTING_LINES', 340, 1980, 70, 220, true);   // 0.0154 m²
    // Một vài lỗ khoan cam/chốt
    addCircle('ABF_D15', 100, 100, 7.5);
    addCircle('ABF_D15', 500, 100, 7.5);
    addCircle('ABF_D5', 100, 600, 2.5);
    addCircle('ABF_D5', 500, 600, 2.5);
    lines.push('0', 'ENDSEC', '0', 'EOF');
    return lines.join('\r\n');
  }

  // Bộ vẽ 2D Canvas với Zoom/Pan và lớp tô màu lỗi
  function createCanvasViewer(canvas) {
    var ctx = canvas.getContext('2d');
    var state = {
      report: null,
      scale: 1,
      tx: 0,
      ty: 0,
      showLabels: false,
      dragging: false,
      lastX: 0,
      lastY: 0
    };

    function fitView() {
      var rep = state.report;
      if (!rep) return;
      var dpr = Math.min(global.devicePixelRatio || 1, 2);
      var cssW = Math.max(280, canvas.clientWidth || 720);
      var cssH = Math.max(260, Math.min(520, Math.round(cssW * 0.56)));
      canvas.style.height = cssH + 'px';
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      var bb = rep.bbox.raw;
      var bw = Math.max(1e-3, bb.maxX - bb.minX);
      var bh = Math.max(1e-3, bb.maxY - bb.minY);
      var pad = 26;
      var s = Math.min((cssW - pad * 2) / bw, (cssH - pad * 2) / bh);
      state.scale = s;
      state.tx = (cssW - bw * s) / 2 - bb.minX * s;
      state.ty = (cssH + bh * s) / 2 + bb.minY * s;
      draw();
    }

    function toScreen(pt) {
      return {
        x: pt.x * state.scale + state.tx,
        y: -pt.y * state.scale + state.ty
      };
    }

    function strokePoints(pts, close) {
      if (!pts || pts.length < 2) return;
      ctx.beginPath();
      var p0 = toScreen(pts[0]);
      ctx.moveTo(p0.x, p0.y);
      for (var i = 1; i < pts.length; i++) {
        var pi = toScreen(pts[i]);
        ctx.lineTo(pi.x, pi.y);
      }
      if (close) ctx.closePath();
      ctx.stroke();
    }

    function fillAndStrokePoints(pts, fillStyle, strokeStyle, lw) {
      if (!pts || pts.length < 3) return;
      ctx.beginPath();
      var p0 = toScreen(pts[0]);
      ctx.moveTo(p0.x, p0.y);
      for (var i = 1; i < pts.length; i++) {
        var pi = toScreen(pts[i]);
        ctx.lineTo(pi.x, pi.y);
      }
      ctx.closePath();
      ctx.fillStyle = fillStyle;
      ctx.fill();
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lw;
      ctx.stroke();
    }

    function draw() {
      var rep = state.report;
      if (!rep) return;
      var dpr = Math.min(global.devicePixelRatio || 1, 2);
      var w = canvas.width / dpr;
      var h = canvas.height / dpr;
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#110e0b';
      ctx.fillRect(0, 0, w, h);

      // Lưới nhẹ nền
      ctx.strokeStyle = 'rgba(255,255,255,0.035)';
      ctx.lineWidth = 1;
      for (var gx = 0; gx < w; gx += 40) {
        ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.stroke();
      }
      for (var gy = 0; gy < h; gy += 40) {
        ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(w, gy); ctx.stroke();
      }

      var drawData = rep._draw;
      var geoms = drawData.geomList;
      var roles = drawData.layerRoles;
      var dupSameIds = drawData.dupSameIds;

      // Vẽ hình học thường
      for (var i = 0; i < geoms.length; i++) {
        var ge = geoms[i];
        var role = roles[ge.layer] ? roles[ge.layer].role : 'general';
        if (role === 'annotation' && !state.showLabels) continue;
        if (role === 'reference' && !rep.includeAnnotationLayers) continue;

        ctx.setLineDash([]);
        if (role === 'border') {
          ctx.strokeStyle = 'rgba(255, 208, 130, 0.55)';
          ctx.lineWidth = 1.2;
          ctx.setLineDash([6, 4]);
        } else if (role === 'annotation') {
          ctx.strokeStyle = 'rgba(207, 194, 178, 0.28)';
          ctx.lineWidth = 0.9;
        } else if (role === 'aux') {
          ctx.strokeStyle = 'rgba(126, 184, 218, 0.65)';
          ctx.lineWidth = 1;
        } else if (role === 'centerline') {
          ctx.strokeStyle = 'rgba(186, 154, 255, 0.75)';
          ctx.lineWidth = 1.2;
        } else {
          ctx.strokeStyle = '#8eeaff';
          ctx.lineWidth = 1.3;
        }

        if (ge.type === 'CIRCLE') {
          var cp = toScreen(ge.center);
          ctx.beginPath();
          ctx.arc(cp.x, cp.y, Math.max(1.2, ge.radius * state.scale), 0, Math.PI * 2);
          ctx.stroke();
        } else if (ge.sampled) {
          strokePoints(ge.sampled, false);
        }
      }

      // Tô nổi chi tiết nhỏ < 0.05 m²
      ctx.setLineDash([]);
      for (var sp = 0; sp < drawData.smallParts.length; sp++) {
        var part = drawData.smallParts[sp];
        if (part.sampled) {
          fillAndStrokePoints(
            part.sampled,
            part.highRisk ? 'rgba(255, 168, 52, 0.30)' : 'rgba(255, 208, 130, 0.22)',
            '#ffb84d',
            2
          );
        } else if (part.circle) {
          var pcp = toScreen(part.circle.center);
          ctx.beginPath();
          ctx.arc(pcp.x, pcp.y, Math.max(2, part.circle.radius * state.scale), 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(255, 208, 130, 0.24)';
          ctx.fill();
          ctx.strokeStyle = '#ffb84d';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      }

      // Tô nổi đường trùng cùng layer
      ctx.strokeStyle = '#ff66d9';
      ctx.lineWidth = 2.6;
      ctx.setLineDash([7, 4]);
      for (var di = 0; di < geoms.length; di++) {
        if (!dupSameIds[di]) continue;
        var de = geoms[di];
        if (de.type === 'CIRCLE') {
          var dcp = toScreen(de.center);
          ctx.beginPath();
          ctx.arc(dcp.x, dcp.y, Math.max(2, de.radius * state.scale), 0, Math.PI * 2);
          ctx.stroke();
        } else if (de.sampled) {
          strokePoints(de.sampled, false);
        }
      }

      // Tô nổi đường không khép kín (nét hở) + chấm 2 đầu mút
      ctx.setLineDash([]);
      for (var oi = 0; oi < drawData.openPaths.length; oi++) {
        var op = drawData.openPaths[oi];
        ctx.strokeStyle = op.isIntentionalCenterline ? '#c084fc' : '#ff5c5c';
        ctx.lineWidth = op.isIntentionalCenterline ? 1.8 : 2.6;
        strokePoints(op.sampled, false);
        if (!op.isIntentionalCenterline && op.startPt && op.endPt) {
          var s1 = toScreen(op.startPt);
          var s2 = toScreen(op.endPt);
          ctx.fillStyle = '#ff5c5c';
          ctx.beginPath(); ctx.arc(s1.x, s1.y, 4, 0, Math.PI * 2); ctx.fill();
          ctx.beginPath(); ctx.arc(s2.x, s2.y, 4, 0, Math.PI * 2); ctx.fill();
        }
      }

      ctx.restore();
    }

    function zoomAt(factor, cx, cy) {
      var next = state.scale * factor;
      if (next < 1e-5 || next > 5000) return;
      state.tx = cx - (cx - state.tx) * factor;
      state.ty = cy - (cy - state.ty) * factor;
      state.scale = next;
      draw();
    }

    canvas.addEventListener('wheel', function (e) {
      if (!state.report) return;
      e.preventDefault();
      var rect = canvas.getBoundingClientRect();
      var cx = e.clientX - rect.left;
      var cy = e.clientY - rect.top;
      zoomAt(e.deltaY < 0 ? 1.18 : 1 / 1.18, cx, cy);
    }, { passive: false });

    canvas.addEventListener('pointerdown', function (e) {
      if (!state.report) return;
      state.dragging = true;
      state.lastX = e.clientX;
      state.lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', function (e) {
      if (!state.dragging) return;
      state.tx += e.clientX - state.lastX;
      state.ty += e.clientY - state.lastY;
      state.lastX = e.clientX;
      state.lastY = e.clientY;
      draw();
    });
    canvas.addEventListener('pointerup', function () { state.dragging = false; });
    canvas.addEventListener('pointercancel', function () { state.dragging = false; });

    global.addEventListener('resize', function () {
      if (state.report) fitView();
    });

    return {
      setReport: function (rep) {
        state.report = rep;
        fitView();
      },
      setShowLabels: function (v) {
        state.showLabels = Boolean(v);
        draw();
      },
      zoomIn: function () {
        if (!state.report) return;
        zoomAt(1.25, (canvas.clientWidth || 600) / 2, (canvas.clientHeight || 360) / 2);
      },
      zoomOut: function () {
        if (!state.report) return;
        zoomAt(0.8, (canvas.clientWidth || 600) / 2, (canvas.clientHeight || 360) / 2);
      },
      reset: fitView
    };
  }

  function buildPlainTextSummary(rep) {
    var out = [
      'BÁO CÁO KIỂM FILE DXF — AI CHECK FILE CNC',
      'Tệp: ' + rep.fileName + ' (DXF ' + rep.acadVer + ')',
      '1. Đơn vị: ' + rep.unit.label,
      '2. Kích thước bao: ' + fmtNum(rep.bbox.widthMm, 1) + ' × ' + fmtNum(rep.bbox.heightMm, 1) + ' mm (' + fmtNum(rep.bbox.areaM2, 2) + ' m²)' +
        (rep.sheetBorder ? ' | Khổ ván (' + rep.sheetBorder.layer + '): ' + fmtNum(rep.sheetBorder.widthMm, 1) + ' × ' + fmtNum(rep.sheetBorder.heightMm, 1) + ' mm' : ''),
      '3. Số layer: ' + rep.activeLayerCount + ' layer có nét (' + rep.totalLayerCount + ' trong bảng layer) — ' +
        rep.layers.filter(function (l) { return l.total > 0; }).map(function (l) { return l.name + ' (' + l.total + ')'; }).join(', '),
      '4. Đường không khép kín (nét hở): ' + rep.openPaths.length +
        (rep.centerlineOpenCount ? ' (gồm ' + rep.centerlineOpenCount + ' nét rãnh chạy tâm dao)' : '') +
        (rep.excludedAnnotationOpenCount && !rep.includeAnnotationLayers ? ' [đã bỏ qua ' + rep.excludedAnnotationOpenCount + ' nét chữ/nhãn ABF]' : ''),
      '5. Đường trùng: ' + rep.dupSameLayer.length + ' cùng layer' +
        (rep.dupCrossLayer.length ? ', ' + rep.dupCrossLayer.length + ' khác layer' : ''),
      '6. Chi tiết nhỏ dưới 0,05 m²: ' + rep.smallParts.length + ' / ' + rep.totalCutParts + ' chi tiết cắt'
    ];
    if (rep.smallParts.length) {
      out.push('   Chi tiết nhỏ tiêu biểu:');
      rep.smallParts.slice(0, 10).forEach(function (sp, i) {
        out.push('   - #' + (i + 1) + ' [' + sp.layer + ']: ' + fmtNum(sp.widthMm, 1) + ' × ' + fmtNum(sp.heightMm, 1) + ' mm (' + fmtNum(sp.areaM2, 4) + ' m²)');
      });
    }
    out.push('Muốn tự xử lý chống văng phôi và xuất NC hàng loạt: dùng thử DXF TO NC PLUS 30 ngày — Zalo 0345.313.289 (https://aicheckfile.noithatonehome.com/dxf-to-nc-plus/)');
    return out.join('\n');
  }

  function initUI() {
    var root = document.getElementById('dxf-tool');
    if (!root) return;

    var dropzone = document.getElementById('dxf-dropzone');
    var fileInput = document.getElementById('dxf-file-input');
    var pickBtn = document.getElementById('dxf-pick-btn');
    var sampleBtn = document.getElementById('dxf-sample-btn');
    var statusEl = document.getElementById('dxf-status');
    var batchWrap = document.getElementById('dxf-batch-wrap');
    var batchBody = document.getElementById('dxf-batch-body');
    var reportEl = document.getElementById('dxf-report');
    var unitSelect = document.getElementById('dxf-unit-select');
    var incAuxCb = document.getElementById('dxf-inc-aux');
    var showLabelsCb = document.getElementById('dxf-show-labels');
    var copyBtn = document.getElementById('dxf-copy-btn');
    var canvas = document.getElementById('dxf-canvas');
    var zoomInBtn = document.getElementById('dxf-zoom-in');
    var zoomOutBtn = document.getElementById('dxf-zoom-out');
    var zoomResetBtn = document.getElementById('dxf-zoom-reset');

    var viewer = createCanvasViewer(canvas);
    var loadedFiles = []; // [{name, text, size, report}]
    var activeIndex = -1;

    function getOpts() {
      return {
        unitOverride: unitSelect ? unitSelect.value : 'auto',
        includeAnnotationLayers: incAuxCb ? incAuxCb.checked : false
      };
    }

    function setStatus(msg, isErr) {
      statusEl.textContent = msg || '';
      statusEl.className = 'dxf-status' + (isErr ? ' is-err' : '');
    }

    function renderBatchList() {
      if (loadedFiles.length <= 1) {
        batchWrap.hidden = true;
        return;
      }
      batchWrap.hidden = false;
      var rows = loadedFiles.map(function (f, idx) {
        var r = f.report;
        var cls = idx === activeIndex ? ' class="is-active"' : '';
        if (f.error) {
          return '<tr' + cls + ' data-idx="' + idx + '"><td>' + escHtml(f.name) + '</td><td colspan="5" class="dxf-err-txt">' + escHtml(f.error) + '</td></tr>';
        }
        return (
          '<tr' + cls + ' data-idx="' + idx + '">' +
          '<td><button type="button" class="dxf-file-link" data-idx="' + idx + '">' + escHtml(f.name) + '</button></td>' +
          '<td>' + fmtNum(r.bbox.widthMm, 0) + ' × ' + fmtNum(r.bbox.heightMm, 0) + ' mm</td>' +
          '<td>' + fmtInt(r.activeLayerCount) + '</td>' +
          '<td class="' + (r.nonCenterlineOpenCount > 0 ? 'dxf-warn-txt' : 'dxf-ok-txt') + '">' + fmtInt(r.openPaths.length) + '</td>' +
          '<td class="' + (r.dupSameLayer.length > 0 ? 'dxf-warn-txt' : 'dxf-ok-txt') + '">' + fmtInt(r.dupSameLayer.length) + '</td>' +
          '<td class="' + (r.smallParts.length > 0 ? 'dxf-warn-txt' : 'dxf-ok-txt') + '">' + fmtInt(r.smallParts.length) + '</td>' +
          '</tr>'
        );
      }).join('');
      batchBody.innerHTML = rows;
    }

    function renderActiveReport() {
      if (activeIndex < 0 || !loadedFiles[activeIndex]) return;
      var item = loadedFiles[activeIndex];
      if (item.error) {
        reportEl.hidden = true;
        setStatus('Lỗi đọc tệp ' + item.name + ': ' + item.error, true);
        return;
      }
      var rep = item.report;
      reportEl.hidden = false;
      setStatus('Đã phân tích tệp "' + rep.fileName + '" (' + fmtInt(rep.totalEntities) + ' đối tượng, xử lý trực tiếp trên trình duyệt).', false);

      document.getElementById('dxf-file-title').textContent = rep.fileName;
      document.getElementById('dxf-file-meta').textContent =
        'Phiên bản DXF: ' + rep.acadVer +
        ' · ' + fmtInt(rep.totalEntities) + ' đối tượng' +
        (item.size ? ' · ' + fmtNum(item.size / 1024, 1) + ' KB' : '');

      // 6 ô KPI chính
      var kpiUnit = document.getElementById('kpi-unit');
      kpiUnit.querySelector('.dxf-kpi__val').textContent = rep.unit.short;
      kpiUnit.querySelector('.dxf-kpi__sub').textContent = rep.unit.label;

      var kpiBbox = document.getElementById('kpi-bbox');
      kpiBbox.querySelector('.dxf-kpi__val').textContent =
        fmtNum(rep.bbox.widthMm, 1) + ' × ' + fmtNum(rep.bbox.heightMm, 1) + ' mm';
      kpiBbox.querySelector('.dxf-kpi__sub').textContent =
        'Diện tích bao: ' + fmtNum(rep.bbox.areaM2, 2) + ' m²' +
        (rep.sheetBorder
          ? ' · Khổ ván: ' + fmtNum(rep.sheetBorder.widthMm, 0) + ' × ' + fmtNum(rep.sheetBorder.heightMm, 0) + ' mm'
          : '');

      var kpiLayers = document.getElementById('kpi-layers');
      kpiLayers.querySelector('.dxf-kpi__val').textContent = fmtInt(rep.activeLayerCount) + ' layer';
      kpiLayers.querySelector('.dxf-kpi__sub').textContent =
        rep.totalLayerCount > rep.activeLayerCount
          ? 'Có nét / ' + fmtInt(rep.totalLayerCount) + ' khai báo trong tệp'
          : 'Tất cả layer đều có đối tượng';

      var kpiOpen = document.getElementById('kpi-open');
      kpiOpen.querySelector('.dxf-kpi__val').textContent = fmtInt(rep.openPaths.length) + ' nét';
      kpiOpen.className = 'dxf-kpi ' + (rep.nonCenterlineOpenCount > 0 ? 'is-danger' : (rep.openPaths.length > 0 ? 'is-warn' : 'is-ok'));
      var openSub = rep.openPaths.length === 0
        ? 'Không thấy nét hở trên layer gia công'
        : (rep.nonCenterlineOpenCount > 0
            ? fmtInt(rep.nonCenterlineOpenCount) + ' nét hở cần kiểm' + (rep.centerlineOpenCount ? ' · ' + fmtInt(rep.centerlineOpenCount) + ' rãnh tâm dao' : '')
            : fmtInt(rep.centerlineOpenCount) + ' đường rãnh chạy tâm dao (hở chủ đích)');
      if (rep.excludedAnnotationOpenCount > 0 && !rep.includeAnnotationLayers) {
        openSub += ' (bỏ qua ' + fmtInt(rep.excludedAnnotationOpenCount) + ' nét chữ/nhãn)';
      }
      kpiOpen.querySelector('.dxf-kpi__sub').textContent = openSub;

      var kpiDup = document.getElementById('kpi-dup');
      kpiDup.querySelector('.dxf-kpi__val').textContent = fmtInt(rep.dupSameLayer.length) + ' nét';
      kpiDup.className = 'dxf-kpi ' + (rep.dupSameLayer.length > 0 ? 'is-danger' : 'is-ok');
      kpiDup.querySelector('.dxf-kpi__sub').textContent =
        rep.dupSameLayer.length > 0
          ? 'Trùng hình học trên cùng layer' + (rep.dupCrossLayer.length ? ' (+' + fmtInt(rep.dupCrossLayer.length) + ' khác layer)' : '')
          : (rep.dupCrossLayer.length > 0
              ? '0 trùng cùng layer · ' + fmtInt(rep.dupCrossLayer.length) + ' trùng khác layer'
              : 'Không phát hiện nét trùng lặp');

      var kpiSmall = document.getElementById('kpi-small');
      kpiSmall.querySelector('.dxf-kpi__val').textContent = fmtInt(rep.smallParts.length) + ' chi tiết';
      kpiSmall.className = 'dxf-kpi ' + (rep.smallParts.length > 0 ? 'is-warn' : 'is-ok');
      kpiSmall.querySelector('.dxf-kpi__sub').textContent =
        rep.smallParts.length > 0
          ? 'Nhỏ nhất: ' + fmtNum(rep.smallParts[0].areaM2, 4) + ' m² (' + fmtNum(rep.smallParts[0].widthMm, 0) + '×' + fmtNum(rep.smallParts[0].heightMm, 0) + ' mm) / ' + fmtInt(rep.totalCutParts) + ' chi tiết'
          : 'Không có chi tiết cắt dưới 0,05 m² (' + fmtInt(rep.totalCutParts) + ' chi tiết)';

      // Bảng Layer
      var layersHtml = rep.layers.map(function (l) {
        return (
          '<tr>' +
          '<td><code>' + escHtml(l.name) + '</code></td>' +
          '<td><span class="dxf-tag dxf-tag--' + escHtml(l.role) + '">' + escHtml(l.roleLabel) + '</span></td>' +
          '<td>' + fmtInt(l.total) + '</td>' +
          '<td>' + fmtInt(l.closed) + '</td>' +
          '<td>' + fmtInt(l.open) + '</td>' +
          '<td>' + fmtInt(l.circles) + '</td>' +
          '</tr>'
        );
      }).join('');
      document.getElementById('dxf-layers-body').innerHTML = layersHtml || '<tr><td colspan="6">Không có layer nào.</td></tr>';

      // Bảng Nét hở
      var openWrap = document.getElementById('dxf-open-detail');
      if (rep.openPaths.length === 0) {
        openWrap.innerHTML =
          '<p class="dxf-ok-box">Không phát hiện đường không khép kín trên các layer gia công.' +
          (rep.excludedAnnotationOpenCount > 0 && !rep.includeAnnotationLayers
            ? ' (Đã tự động bỏ qua ' + fmtInt(rep.excludedAnnotationOpenCount) + ' nét chữ/nhãn ABF. Bật ô "Tính cả layer chữ/nhãn & tham khảo" ở trên nếu muốn xem toàn bộ.)'
            : '') +
          '</p>';
      } else {
        var openRows = rep.openPaths.slice(0, 80).map(function (o, i) {
          var note = o.isIntentionalCenterline
            ? 'Đường rãnh / chạy tâm dao (kiểm tra nếu hở chủ đích)'
            : (o.gapMm > 0 && o.gapMm < o.lengthMm * 0.45
                ? 'Khoảng hở đầu–cuối: ' + fmtNum(o.gapMm, 2) + ' mm'
                : 'Đoạn hở rời');
          return (
            '<tr>' +
            '<td>' + (i + 1) + '</td>' +
            '<td><code>' + escHtml(o.layer) + '</code></td>' +
            '<td>' + escHtml(o.type) + '</td>' +
            '<td>' + fmtNum(o.lengthMm, 1) + ' mm</td>' +
            '<td>' + escHtml(note) + '</td>' +
            '<td>(' + fmtNum(o.startMm.x, 1) + '; ' + fmtNum(o.startMm.y, 1) + ')</td>' +
            '</tr>'
          );
        }).join('');
        var openMore = rep.openPaths.length > 80
          ? '<p class="dxf-muted">Hiển thị 80/' + fmtInt(rep.openPaths.length) + ' nét hở đầu tiên.</p>'
          : '';
        openWrap.innerHTML =
          '<table><thead><tr><th>#</th><th>Layer</th><th>Loại</th><th>Chiều dài</th><th>Ghi chú</th><th>Điểm đầu (mm)</th></tr></thead><tbody>' +
          openRows + '</tbody></table>' + openMore;
      }

      // Bảng Đường trùng
      var dupWrap = document.getElementById('dxf-dup-detail');
      var dupParts = [];
      if (rep.dupSameLayer.length === 0) {
        dupParts.push('<p class="dxf-ok-box">Không có đường trùng hình học trên cùng một layer.</p>');
      } else {
        var dupRows = rep.dupSameLayer.slice(0, 80).map(function (d, i) {
          return (
            '<tr>' +
            '<td>' + (i + 1) + '</td>' +
            '<td><code>' + escHtml(d.layer) + '</code></td>' +
            '<td>' + escHtml(d.type) + '</td>' +
            '<td>' + fmtNum(d.widthMm, 1) + ' × ' + fmtNum(d.heightMm, 1) + ' mm</td>' +
            '<td>' + fmtNum(d.lengthMm, 1) + ' mm</td>' +
            '<td>(' + fmtNum(d.cxMm, 1) + '; ' + fmtNum(d.cyMm, 1) + ')</td>' +
            '</tr>'
          );
        }).join('');
        dupParts.push(
          '<table><thead><tr><th>#</th><th>Layer</th><th>Loại</th><th>Kích thước (mm)</th><th>Chu vi/Dài</th><th>Tâm (mm)</th></tr></thead><tbody>' +
          dupRows + '</tbody></table>' +
          (rep.dupSameLayer.length > 80 ? '<p class="dxf-muted">Hiển thị 80/' + fmtInt(rep.dupSameLayer.length) + ' cặp trùng cùng layer.</p>' : '')
        );
      }
      var pairKeys = Object.keys(rep.crossLayerPairs);
      if (pairKeys.length > 0) {
        var pairList = pairKeys.map(function (k) {
          return '<li><code>' + escHtml(k) + '</code>: ' + fmtInt(rep.crossLayerPairs[k]) + ' đối tượng trùng tọa độ</li>';
        }).join('');
        dupParts.push(
          '<div class="dxf-info-box"><strong>Trùng tọa độ khác layer (' + fmtInt(rep.dupCrossLayer.length) + ' cặp):</strong>' +
          '<p>Thường gặp khi file đã xử lý qua DXF TO NC PLUS vẫn giữ layer gốc (ví dụ <code>OLD_ABF_CUTTING_LINES</code>) cùng layer mới (<code>_ABF_CUT_CHONG_VANG</code> hoặc <code>NEW_ABF_CUTTING_LINES</code>). Kiểm tra lại khi chọn layer xuất dao trong Aspire để không cắt đúp.</p>' +
          '<ul>' + pairList + '</ul></div>'
        );
      }
      dupWrap.innerHTML = dupParts.join('');

      // Bảng Chi tiết nhỏ < 0.05 m²
      var smallWrap = document.getElementById('dxf-small-detail');
      if (rep.smallParts.length === 0) {
        smallWrap.innerHTML =
          '<p class="dxf-ok-box">Không có chi tiết cắt nào nhỏ hơn 0,05 m² (50.000 mm²) trong tổng số ' +
          fmtInt(rep.totalCutParts) + ' chi tiết kiểm tra.</p>';
      } else {
        var spRows = rep.smallParts.slice(0, 100).map(function (sp, i) {
          var badge = sp.highRisk
            ? '<span class="dxf-tag dxf-tag--danger">Dễ văng phôi</span>'
            : '<span class="dxf-tag dxf-tag--warn">Cần lưu ý</span>';
          return (
            '<tr>' +
            '<td>' + (i + 1) + '</td>' +
            '<td><code>' + escHtml(sp.layer) + '</code></td>' +
            '<td>' + fmtNum(sp.widthMm, 1) + ' × ' + fmtNum(sp.heightMm, 1) + ' mm</td>' +
            '<td><strong>' + fmtNum(sp.areaM2, 4) + ' m²</strong> <span class="dxf-muted">(' + fmtInt(Math.round(sp.areaMm2)) + ' mm²)</span></td>' +
            '<td>' + badge + '</td>' +
            '</tr>'
          );
        }).join('');
        smallWrap.innerHTML =
          '<p class="dxf-muted">Các chi tiết cắt đứt dưới 0,05 m² (500 cm²) thường ít diện tích bám bàn hút chân không, dễ xê dịch hoặc văng khi dao cắt gần đứt.</p>' +
          '<table><thead><tr><th>#</th><th>Layer</th><th>Kích thước (R × D)</th><th>Diện tích</th><th>Đánh giá</th></tr></thead><tbody>' +
          spRows + '</tbody></table>' +
          (rep.smallParts.length > 100 ? '<p class="dxf-muted">Hiển thị 100/' + fmtInt(rep.smallParts.length) + ' chi tiết nhỏ nhất.</p>' : '');
      }

      viewer.setShowLabels(showLabelsCb ? showLabelsCb.checked : false);
      viewer.setReport(rep);
      renderBatchList();
    }

    function reanalyzeAll() {
      if (!loadedFiles.length) return;
      var opts = getOpts();
      for (var i = 0; i < loadedFiles.length; i++) {
        try {
          loadedFiles[i].report = analyzeDxfText(loadedFiles[i].text, loadedFiles[i].name, opts);
          loadedFiles[i].error = null;
        } catch (err) {
          loadedFiles[i].report = null;
          loadedFiles[i].error = err && err.message ? err.message : String(err);
        }
      }
      renderActiveReport();
    }

    function handleFiles(fileList) {
      var arr = Array.prototype.slice.call(fileList || []).filter(function (f) {
        return /\.dxf$/i.test(f.name) || f.type === 'image/vnd.dxf' || f.type === 'application/dxf' || f.type === '';
      });
      if (!arr.length) {
        setStatus('Vui lòng chọn tệp có đuôi .dxf.', true);
        return;
      }
      setStatus('Đang đọc ' + arr.length + ' tệp DXF ngay trên trình duyệt...', false);
      var opts = getOpts();
      var results = new Array(arr.length);
      var done = 0;

      arr.forEach(function (file, idx) {
        var reader = new FileReader();
        reader.onload = function () {
          var text = String(reader.result || '');
          try {
            var rep = analyzeDxfText(text, file.name, opts);
            results[idx] = { name: file.name, size: file.size, text: text, report: rep, error: null };
          } catch (err) {
            results[idx] = { name: file.name, size: file.size, text: text, report: null, error: err && err.message ? err.message : String(err) };
          }
          done++;
          if (done === arr.length) {
            loadedFiles = results;
            activeIndex = 0;
            renderActiveReport();
            try {
              var r0 = loadedFiles[0] && loadedFiles[0].report;
              if (r0 && typeof global.gtag === 'function') {
                global.gtag('event', 'dxf_check', {
                  file_count: loadedFiles.length,
                  layers: r0.activeLayerCount,
                  open_paths: r0.openPaths.length,
                  duplicates: r0.dupSameLayer.length,
                  small_parts: r0.smallParts.length
                });
              }
            } catch (_) {}
          }
        };
        reader.onerror = function () {
          results[idx] = { name: file.name, size: file.size, text: '', report: null, error: 'Không đọc được tệp từ máy.' };
          done++;
          if (done === arr.length) {
            loadedFiles = results;
            activeIndex = 0;
            renderActiveReport();
          }
        };
        reader.readAsText(file, 'UTF-8');
      });
    }

    // Sự kiện chọn / kéo thả file
    pickBtn.addEventListener('click', function () { fileInput.click(); });
    dropzone.addEventListener('click', function (e) {
      if (e.target === pickBtn || e.target === sampleBtn || e.target.closest('button')) return;
      fileInput.click();
    });
    dropzone.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fileInput.click();
      }
    });
    fileInput.addEventListener('change', function () {
      if (fileInput.files && fileInput.files.length) {
        var picked = Array.prototype.slice.call(fileInput.files);
        fileInput.value = '';
        handleFiles(picked);
      }
    });

    ['dragenter', 'dragover'].forEach(function (evName) {
      dropzone.addEventListener(evName, function (e) {
        e.preventDefault();
        e.stopPropagation();
        dropzone.classList.add('is-drag');
      });
    });
    ['dragleave', 'drop'].forEach(function (evName) {
      dropzone.addEventListener(evName, function (e) {
        e.preventDefault();
        e.stopPropagation();
        dropzone.classList.remove('is-drag');
      });
    });
    dropzone.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
        handleFiles(e.dataTransfer.files);
      }
    });

    sampleBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      var txt = makeSampleDxf();
      loadedFiles = [{
        name: 'mau-minh-hoa-1220x2440.dxf',
        size: txt.length,
        text: txt,
        report: analyzeDxfText(txt, 'mau-minh-hoa-1220x2440.dxf', getOpts()),
        error: null
      }];
      activeIndex = 0;
      renderActiveReport();
    });

    if (unitSelect) unitSelect.addEventListener('change', reanalyzeAll);
    if (incAuxCb) incAuxCb.addEventListener('change', reanalyzeAll);
    if (showLabelsCb) {
      showLabelsCb.addEventListener('change', function () {
        viewer.setShowLabels(showLabelsCb.checked);
      });
    }

    batchBody.addEventListener('click', function (e) {
      var tr = e.target.closest('[data-idx]');
      if (!tr) return;
      var idx = Number(tr.getAttribute('data-idx'));
      if (idx >= 0 && idx < loadedFiles.length) {
        activeIndex = idx;
        renderActiveReport();
      }
    });

    if (zoomInBtn) zoomInBtn.addEventListener('click', function () { viewer.zoomIn(); });
    if (zoomOutBtn) zoomOutBtn.addEventListener('click', function () { viewer.zoomOut(); });
    if (zoomResetBtn) zoomResetBtn.addEventListener('click', function () { viewer.reset(); });

    if (copyBtn) {
      copyBtn.addEventListener('click', function () {
        if (activeIndex < 0 || !loadedFiles[activeIndex] || !loadedFiles[activeIndex].report) return;
        var summary = buildPlainTextSummary(loadedFiles[activeIndex].report);
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(summary).then(function () {
            copyBtn.textContent = 'Đã sao chép tóm tắt';
            setTimeout(function () { copyBtn.textContent = 'Sao chép tóm tắt'; }, 2200);
          }).catch(function () {
            setStatus('Không sao chép tự động được trên trình duyệt này.', true);
          });
        }
      });
    }
  }

  global.AiCheckDxf = {
    analyzeDxfText: analyzeDxfText,
    makeSampleDxf: makeSampleDxf,
    buildPlainTextSummary: buildPlainTextSummary,
    SMALL_PART_THRESHOLD_M2: SMALL_PART_THRESHOLD_M2
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initUI);
    } else {
      initUI();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
