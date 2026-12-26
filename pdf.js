'use strict';

// Pure JS A4 Vector PDF 1.4 generator for printable cut-and-fold templates.
// Zero external dependencies. Supports cut lines, dashed mountain folds,
// angled glue tabs with hatch marks, optional tinted face colors, scale bar,
// and an optional rasterized header banner (for crisp CJK / multilingual titles).
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NetFoldPDF = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const MM_TO_PT = 72 / 25.4;

  function hexToRgb01(hex) {
    const clean = (hex || '').replace('#', '');
    if (clean.length !== 6) return [0.96, 0.95, 0.92];
    return [
      parseInt(clean.slice(0, 2), 16) / 255,
      parseInt(clean.slice(2, 4), 16) / 255,
      parseInt(clean.slice(4, 6), 16) / 255
    ];
  }

  // Blend color lightly onto white paper so home inkjet printing stays crisp & economical
  function tintColor(hex, alpha = 0.24) {
    const [r, g, b] = hexToRgb01(hex);
    return [
      1 - (1 - r) * alpha,
      1 - (1 - g) * alpha,
      1 - (1 - b) * alpha
    ];
  }

  const fmt = n => n.toFixed(2);
  const rgbFill = ([r, g, b]) => `${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg`;
  const rgbStroke = ([r, g, b]) => `${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} RG`;

  function escapePdfText(str) {
    return String(str || '')
      .replace(/[^\x20-\x7E]/g, ' ')
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)');
  }

  function encodeLatin1Bytes(str) {
    const bytes = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) bytes[i] = str.charCodeAt(i) & 0xff;
    return bytes;
  }

  function concatBytes(chunks) {
    let total = 0;
    for (const c of chunks) total += c.length;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }

  // Optional browser-only canvas banner to render Unicode/CJK title cleanly inside PDF
  function renderHeaderImage(title, subtitle, widthPt) {
    if (typeof document === 'undefined') return null;
    try {
      const scale = 3;
      const wPx = Math.round(widthPt * scale);
      const hPx = Math.round(44 * scale);
      const canvas = document.createElement('canvas');
      canvas.width = wPx;
      canvas.height = hPx;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, wPx, hPx);
      ctx.fillStyle = '#222b24';
      ctx.font = `600 ${Math.round(16 * scale)}px "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", system-ui, sans-serif`;
      ctx.textBaseline = 'top';
      ctx.fillText(title, 0, Math.round(2 * scale));
      ctx.fillStyle = '#5c685f';
      ctx.font = `400 ${Math.round(9.5 * scale)}px "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", system-ui, sans-serif`;
      ctx.fillText(subtitle, 0, Math.round(24 * scale));
      // Subtle rule at bottom
      ctx.fillStyle = '#cfd4cc';
      ctx.fillRect(0, hPx - Math.round(1 * scale), wPx, Math.round(0.8 * scale));

      const img = ctx.getImageData(0, 0, wPx, hPx).data;
      const rgb = new Uint8Array(wPx * hPx * 3);
      for (let i = 0, j = 0; i < img.length; i += 4, j += 3) {
        rgb[j] = img[i];
        rgb[j + 1] = img[i + 1];
        rgb[j + 2] = img[i + 2];
      }
      return { width: wPx, height: hPx, widthPt, heightPt: 44, rgb };
    } catch {
      return null;
    }
  }

  function renderLegendImage(legendText, widthPt) {
    if (typeof document === 'undefined') return null;
    try {
      const scale = 3;
      const wPx = Math.round(widthPt * scale);
      const hPx = Math.round(18 * scale);
      const canvas = document.createElement('canvas');
      canvas.width = wPx;
      canvas.height = hPx;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, wPx, hPx);
      ctx.fillStyle = '#4e5951';
      ctx.font = `400 ${Math.round(8.2 * scale)}px "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", system-ui, sans-serif`;
      ctx.textBaseline = 'middle';
      ctx.fillText(legendText, 0, hPx / 2);
      const img = ctx.getImageData(0, 0, wPx, hPx).data;
      const rgb = new Uint8Array(wPx * hPx * 3);
      for (let i = 0, j = 0; i < img.length; i += 4, j += 3) {
        rgb[j] = img[i];
        rgb[j + 1] = img[i + 1];
        rgb[j + 2] = img[i + 2];
      }
      return { width: wPx, height: hPx, widthPt, heightPt: 18, rgb };
    } catch {
      return null;
    }
  }

  function buildPdfBytes(net, options = {}) {
    const faceColors = options.faceColors || [];
    const palette = options.palette || ['#4a6fa5', '#c26d4a', '#4c7c63', '#c79a3b'];
    const showNumbers = options.showNumbers !== false;
    const showTabs = options.showTabs !== false;
    const title = options.title || `Net Fold — ${net.code}`;
    const subtitle = options.subtitle || (net.valid ? 'A4 Cut & Fold Template' : 'Overlap Test Template (Invalid Net)');
    const legendCut = options.legendCut || 'Cut';
    const legendFold = options.legendFold || 'Fold (dashed)';
    const legendGlue = options.legendGlue || 'Glue tab';
    const warningNote = options.warningNote || 'Note: This net overlaps when folded and cannot close cleanly.';

    const pb = showTabs ? net.printBounds2D : net.bounds2D;
    // Choose orientation automatically to maximize scale on A4
    const landscape = pb.width > pb.height * 1.15;
    const pageW = (landscape ? 297 : 210) * MM_TO_PT;
    const pageH = (landscape ? 210 : 297) * MM_TO_PT;
    const margin = 16 * MM_TO_PT;
    const headerH = 50;
    const footerH = 44;

    const availW = pageW - margin * 2;
    const availH = pageH - margin * 2 - headerH - footerH;

    // Fit net nicely; cap unit edge at 46 mm so cubes stay crisp & sturdy for kids' hands
    const maxUnitPt = 46 * MM_TO_PT;
    const scalePt = Math.min(availW / Math.max(pb.width, 0.1), availH / Math.max(pb.height, 0.1), maxUnitPt);
    const drawW = pb.width * scalePt;
    const drawH = pb.height * scalePt;
    const originX = margin + (availW - drawW) / 2 - pb.minX * scalePt;
    const originY = margin + footerH + (availH - drawH) / 2 - pb.minY * scalePt;

    const tx = x => originX + x * scalePt;
    const ty = y => originY + y * scalePt;

    const unitMm = Math.round(scalePt / MM_TO_PT);
    const barPt = unitMm * MM_TO_PT;
    const barX = pageW - margin - barPt;
    const legendStartX = margin + (showTabs ? 78 : 56);
    const legendMaxW = Math.max(100, barX - legendStartX - 12);
    const legendLine = showTabs
      ? `${legendCut}   ·   ${legendFold}   ·   ${legendGlue}`
      : `${legendCut}   ·   ${legendFold}`;

    const ops = [];
    // White page background (clean for printers)
    ops.push('1 1 1 rg');
    ops.push(`0 0 ${fmt(pageW)} ${fmt(pageH)} re f`);

    // Header banner (high-res canvas image in browser, pure ASCII text fallback in Node)
    const headerBanner = options.useBanner === false ? null : renderHeaderImage(title, subtitle, availW);
    const legendBanner = options.useBanner === false ? null : renderLegendImage(legendLine, legendMaxW);

    const images = [];
    if (headerBanner) {
      images.push({ name: 'Im1', ...headerBanner });
      ops.push('q');
      ops.push(`${fmt(headerBanner.widthPt)} 0 0 ${fmt(headerBanner.heightPt)} ${fmt(margin)} ${fmt(pageH - margin - headerBanner.heightPt)} cm`);
      ops.push('/Im1 Do');
      ops.push('Q');
    } else {
      ops.push('BT /F2 15 Tf 0.13 0.17 0.14 rg');
      ops.push(`${fmt(margin)} ${fmt(pageH - margin - 18)} Td (${escapePdfText(title)}) Tj ET`);
      ops.push('BT /F1 9.5 Tf 0.36 0.41 0.37 rg');
      ops.push(`${fmt(margin)} ${fmt(pageH - margin - 34)} Td (${escapePdfText(subtitle)}) Tj ET`);
      ops.push('0.78 0.80 0.77 RG 0.6 w');
      ops.push(`${fmt(margin)} ${fmt(pageH - margin - 44)} m ${fmt(pageW - margin)} ${fmt(pageH - margin - 44)} l S`);
    }

    // 1. Glue tabs (drawn first beneath face borders so cut lines stay razor sharp)
    if (showTabs && net.glueTabs && net.glueTabs.length) {
      for (const tab of net.glueTabs) {
        const q = tab.quad.map(p => [tx(p[0]), ty(p[1])]);
        // Soft warm gray tint
        ops.push('0.925 0.918 0.890 rg');
        ops.push(`${fmt(q[0][0])} ${fmt(q[0][1])} m ${fmt(q[1][0])} ${fmt(q[1][1])} l ${fmt(q[2][0])} ${fmt(q[2][1])} l ${fmt(q[3][0])} ${fmt(q[3][1])} l h f`);

        // Diagonal subtle glue hatch lines clipped inside the trapezoid
        ops.push('q');
        ops.push(`${fmt(q[0][0])} ${fmt(q[0][1])} m ${fmt(q[1][0])} ${fmt(q[1][1])} l ${fmt(q[2][0])} ${fmt(q[2][1])} l ${fmt(q[3][0])} ${fmt(q[3][1])} l h W n`);
        ops.push('0.74 0.73 0.69 RG 0.45 w');
        const xs = q.map(p => p[0]), ys = q.map(p => p[1]);
        const minX = Math.min(...xs), maxX = Math.max(...xs);
        const minY = Math.min(...ys), maxY = Math.max(...ys);
        const span = (maxY - minY) + (maxX - minX);
        for (let d = -span; d <= span; d += 5.5) {
          ops.push(`${fmt(minX + d)} ${fmt(minY - 2)} m ${fmt(minX + d + (maxY - minY) + 4)} ${fmt(maxY + 2)} l S`);
        }
        ops.push('Q');

        // Tab outer cut contour
        ops.push('0.35 0.38 0.36 RG 0.7 w [] 0 d');
        ops.push(`${fmt(q[0][0])} ${fmt(q[0][1])} m ${fmt(q[1][0])} ${fmt(q[1][1])} l ${fmt(q[2][0])} ${fmt(q[2][1])} l ${fmt(q[3][0])} ${fmt(q[3][1])} l S`);
      }
    }

    // 2. Face fills (light tinted color or crisp paper white)
    const overlapSet = net.analysisFull?.overlappingFaceIds || new Set();
    for (const face of net.faces) {
      const pts = face.verts2D.map(p => [tx(p[0]), ty(p[1])]);
      const colorIdx = faceColors[face.id];
      if (Number.isInteger(colorIdx) && colorIdx >= 0 && palette[colorIdx]) {
        ops.push(rgbFill(tintColor(palette[colorIdx], 0.25)));
      } else if (!net.valid && overlapSet.has(face.id)) {
        ops.push('0.975 0.905 0.895 rg');
      } else {
        ops.push('0.996 0.994 0.985 rg');
      }
      ops.push(`${fmt(pts[0][0])} ${fmt(pts[0][1])} m`);
      for (let i = 1; i < pts.length; i++) ops.push(`${fmt(pts[i][0])} ${fmt(pts[i][1])} l`);
      ops.push('h f');
    }

    // 3. Free edges = solid cut lines
    ops.push('0.14 0.17 0.14 RG 1.05 w [] 0 d 1 J 1 j');
    for (const e of net.freeEdges) {
      ops.push(`${fmt(tx(e.a2D[0]))} ${fmt(ty(e.a2D[1]))} m ${fmt(tx(e.b2D[0]))} ${fmt(ty(e.b2D[1]))} l S`);
    }

    // 4. Glue tab base seams + Internal hinges = dashed mountain fold lines
    ops.push('0.28 0.39 0.33 RG 0.8 w [4.5 3.2] 0 d');
    for (const h of net.foldEdges) {
      ops.push(`${fmt(tx(h.a2D[0]))} ${fmt(ty(h.a2D[1]))} m ${fmt(tx(h.b2D[0]))} ${fmt(ty(h.b2D[1]))} l S`);
    }
    if (showTabs && net.glueTabs && net.glueTabs.length) {
      ops.push('0.40 0.44 0.40 RG 0.7 w [3 2.5] 0 d');
      for (const tab of net.glueTabs) {
        ops.push(`${fmt(tx(tab.a2D[0]))} ${fmt(ty(tab.a2D[1]))} m ${fmt(tx(tab.b2D[0]))} ${fmt(ty(tab.b2D[1]))} l S`);
      }
    }
    ops.push('[] 0 d');

    // 5. Face numbers & subtle inner border for overlapped decoy faces
    for (const face of net.faces) {
      if (!net.valid && overlapSet.has(face.id)) {
        const pts = face.verts2D.map(p => [tx(p[0]), ty(p[1])]);
        const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
        const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
        ops.push('0.70 0.25 0.20 RG 0.65 w [2 2] 0 d');
        ops.push(`${fmt(cx + (pts[0][0] - cx) * 0.82)} ${fmt(cy + (pts[0][1] - cy) * 0.82)} m`);
        for (let i = 1; i < pts.length; i++) {
          ops.push(`${fmt(cx + (pts[i][0] - cx) * 0.82)} ${fmt(cy + (pts[i][1] - cy) * 0.82)} l`);
        }
        ops.push('h S [] 0 d');
      }
      if (showNumbers) {
        const pts = face.verts2D.map(p => [tx(p[0]), ty(p[1])]);
        const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
        const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
        const fs = Math.max(10, Math.min(18, scalePt * 0.22));
        ops.push(`BT /F2 ${fmt(fs)} Tf 0.20 0.25 0.21 rg`);
        const xOff = face.label.length > 1 ? fs * 0.55 : fs * 0.28;
        ops.push(`${fmt(cx - xOff)} ${fmt(cy - fs * 0.34)} Td (${escapePdfText(face.label)}) Tj ET`);
      }
    }

    // 6. Footer visual legend swatches + real millimeter scale bar + attribution
    const fy = margin + 12;
    ops.push('0.78 0.80 0.77 RG 0.6 w');
    ops.push(`${fmt(margin)} ${fmt(margin + 36)} m ${fmt(pageW - margin)} ${fmt(margin + 36)} l S`);

    // Mini line swatches
    const swY = margin + 23;
    ops.push('0.14 0.17 0.14 RG 1.1 w [] 0 d');
    ops.push(`${fmt(margin)} ${fmt(swY)} m ${fmt(margin + 20)} ${fmt(swY)} l S`);
    ops.push('0.28 0.39 0.33 RG 0.85 w [3.5 2.5] 0 d');
    ops.push(`${fmt(margin + 28)} ${fmt(swY)} m ${fmt(margin + 48)} ${fmt(swY)} l S`);
    if (showTabs) {
      ops.push('[] 0 d 0.90 0.89 0.86 rg');
      ops.push(`${fmt(margin + 56)} ${fmt(swY - 3)} 16 6 re f`);
      ops.push('0.35 0.38 0.36 RG 0.5 w');
      ops.push(`${fmt(margin + 56)} ${fmt(swY - 3)} 16 6 re S`);
    } else {
      ops.push('[] 0 d');
    }

    if (legendBanner) {
      images.push({ name: 'Im2', ...legendBanner });
      ops.push('q');
      ops.push(`${fmt(legendBanner.widthPt)} 0 0 ${fmt(legendBanner.heightPt)} ${fmt(legendStartX)} ${fmt(swY - legendBanner.heightPt / 2)} cm`);
      ops.push('/Im2 Do');
      ops.push('Q');
    } else {
      const asciiLegend = showTabs ? `${legendCut} | ${legendFold} | ${legendGlue}` : `${legendCut} | ${legendFold}`;
      ops.push('BT /F1 8 Tf 0.30 0.35 0.31 rg');
      ops.push(`${fmt(legendStartX)} ${fmt(swY - 3)} Td (${escapePdfText(asciiLegend)}) Tj ET`);
    }

    // Physical scale bar (shows exact length of 1 net unit in mm)
    ops.push('0.22 0.27 0.23 RG 0.9 w');
    ops.push(`${fmt(barX)} ${fmt(swY)} m ${fmt(barX + barPt)} ${fmt(swY)} l S`);
    ops.push(`${fmt(barX)} ${fmt(swY - 3.5)} m ${fmt(barX)} ${fmt(swY + 3.5)} l S`);
    ops.push(`${fmt(barX + barPt)} ${fmt(swY - 3.5)} m ${fmt(barX + barPt)} ${fmt(swY + 3.5)} l S`);
    const scaleText = `1 unit = ${unitMm} mm  |  net-fold ${escapePdfText(options.version || '')} by TaiOne`;
    const estScaleTextW = scaleText.length * 4.15;
    const scaleTextX = Math.max(margin + 190, Math.min(barX, pageW - margin - estScaleTextW));
    ops.push('BT /F1 7.5 Tf 0.32 0.37 0.33 rg');
    ops.push(`${fmt(scaleTextX)} ${fmt(fy - 3)} Td (${scaleText}) Tj ET`);

    if (!net.valid) {
      ops.push('BT /F1 8 Tf 0.65 0.22 0.18 rg');
      ops.push(`${fmt(margin)} ${fmt(fy - 3)} Td (${escapePdfText(warningNote)}) Tj ET`);
    } else {
      ops.push('BT /F1 7.5 Tf 0.42 0.47 0.43 rg');
      ops.push(`${fmt(margin)} ${fmt(fy - 3)} Td (Print at 100% scale / Actual size for crisp alignment.) Tj ET`);
    }

    const contentStream = ops.join('\n') + '\n';
    const contentBytes = encodeLatin1Bytes(contentStream);

    // --- Assemble PDF 1.4 objects cleanly with exact byte offsets ---
    const objs = [];
    const addObj = body => {
      const id = objs.length + 1;
      objs.push({ id, body });
      return id;
    };

    const fontF1 = addObj(encodeLatin1Bytes('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'));
    const fontF2 = addObj(encodeLatin1Bytes('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'));

    const xObjRefs = [];
    for (const im of images) {
      const header = encodeLatin1Bytes(
        `<< /Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${im.rgb.length} >>\nstream\n`
      );
      const footer = encodeLatin1Bytes('\nendstream');
      const imgId = addObj(concatBytes([header, im.rgb, footer]));
      xObjRefs.push(`/${im.name} ${imgId} 0 R`);
    }

    const contentObj = addObj(concatBytes([
      encodeLatin1Bytes(`<< /Length ${contentBytes.length} >>\nstream\n`),
      contentBytes,
      encodeLatin1Bytes('endstream')
    ]));

    const resXObj = xObjRefs.length ? ` /XObject << ${xObjRefs.join(' ')} >>` : '';
    const pagesId = objs.length + 2;
    const pageObj = addObj(encodeLatin1Bytes(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${fmt(pageW)} ${fmt(pageH)}] ` +
      `/Resources << /Font << /F1 ${fontF1} 0 R /F2 ${fontF2} 0 R >>${resXObj} >> ` +
      `/Contents ${contentObj} 0 R >>`
    ));
    const pagesObj = addObj(encodeLatin1Bytes(`<< /Type /Pages /Kids [${pageObj} 0 R] /Count 1 >>`));
    const catalogObj = addObj(encodeLatin1Bytes(`<< /Type /Catalog /Pages ${pagesObj} 0 R >>`));

    const chunks = [];
    chunks.push(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
    let cursor = chunks[0].length;
    const offsets = [0];
    for (const o of objs) {
      offsets.push(cursor);
      const head = encodeLatin1Bytes(`${o.id} 0 obj\n`);
      const tail = encodeLatin1Bytes('\nendobj\n');
      chunks.push(head, o.body, tail);
      cursor += head.length + o.body.length + tail.length;
    }

    const xrefOffset = cursor;
    let xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objs.length; i++) {
      xref += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
    }
    xref += `trailer\n<< /Size ${objs.length + 1} /Root ${catalogObj} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    chunks.push(encodeLatin1Bytes(xref));
    return concatBytes(chunks);
  }

  return { buildPdfBytes };
});
