'use strict';

// Pure math engine for 2D <-> 3D polyhedron net folding, overlap detection,
// opposite-face checking, and glue-tab pairing. Zero external dependencies.
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NetFoldEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const EPS = 1e-6;

  // --- Vector / Matrix helpers ---
  const vAdd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const vSub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const vScale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const vDot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const vCross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
  const vLen = a => Math.hypot(a[0], a[1], a[2]);
  const vNorm = a => {
    const l = vLen(a);
    return l < EPS ? [0, 0, 0] : [a[0] / l, a[1] / l, a[2] / l];
  };
  const vDist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  // Rotate point p around directed axis (a -> b) by angle (right-hand rule)
  function rotateAroundAxis(p, a, b, angle) {
    if (Math.abs(angle) < 1e-12) return [p[0], p[1], p[2]];
    const u = vNorm(vSub(b, a));
    const r = vSub(p, a);
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const uxR = vCross(u, r);
    const uDotR = vDot(u, r);
    const rotated = [
      r[0] * c + uxR[0] * s + u[0] * uDotR * (1 - c),
      r[1] * c + uxR[1] * s + u[1] * uDotR * (1 - c),
      r[2] * c + uxR[2] * s + u[2] * uDotR * (1 - c)
    ];
    return vAdd(a, rotated);
  }

  function polyCenter(verts) {
    let x = 0, y = 0, z = 0;
    for (const v of verts) { x += v[0]; y += v[1]; z += v[2]; }
    const n = verts.length || 1;
    return [x / n, y / n, z / n];
  }

  function polyNormal(verts) {
    const e1 = vSub(verts[1], verts[0]);
    const e2 = vSub(verts[2], verts[0]);
    return vNorm(vCross(e1, e2));
  }

  function pointDist2D(p1, p2) {
    return Math.hypot(p1[0] - p2[0], p1[1] - p2[1]);
  }

  // Ensure consistent CCW winding in 2D plane (so normal points +Z).
  function signedArea2D(pts) {
    let s = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      s += a[0] * b[1] - b[0] * a[1];
    }
    return s / 2;
  }

  // Compute hinge rotation sign so a child face starting at z=0 folds UP toward +Z.
  // Given parent's CCW edge from A to B (child sits on the RIGHT side of A->B in 2D,
  // i.e. outside parent), rotating child around A->B by -angle lifts the child toward +Z.
  // We verify explicitly with the child centroid!
  function foldChildAngleSign(parentVerts2D, childVerts2D, a2D, b2D) {
    const a3 = [a2D[0], a2D[1], 0];
    const b3 = [b2D[0], b2D[1], 0];
    const c = polyCenter(childVerts2D.map(p => [p[0], p[1], 0]));
    const plus = rotateAroundAxis(c, a3, b3, 0.25);
    const minus = rotateAroundAxis(c, a3, b3, -0.25);
    return plus[2] >= minus[2] ? 1 : -1;
  }

  // --- Grid net builder (for unit cubes & decoys) ---
  function buildGridNet(meta, cells) {
    const map = new Map();
    const faces = cells.map(([gx, gy], idx) => {
      // Y goes down in screen coords, up in math coords; invert gy so visual matches grid.
      const x = gx, y = -gy;
      const verts = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]];
      const face = { id: idx, label: String(idx + 1), gx, gy, verts2D: verts, shape: 'square', w: 1, h: 1 };
      map.set(gx + ',' + gy, idx);
      return face;
    });

    // Pick a central root face (prefer grid cell closest to centroid)
    const avgX = cells.reduce((s, c) => s + c[0], 0) / cells.length;
    const avgY = cells.reduce((s, c) => s + c[1], 0) / cells.length;
    let rootId = 0;
    let bestD = Infinity;
    cells.forEach(([gx, gy], idx) => {
      const d = (gx - avgX) ** 2 + (gy - avgY) ** 2;
      if (d < bestD) { bestD = d; rootId = idx; }
    });

    // BFS spanning tree of shared edges
    const visited = new Set([rootId]);
    const queue = [rootId];
    const parentOf = new Map();
    const childrenOf = new Map(faces.map(f => [f.id, []]));
    const hinges = [];
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];

    while (queue.length) {
      const pid = queue.shift();
      const pf = faces[pid];
      for (const [dx, dy] of dirs) {
        const key = (pf.gx + dx) + ',' + (pf.gy + dy);
        if (!map.has(key)) continue;
        const cid = map.get(key);
        if (visited.has(cid)) continue;
        visited.add(cid);
        queue.push(cid);
        const cf = faces[cid];
        // Find shared edge (2 matching corners)
        const shared = pf.verts2D.filter(pv => cf.verts2D.some(cv => pointDist2D(pv, cv) < EPS));
        if (shared.length !== 2) continue;
        const [a, b] = shared;
        const sign = foldChildAngleSign(pf.verts2D, cf.verts2D, a, b);
        const hinge = {
          parent: pid,
          child: cid,
          a2D: a,
          b2D: b,
          angle: sign * (Math.PI / 2)
        };
        parentOf.set(cid, hinge);
        childrenOf.get(pid).push(hinge);
        hinges.push(hinge);
      }
    }

    return finalizeNet({ ...meta, rootId, faces, hinges, parentOf, childrenOf, expectedFaces: 6, expectedOppositePairs: 3 });
  }

  // --- General polygon net builder (for Cuboid & Triangular Prism) ---
  function buildPolyNet(meta, faceDefs, connections) {
    const faces = faceDefs.map((d, idx) => {
      const verts = d.verts2D.slice();
      if (signedArea2D(verts) < 0) verts.reverse();
      return {
        id: idx,
        label: String(idx + 1),
        verts2D: verts,
        shape: d.shape || 'poly',
        group: d.group || ''
      };
    });

    const parentOf = new Map();
    const childrenOf = new Map(faces.map(f => [f.id, []]));
    const hinges = [];

    for (const conn of connections) {
      const pf = faces[conn.parent];
      const cf = faces[conn.child];
      const shared = pf.verts2D.filter(pv => cf.verts2D.some(cv => pointDist2D(pv, cv) < 1e-4));
      if (shared.length !== 2) {
        throw Error(`Shared edge missing between ${conn.parent} and ${conn.child} in ${meta.id}`);
      }
      const [a, b] = shared;
      const sign = foldChildAngleSign(pf.verts2D, cf.verts2D, a, b);
      const hinge = {
        parent: conn.parent,
        child: conn.child,
        a2D: a,
        b2D: b,
        angle: sign * conn.angle
      };
      parentOf.set(conn.child, hinge);
      childrenOf.get(conn.parent).push(hinge);
      hinges.push(hinge);
    }

    return finalizeNet({
      ...meta,
      rootId: meta.rootId ?? 0,
      faces,
      hinges,
      parentOf,
      childrenOf,
      expectedFaces: meta.expectedFaces,
      expectedOppositePairs: meta.expectedOppositePairs
    });
  }

  // --- Compute 3D vertices for every face at fold parameter t in [0, 1] ---
  function poseFaces(net, t) {
    const clamped = Math.max(0, Math.min(1, t));
    const posed = new Array(net.faces.length);

    function applyChain(faceId, verts3D) {
      let cur = faceId;
      let out = verts3D;
      while (net.parentOf.has(cur)) {
        const h = net.parentOf.get(cur);
        const a = [h.a2D[0], h.a2D[1], 0];
        const b = [h.b2D[0], h.b2D[1], 0];
        const ang = h.angle * clamped;
        out = out.map(p => rotateAroundAxis(p, a, b, ang));
        cur = h.parent;
      }
      return out;
    }

    for (const face of net.faces) {
      const base = face.verts2D.map(p => [p[0], p[1], 0]);
      posed[face.id] = applyChain(face.id, base);
    }

    // Center the posed model smoothly around origin (0,0,0) so camera orbit stays balanced.
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    for (const verts of posed) {
      for (const [x, y, z] of verts) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
    }
    const shift = [-(minX + maxX) / 2, -(minY + maxY) / 2, -(minZ + maxZ) / 2];
    const centered = posed.map(verts => verts.map(p => [p[0] + shift[0], p[1] + shift[1], p[2] + shift[2]]));
    return { verts3D: centered, shift, bounds3D: { minX, maxX, minY, maxY, minZ, maxZ } };
  }

  // --- Analyze overlaps & opposite faces at full fold (t = 1) ---
  function analyzeFold(net, t = 1) {
    const { verts3D } = poseFaces(net, t);
    const centers = verts3D.map(polyCenter);
    const normals = verts3D.map(polyNormal);

    // Overlap pairs: two faces whose 3D centers nearly coincide
    const overlaps = [];
    const overlappingFaceIds = new Set();
    const minDistThreshold = net.solid === 'prism' ? 0.22 : 0.18;
    for (let i = 0; i < centers.length; i++) {
      for (let j = i + 1; j < centers.length; j++) {
        const d = vDist(centers[i], centers[j]);
        if (d < minDistThreshold) {
          overlaps.push([i, j]);
          overlappingFaceIds.add(i);
          overlappingFaceIds.add(j);
        }
      }
    }

    // Opposite pairs: for valid closed solids, faces with opposite normals and roughly parallel centers
    const oppositePairs = [];
    const used = new Set();
    const isClosedNow = overlaps.length === 0 &&
      (function () {
        const s = [];
        for (let k = 0; k < centers.length; k++) {
          if (!s.some(p => vDist(p, centers[k]) < minDistThreshold)) s.push(centers[k]);
        }
        return Math.max(0, net.expectedFaces - s.length) === 0 && net.faces.length === net.expectedFaces;
      })();
    if (isClosedNow && t >= 0.999) {
      for (let i = 0; i < centers.length; i++) {
        if (used.has(i)) continue;
        if (net.solid === 'prism' && net.faces[i].shape !== 'triangle') continue;
        for (let j = i + 1; j < centers.length; j++) {
          if (used.has(j)) continue;
          if (net.solid === 'prism' && net.faces[j].shape !== 'triangle') continue;
          const dot = vDot(normals[i], normals[j]);
          if (dot < -0.95) {
            const delta = vNorm(vSub(centers[j], centers[i]));
            if (Math.abs(vDot(delta, normals[i])) > 0.95) {
              oppositePairs.push([i, j]);
              used.add(i);
              used.add(j);
              break;
            }
          }
        }
      }
    }

    // Robust distinct slot count
    const slots = [];
    for (let i = 0; i < centers.length; i++) {
      if (!slots.some(s => vDist(s, centers[i]) < minDistThreshold)) slots.push(centers[i]);
    }
    const missingCount = Math.max(0, net.expectedFaces - slots.length);

    return {
      overlaps,
      overlappingFaceIds,
      occupiedSlots: slots.length,
      missingCount,
      oppositePairs,
      closed: overlaps.length === 0 && missingCount === 0 && net.faces.length === net.expectedFaces
    };
  }

  // --- Finalize net metadata: bounding box, free edges, glue tabs, opposite map ---
  function finalizeNet(net) {
    // 2D bounding box
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const f of net.faces) {
      for (const [x, y] of f.verts2D) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
    net.bounds2D = { minX, maxX, minY, maxY, width: maxX - minX, height: maxY - minY };

    // Collect hinge edges so we can separate fold lines from cut lines
    const isSameEdge2D = (a1, b1, a2, b2) =>
      (pointDist2D(a1, a2) < 1e-4 && pointDist2D(b1, b2) < 1e-4) ||
      (pointDist2D(a1, b2) < 1e-4 && pointDist2D(b1, a2) < 1e-4);

    const foldEdges = net.hinges.map(h => ({ a2D: h.a2D, b2D: h.b2D, parent: h.parent, child: h.child }));
    const freeEdges = [];
    const freeEdgeIndexByFace = [];

    for (const f of net.faces) {
      const n = f.verts2D.length;
      const list = [];
      for (let i = 0; i < n; i++) {
        const a2D = f.verts2D[i];
        const b2D = f.verts2D[(i + 1) % n];
        const isHinge = foldEdges.some(he => isSameEdge2D(a2D, b2D, he.a2D, he.b2D));
        if (!isHinge) {
          const edge = { faceId: f.id, edgeIdx: i, a2D, b2D };
          list.push(freeEdges.length);
          freeEdges.push(edge);
        }
      }
      freeEdgeIndexByFace.push(list);
    }

    // Compute full-fold analysis & opposite pairs
    const fullPose = poseFaces(net, 1);
    const fullAnalysis = analyzeFold(net, 1);
    net.valid = fullAnalysis.closed;
    net.analysisFull = fullAnalysis;
    net.oppositePairs = fullAnalysis.oppositePairs;
    net.oppositeOf = new Map();
    for (const [a, b] of fullAnalysis.oppositePairs) {
      net.oppositeOf.set(a, b);
      net.oppositeOf.set(b, a);
    }

    // Compute glue tabs by matching free edges that meet at t = 1
    // Compute 3D endpoints of every free edge
    const free3D = freeEdges.map(e => {
      const verts = fullPose.verts3D[e.faceId];
      const n = verts.length;
      return { a3: verts[e.edgeIdx], b3: verts[(e.edgeIdx + 1) % n] };
    });

    const isSameEdge3D = (e1, e2) =>
      (vDist(e1.a3, e2.a3) < 0.025 && vDist(e1.b3, e2.b3) < 0.025) ||
      (vDist(e1.a3, e2.b3) < 0.025 && vDist(e1.b3, e2.a3) < 0.025);

    const paired = new Set();
    const glueTabs = [];
    // Compute outward normal in 2D for CCW face polygon
    for (let i = 0; i < freeEdges.length; i++) {
      if (paired.has(i)) continue;
      let matchIdx = -1;
      for (let j = i + 1; j < freeEdges.length; j++) {
        if (paired.has(j)) continue;
        if (freeEdges[i].faceId === freeEdges[j].faceId) continue;
        if (isSameEdge3D(free3D[i], free3D[j])) {
          matchIdx = j;
          break;
        }
      }
      if (matchIdx !== -1 || !net.valid) {
        // For invalid decoy nets, still avoid doubling adjacent coplanar edges
        const e = freeEdges[i];
        if (matchIdx !== -1) {
          paired.add(i);
          paired.add(matchIdx);
        }
        if (matchIdx === -1) continue; // Only put glue tabs on real seam pairs
        const dx = e.b2D[0] - e.a2D[0];
        const dy = e.b2D[1] - e.a2D[1];
        const len = Math.hypot(dx, dy);
        if (len < EPS) continue;
        // For CCW polygon, outward unit normal of edge A->B is (dy/len, -dx/len)
        const nx = dy / len, ny = -dx / len;
        const ux = dx / len, uy = dy / len;
        const tabDepth = Math.min(0.24, len * 0.24);
        const inset = Math.min(tabDepth * 0.85, len * 0.22);
        const p0 = e.a2D;
        const p1 = [e.a2D[0] + ux * inset + nx * tabDepth, e.a2D[1] + uy * inset + ny * tabDepth];
        const p2 = [e.b2D[0] - ux * inset + nx * tabDepth, e.b2D[1] - uy * inset + ny * tabDepth];
        const p3 = e.b2D;

        // Avoid placing a tab if it overlaps another face interior in 2D
        const mid = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
        const hitsFace = net.faces.some(f => f.id !== e.faceId && pointInPoly2D(mid, f.verts2D));
        if (hitsFace) {
          // Try putting tab on the partner edge instead
          const alt = freeEdges[matchIdx];
          const adx = alt.b2D[0] - alt.a2D[0];
          const ady = alt.b2D[1] - alt.a2D[1];
          const alen = Math.hypot(adx, ady);
          const anx = ady / alen, any = -adx / alen;
          const aux = adx / alen, auy = ady / alen;
          const ap1 = [alt.a2D[0] + aux * inset + anx * tabDepth, alt.a2D[1] + auy * inset + any * tabDepth];
          const ap2 = [alt.b2D[0] - aux * inset + anx * tabDepth, alt.b2D[1] - auy * inset + any * tabDepth];
          const amid = [(ap1[0] + ap2[0]) / 2, (ap1[1] + ap2[1]) / 2];
          if (!net.faces.some(f => f.id !== alt.faceId && pointInPoly2D(amid, f.verts2D))) {
            glueTabs.push({ faceId: alt.faceId, a2D: alt.a2D, b2D: alt.b2D, quad: [alt.a2D, ap1, ap2, alt.b2D] });
          }
        } else {
          glueTabs.push({ faceId: e.faceId, a2D: p0, b2D: p3, quad: [p0, p1, p2, p3] });
        }
      }
    }

    // Recompute print bounds including glue tabs
    let pMinX = minX, pMaxX = maxX, pMinY = minY, pMaxY = maxY;
    for (const tab of glueTabs) {
      for (const [x, y] of tab.quad) {
        if (x < pMinX) pMinX = x; if (x > pMaxX) pMaxX = x;
        if (y < pMinY) pMinY = y; if (y > pMaxY) pMaxY = y;
      }
    }

    net.foldEdges = foldEdges;
    net.freeEdges = freeEdges;
    net.glueTabs = glueTabs;
    net.printBounds2D = {
      minX: pMinX, maxX: pMaxX, minY: pMinY, maxY: pMaxY,
      width: pMaxX - pMinX, height: pMaxY - pMinY
    };

    // Check which 2D edges are shared between two faces without being hinges (slit / cut seams)
    return net;
  }

  function pointInPoly2D(pt, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1];
      const xj = poly[j][0], yj = poly[j][1];
      const intersect = ((yi > pt[1]) !== (yj > pt[1])) &&
        (pt[0] < (xj - xi) * (pt[1] - yi) / ((yj - yi) || 1e-12) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  // Canonical D4 signature for verifying uniqueness of the 11 cube nets
  function canonicalGridSignature(cells) {
    const norms = [];
    for (let flip = 0; flip < 2; flip++) {
      for (let rot = 0; rot < 4; rot++) {
        const transformed = cells.map(([gx, gy]) => {
          let x = flip ? -gx : gx;
          let y = gy;
          for (let r = 0; r < rot; r++) {
            const nx = -y;
            y = x;
            x = nx;
          }
          return [x, y];
        });
        const minX = Math.min(...transformed.map(c => c[0]));
        const minY = Math.min(...transformed.map(c => c[1]));
        const sorted = transformed
          .map(([x, y]) => [x - minX, y - minY])
          .sort((a, b) => a[1] - b[1] || a[0] - b[0]);
        norms.push(sorted.map(([x, y]) => x + ':' + y).join('|'));
      }
    }
    norms.sort();
    return norms[0];
  }

  // --- Build the complete library of 17 nets ---
  function createLibrary() {
    const list = [
      // === 11 Valid Cube Nets ===
      // 1-4-1 family (6)
      buildGridNet({ id: 'cube-01', category: 'cube', solid: 'cube', family: '1-4-1', code: 'C01' },
        [[1, 0], [0, 1], [1, 1], [2, 1], [3, 1], [1, 2]]),
      buildGridNet({ id: 'cube-02', category: 'cube', solid: 'cube', family: '1-4-1', code: 'C02' },
        [[0, 0], [0, 1], [1, 1], [2, 1], [3, 1], [0, 2]]),
      buildGridNet({ id: 'cube-03', category: 'cube', solid: 'cube', family: '1-4-1', code: 'C03' },
        [[0, 0], [0, 1], [1, 1], [2, 1], [3, 1], [1, 2]]),
      buildGridNet({ id: 'cube-04', category: 'cube', solid: 'cube', family: '1-4-1', code: 'C04' },
        [[0, 0], [0, 1], [1, 1], [2, 1], [3, 1], [2, 2]]),
      buildGridNet({ id: 'cube-05', category: 'cube', solid: 'cube', family: '1-4-1', code: 'C05' },
        [[0, 0], [0, 1], [1, 1], [2, 1], [3, 1], [3, 2]]),
      buildGridNet({ id: 'cube-06', category: 'cube', solid: 'cube', family: '1-4-1', code: 'C06' },
        [[1, 0], [0, 1], [1, 1], [2, 1], [3, 1], [2, 2]]),
      // 2-3-1 family (3)
      buildGridNet({ id: 'cube-07', category: 'cube', solid: 'cube', family: '2-3-1', code: 'C07' },
        [[0, 0], [1, 0], [1, 1], [2, 1], [3, 1], [1, 2]]),
      buildGridNet({ id: 'cube-08', category: 'cube', solid: 'cube', family: '2-3-1', code: 'C08' },
        [[0, 0], [1, 0], [1, 1], [2, 1], [3, 1], [2, 2]]),
      buildGridNet({ id: 'cube-09', category: 'cube', solid: 'cube', family: '2-3-1', code: 'C09' },
        [[0, 0], [1, 0], [1, 1], [2, 1], [3, 1], [3, 2]]),
      // 2-2-2 family (1)
      buildGridNet({ id: 'cube-10', category: 'cube', solid: 'cube', family: '2-2-2', code: 'C10' },
        [[0, 0], [1, 0], [1, 1], [2, 1], [2, 2], [3, 2]]),
      // 3-3 family (1)
      buildGridNet({ id: 'cube-11', category: 'cube', solid: 'cube', family: '3-3', code: 'C11' },
        [[0, 0], [1, 0], [2, 0], [2, 1], [3, 1], [4, 1]]),

      // === 4 Invalid / Decoy Cube Nets (guaranteed overlap when folded!) ===
      buildGridNet({ id: 'decoy-01', category: 'decoy', solid: 'cube', family: 'invalid', code: 'X01' },
        [[0, 0], [1, 0], [0, 1], [1, 1], [2, 1], [3, 1]]), // 2x2 block ("田" shape)
      buildGridNet({ id: 'decoy-02', category: 'decoy', solid: 'cube', family: 'invalid', code: 'X02' },
        [[0, 0], [2, 0], [0, 1], [1, 1], [2, 1], [3, 1]]), // Two wings on same side
      buildGridNet({ id: 'decoy-03', category: 'decoy', solid: 'cube', family: 'invalid', code: 'X03' },
        [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0]]), // 1x6 strip
      buildGridNet({ id: 'decoy-04', category: 'decoy', solid: 'cube', family: 'invalid', code: 'X04' },
        [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1]])  // 3x2 rectangle
    ];

    // === Cuboid Example (1-4-1 rectangular prism) ===
    // Dimensions: L = 1.45 (front/back width), W = 0.92 (side width), H = 0.68 (body height)
    const L = 1.45, W = 0.92, H = 0.68;
    const rect = (x0, y0, w, h, group) => ({
      shape: 'rect',
      group,
      verts2D: [[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]]
    });
    list.push(buildPolyNet(
      { id: 'cuboid-01', category: 'other', solid: 'cuboid', family: '1-4-1', code: 'B01', rootId: 1, expectedFaces: 6, expectedOppositePairs: 3 },
      [
        rect(0, 0, W, H, 'side'),                 // 0: Left side (W x H)
        rect(W, 0, L, H, 'front'),                // 1: Front (L x H) [root]
        rect(W + L, 0, W, H, 'side'),             // 2: Right side (W x H)
        rect(W + L + W, 0, L, H, 'front'),        // 3: Back (L x H)
        rect(W, H, L, W, 'base'),                 // 4: Top (L x W)
        rect(W, -W, L, W, 'base')                 // 5: Bottom (L x W)
      ],
      [
        { parent: 1, child: 0, angle: Math.PI / 2 },
        { parent: 1, child: 2, angle: Math.PI / 2 },
        { parent: 2, child: 3, angle: Math.PI / 2 },
        { parent: 1, child: 4, angle: Math.PI / 2 },
        { parent: 1, child: 5, angle: Math.PI / 2 }
      ]
    ));

    // === Triangular Prism Example (equilateral bases, 3 rectangular sides) ===
    const S = 1.05; // Equilateral triangle side length
    const PL = 1.42; // Prism length (height of rectangular side)
    const triH = S * Math.sqrt(3) / 2;
    list.push(buildPolyNet(
      { id: 'prism-01', category: 'other', solid: 'prism', family: '3-side', code: 'T01', rootId: 1, expectedFaces: 5, expectedOppositePairs: 1 },
      [
        rect(0, 0, S, PL, 'side'),                // 0: Left rectangle
        rect(S, 0, S, PL, 'side'),                // 1: Center rectangle [root]
        rect(2 * S, 0, S, PL, 'side'),            // 2: Right rectangle
        { shape: 'triangle', group: 'base', verts2D: [[S, PL], [2 * S, PL], [1.5 * S, PL + triH]] },  // 3: Top triangle
        { shape: 'triangle', group: 'base', verts2D: [[S, 0], [1.5 * S, -triH], [2 * S, 0]] }         // 4: Bottom triangle
      ],
      [
        { parent: 1, child: 0, angle: (2 * Math.PI) / 3 },
        { parent: 1, child: 2, angle: (2 * Math.PI) / 3 },
        { parent: 1, child: 3, angle: Math.PI / 2 },
        { parent: 1, child: 4, angle: Math.PI / 2 }
      ]
    ));

    return list;
  }

  const LIBRARY = createLibrary();
  const BY_ID = new Map(LIBRARY.map(n => [n.id, n]));

  return {
    LIBRARY,
    BY_ID,
    poseFaces,
    analyzeFold,
    polyCenter,
    polyNormal,
    pointInPoly2D,
    canonicalGridSignature,
    vAdd, vSub, vScale, vDot, vCross, vLen, vNorm, vDist
  };
});
