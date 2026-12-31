'use strict';

(() => {
  const el = id => document.getElementById(id);
  const STORAGE_KEY = 'net-fold.state.v1';
  const LANG_KEY = 'net-fold.language';
  const PALETTE = ['#4a6fa5', '#c26d4a', '#4c7c63', '#c79a3b'];
  const DEFAULT_YAW = -0.62;
  const DEFAULT_PITCH = 0.42;
  const ENGINE = window.NetFoldEngine;
  const PDF_MOD = window.NetFoldPDF;

  // --- Defensive global error escape hatch ---
  const errorBanner = el('errorBanner');
  const errorText = el('errorText');
  function showFatalError(msg) {
    if (!errorBanner) return;
    errorText.textContent = String(msg || 'Unexpected error').slice(0, 120);
    errorBanner.hidden = false;
  }
  window.addEventListener('error', ev => {
    showFatalError(ev.message || 'Script error');
  });
  window.addEventListener('unhandledrejection', ev => {
    showFatalError((ev.reason && ev.reason.message) || 'Unhandled error');
  });
  el('errorReset').onclick = () => {
    try { localStorage.removeItem(STORAGE_KEY); } catch {}
    Object.assign(state, defaultState());
    currentCategory = 'cube';
    errorBanner.hidden = true;
    translate();
    drawCanvas();
  };

  // --- Safe persistent state (schemaVersion: 1) ---
  function defaultState() {
    return {
      schemaVersion: 1,
      netId: 'cube-01',
      fold: 0,
      yaw: DEFAULT_YAW,
      pitch: DEFAULT_PITCH,
      zoom: 1,
      activeColor: 0,
      colorsByNet: {},
      showNumbers: true,
      showTabs: true,
      sound: true
    };
  }

  function loadState() {
    const base = defaultState();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return base;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || parsed.schemaVersion !== 1) return base;
      if (ENGINE.BY_ID.has(parsed.netId)) base.netId = parsed.netId;
      if (Number.isFinite(parsed.fold)) base.fold = Math.max(0, Math.min(100, Math.round(parsed.fold)));
      if (Number.isFinite(parsed.activeColor) && parsed.activeColor >= -1 && parsed.activeColor < PALETTE.length) {
        base.activeColor = Math.round(parsed.activeColor);
      }
      if (parsed.colorsByNet && typeof parsed.colorsByNet === 'object' && !Array.isArray(parsed.colorsByNet)) {
        base.colorsByNet = parsed.colorsByNet;
      }
      if (typeof parsed.showNumbers === 'boolean') base.showNumbers = parsed.showNumbers;
      if (typeof parsed.showTabs === 'boolean') base.showTabs = parsed.showTabs;
      if (typeof parsed.sound === 'boolean') base.sound = parsed.sound;
    } catch {
      return defaultState();
    }
    return base;
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        schemaVersion: 1,
        netId: state.netId,
        fold: Math.round(state.fold),
        activeColor: state.activeColor,
        colorsByNet: state.colorsByNet,
        showNumbers: state.showNumbers,
        showTabs: state.showTabs,
        sound: state.sound
      }));
    } catch {}
  }

  const state = loadState();
  let currentCategory = ENGINE.BY_ID.get(state.netId)?.category || 'cube';
  let isAnimating = false;
  let animDir = 1;
  let animRaf = 0;
  let lastFrameTime = 0;
  let lastClosedSoundKey = '';
  let toastTimer = 0;
  let toastActionHandler = null;
  let dragInfo = null;
  let projectedFacesCache = [];

  // Parse URL hash share parameters (#net=cube-01&fold=65&c=012012)
  function applyHashParams() {
    const raw = (location.hash || '').replace(/^#/, '');
    if (!raw) return;
    const params = new URLSearchParams(raw);
    const netParam = params.get('net');
    if (netParam && ENGINE.BY_ID.has(netParam)) {
      state.netId = netParam;
      currentCategory = ENGINE.BY_ID.get(netParam).category;
    }
    const foldParam = params.get('fold');
    if (foldParam !== null && /^\d{1,3}$/.test(foldParam)) {
      state.fold = Math.max(0, Math.min(100, Number(foldParam)));
    }
    const colorsParam = params.get('c');
    if (colorsParam && /^[0-3_]{1,8}$/.test(colorsParam)) {
      const arr = [...colorsParam].map(ch => ch === '_' ? -1 : Number(ch));
      state.colorsByNet[state.netId] = arr;
    }
  }
  applyHashParams();

  // --- Expose simple busy hook for site.js manual update safety ---
  window.__netFoldBusy = () => isAnimating;

  // --- WebAudio crisp tactile feedback (no background / keepalive audio) ---
  let audioCtx = null;
  function getAudio() {
    if (!state.sound) return null;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      return audioCtx;
    } catch {
      return null;
    }
  }
  function tone(freq, duration = 0.08, gainPeak = 0.05, type = 'triangle', delay = 0) {
    const ctx = getAudio();
    if (!ctx) return;
    try {
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    } catch {}
  }
  const sfxTap = () => tone(520, 0.045, 0.035, 'triangle');
  const sfxPaint = () => tone(660, 0.06, 0.04, 'sine');
  const sfxClosedOk = () => { tone(523.25, 0.14, 0.05, 'triangle', 0); tone(783.99, 0.22, 0.045, 'sine', 0.07); };
  const sfxClosedBad = () => { tone(196, 0.12, 0.06, 'sawtooth', 0); tone(164.8, 0.16, 0.05, 'sawtooth', 0.09); };
  const sfxMatchAll = () => {
    tone(523.25, 0.12, 0.045, 'sine', 0);
    tone(659.25, 0.12, 0.045, 'sine', 0.07);
    tone(783.99, 0.24, 0.05, 'sine', 0.14);
  };

  function suspendAudio() {
    if (audioCtx && audioCtx.state === 'running') {
      audioCtx.suspend().catch(() => {});
    }
  }

  // --- Language setup ---
  const language = el('language');
  const dialog = document.querySelector('dialog');
  let choice = matchLanguage(new URLSearchParams(location.search).get('lang'));
  try { choice ||= matchLanguage(localStorage.getItem(LANG_KEY)); } catch {}
  el('version').textContent = RELEASE + ' · Beta';
  const activeVer = el('activeVersion');
  if (activeVer) activeVer.textContent = RELEASE + ' · Beta';
  language.add(new Option('', 'auto'));
  for (const [code, text] of Object.entries(messages)) language.add(new Option(text.name, code));

  function currentLang() {
    return choice || detectLanguage(navigator.languages, navigator.language);
  }
  function t(key, vars) {
    const code = currentLang();
    const dict = messages[code] || messages.en;
    let str = dict[key] ?? messages.en[key] ?? key;
    if (vars) {
      for (const [k, v] of Object.entries(vars)) str = str.replaceAll('{' + k + '}', String(v));
    }
    return str;
  }

  function renderRichText(node, raw) {
    node.replaceChildren();
    const parts = String(raw || '').split(/(\*\*[^*]+\*\*)/g);
    for (const part of parts) {
      if (part.startsWith('**') && part.endsWith('**')) {
        const strong = document.createElement('strong');
        strong.textContent = part.slice(2, -2);
        node.append(strong);
      } else {
        node.append(document.createTextNode(part));
      }
    }
  }

  function translate() {
    const code = currentLang();
    const dict = messages[code];
    document.documentElement.lang = code;
    document.documentElement.dir = code === 'ar' ? 'rtl' : 'ltr';
    document.title = dict.appTitle;
    language.options[0].textContent = dict.auto;
    language.value = choice || 'auto';
    el('language').setAttribute('aria-label', dict.language);
    el('help').setAttribute('aria-label', dict.help);
    el('close').setAttribute('aria-label', dict.close);
    el('shareBtn').setAttribute('aria-label', dict.share);
    el('shareBtn').setAttribute('title', dict.share);
    el('resetViewBtn').setAttribute('aria-label', dict.resetView);
    el('resetViewBtn').setAttribute('title', dict.resetView);
    el('playBtn').setAttribute('aria-label', isAnimating ? dict.pauseFold : dict.playFold);
    el('swatch0').setAttribute('aria-label', dict.colorBlue);
    el('swatch1').setAttribute('aria-label', dict.colorTerracotta);
    el('swatch2').setAttribute('aria-label', dict.colorMoss);
    el('swatch3').setAttribute('aria-label', dict.colorAmber);
    el('swatchErase').setAttribute('aria-label', dict.eraser);

    for (const node of document.querySelectorAll('[data-text]')) {
      node.textContent = dict[node.dataset.text] || messages.en[node.dataset.text] || '';
    }
    for (const node of document.querySelectorAll('[data-rich]')) {
      renderRichText(node, dict[node.dataset.rich] || messages.en[node.dataset.rich] || '');
    }
    const fb = el('feedback');
    if (fb) {
      const ver = typeof RELEASE === 'string' ? RELEASE : '';
      const params = new URLSearchParams({ app: 'net-fold', v: ver, lang: code });
      fb.setAttribute('href', 'https://peterkuo.github.io/webApps/feedback/?' + params.toString());
    }
    updateMetaUI();
    renderNetGrid();
  }

  language.onchange = () => {
    choice = matchLanguage(language.value);
    try {
      if (choice) localStorage.setItem(LANG_KEY, choice);
      else localStorage.removeItem(LANG_KEY);
    } catch {}
    if (location.protocol !== 'file:') {
      const url = new URL(location.href);
      url.searchParams.delete('lang');
      history.replaceState(null, '', url);
    }
    translate();
  };
  window.addEventListener('languagechange', () => { if (!choice) translate(); });

  function hideToast() {
    const node = el('toast');
    if (!node) return;
    clearTimeout(toastTimer);
    toastActionHandler = null;
    try { if (node.matches(':popover-open') && node.hidePopover) node.hidePopover(); } catch {}
    node.hidden = true;
    const act = el('toastAction');
    if (act) act.hidden = true;
  }

  function showToast(msg, actionLabel, onAction) {
    const node = el('toast');
    const msgNode = el('toastMsg');
    const actNode = el('toastAction');
    if (!node || !msgNode) return;
    msgNode.textContent = msg;
    if (actNode && actionLabel && typeof onAction === 'function') {
      toastActionHandler = onAction;
      actNode.textContent = actionLabel;
      actNode.hidden = false;
    } else if (actNode) {
      toastActionHandler = null;
      actNode.hidden = true;
    }
    node.hidden = false;
    try { if (node.showPopover && !node.matches(':popover-open')) node.showPopover(); } catch {}
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, toastActionHandler ? 4200 : 1800);
  }

  el('toastAction').onclick = () => {
    const fn = toastActionHandler;
    hideToast();
    if (typeof fn === 'function') fn();
  };

  function isViewModified() {
    const zoomChanged = Math.abs(state.zoom - 1) > 0.01;
    const angleChanged = state.fold > 0 && (Math.abs(state.yaw - DEFAULT_YAW) > 0.01 || Math.abs(state.pitch - DEFAULT_PITCH) > 0.01);
    return zoomChanged || angleChanged;
  }

  // --- Helpers for active net & face colors ---
  function getNet() {
    return ENGINE.BY_ID.get(state.netId) || ENGINE.LIBRARY[0];
  }
  function getFaceColors(net) {
    let arr = state.colorsByNet[net.id];
    if (!Array.isArray(arr) || arr.length !== net.faces.length) {
      arr = new Array(net.faces.length).fill(-1);
      state.colorsByNet[net.id] = arr;
    }
    return arr;
  }

  // --- Update UI header, badges, status & opposite-pair diagnostics ---
  function updateMetaUI() {
    const net = getNet();
    el('netCode').textContent = net.code;
    el('netTitle').textContent = t('netLabel_' + net.id);
    const badge = el('netBadge');
    badge.className = 'badge ' + (net.valid ? 'valid' : 'invalid');
    badge.textContent = net.valid ? t('netBadgeValid') : t('netBadgeInvalid');

    el('foldSlider').value = String(Math.round(state.fold));
    el('foldPct').textContent = Math.round(state.fold) + '%';

    // Update play / pause icons & reset-view visibility
    el('playIcon').hidden = isAnimating;
    el('pauseIcon').hidden = !isAnimating;
    el('playBtn').setAttribute('aria-label', isAnimating ? t('pauseFold') : t('playFold'));
    el('resetViewBtn').hidden = !isViewModified();
    el('revealOppBtn').disabled = !net.valid || !net.oppositePairs.length;

    // Update swatch active ring
    for (let i = 0; i < 4; i++) {
      el('swatch' + i).classList.toggle('active', state.activeColor === i);
    }
    el('swatchErase').classList.toggle('active', state.activeColor === -1);

    // Update tab states
    for (const btn of document.querySelectorAll('.tab-btn')) {
      const active = btn.dataset.cat === currentCategory;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }

    // Update preferences checkboxes
    el('prefNumbers').checked = state.showNumbers;
    el('prefTabs').checked = state.showTabs;
    el('prefSound').checked = state.sound;

    // Fold status & live overlap check
    const foldT = state.fold / 100;
    const analysis = foldT >= 0.72 ? ENGINE.analyzeFold(net, foldT) : null;
    const full = net.analysisFull;
    const pill = el('statusBar');
    const stText = el('statusText');
    pill.classList.remove('is-ok', 'is-error');

    if (state.fold === 0) {
      stText.textContent = t('statusFlat');
    } else if (state.fold >= 99) {
      if (full.closed) {
        pill.classList.add('is-ok');
        stText.textContent = t('statusValidClosed', { slots: full.occupiedSlots, total: net.expectedFaces });
      } else {
        pill.classList.add('is-error');
        const pairs = full.overlaps.map(([a, b]) => `${a + 1}↔${b + 1}`).join(', ');
        stText.textContent = t('statusInvalidClosed', { pairs, missing: full.missingCount });
      }
    } else if (!net.valid && state.fold >= 68) {
      pill.classList.add('is-error');
      const pairs = (analysis?.overlaps?.length ? analysis.overlaps : full.overlaps)
        .map(([a, b]) => `${a + 1}↔${b + 1}`).join(', ');
      stText.textContent = t('statusInvalidPreview', { pairs });
    } else {
      stText.textContent = t('statusFolding', { pct: Math.round(state.fold) });
    }

    // Opposite-face pairing status
    const pairNode = el('pairStatus');
    pairNode.className = 'pair-status';
    if (!net.valid || !net.oppositePairs.length) {
      pairNode.textContent = '';
    } else {
      const colors = getFaceColors(net);
      let matched = 0;
      let adjacentWarn = false;
      for (const [a, b] of net.oppositePairs) {
        if (colors[a] >= 0 && colors[a] === colors[b]) matched++;
      }
      // Check if two non-opposite faces share the same color
      for (let i = 0; i < colors.length; i++) {
        if (colors[i] < 0) continue;
        for (let j = i + 1; j < colors.length; j++) {
          if (colors[j] !== colors[i]) continue;
          if (net.oppositeOf.get(i) !== j) adjacentWarn = true;
        }
      }
      const total = net.oppositePairs.length;
      if (adjacentWarn) {
        pairNode.classList.add('warn');
        pairNode.textContent = t('pairAdjacentWarn');
      } else if (matched === total) {
        pairNode.classList.add('ok');
        pairNode.textContent = t('pairAllMatched', { total });
      } else {
        pairNode.textContent = t('pairCount', { matched, total });
      }
    }
  }

  // --- SVG mini thumbnail builder for net cards ---
  function buildThumbSvg(net) {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    const b = net.bounds2D;
    const pad = 0.25;
    const vw = b.width + pad * 2;
    const vh = b.height + pad * 2;
    svg.setAttribute('viewBox', `${b.minX - pad} ${-(b.maxY + pad)} ${vw} ${vh}`);
    svg.setAttribute('aria-hidden', 'true');

    const fill = net.valid ? '#fffef9' : '#f8ebe8';
    const stroke = net.valid ? '#345747' : '#b24336';
    for (const face of net.faces) {
      const poly = document.createElementNS(svgNS, 'polygon');
      const pts = face.verts2D.map(([x, y]) => `${x.toFixed(2)},${(-y).toFixed(2)}`).join(' ');
      poly.setAttribute('points', pts);
      poly.setAttribute('fill', fill);
      poly.setAttribute('stroke', stroke);
      poly.setAttribute('stroke-width', '0.11');
      poly.setAttribute('stroke-linejoin', 'round');
      svg.append(poly);
    }
    return svg;
  }

  function renderNetGrid() {
    const grid = el('netGrid');
    grid.replaceChildren();
    const items = ENGINE.LIBRARY.filter(n => n.category === currentCategory);
    for (const net of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'net-card' + (net.id === state.netId ? ' selected' : '') + (net.valid ? '' : ' is-decoy');
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', net.id === state.netId ? 'true' : 'false');
      btn.setAttribute('aria-label', `${net.code} ${t('netLabel_' + net.id)}`);
      const code = document.createElement('span');
      code.className = 'card-code';
      code.textContent = net.code;
      btn.append(buildThumbSvg(net), code);
      btn.onclick = () => {
        stopAnimation();
        state.netId = net.id;
        lastClosedSoundKey = '';
        sfxTap();
        saveState();
        updateMetaUI();
        renderNetGrid();
        drawCanvas();
      };
      grid.append(btn);
    }
  }

  // --- High-DPI Canvas 2D / 3D renderer with painter's sort ---
  const canvas = el('foldCanvas');
  const ctx = canvas.getContext('2d');

  function blendWithWhite(hex, amount) {
    const c = hex.replace('#', '');
    const r = parseInt(c.slice(0, 2), 16);
    const g = parseInt(c.slice(2, 4), 16);
    const b = parseInt(c.slice(4, 6), 16);
    const mr = Math.round(255 - (255 - r) * amount);
    const mg = Math.round(255 - (255 - g) * amount);
    const mb = Math.round(255 - (255 - b) * amount);
    return `rgb(${mr},${mg},${mb})`;
  }

  function applyLight(rgbStr, shade) {
    const m = rgbStr.match(/\d+/g);
    if (!m) return rgbStr;
    const r = Math.max(0, Math.min(255, Math.round(Number(m[0]) * shade)));
    const g = Math.max(0, Math.min(255, Math.round(Number(m[1]) * shade)));
    const b = Math.max(0, Math.min(255, Math.round(Number(m[2]) * shade)));
    return `rgb(${r},${g},${b})`;
  }

  function drawCanvas() {
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(100, Math.floor(rect.width));
    const h = Math.max(100, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Subtle architectural dot grid on warm paper
    ctx.fillStyle = '#fffef9';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#dedcd2';
    const step = 22;
    for (let gx = step; gx < w; gx += step) {
      for (let gy = step; gy < h; gy += step) {
        ctx.fillRect(gx - 0.8, gy - 0.8, 1.6, 1.6);
      }
    }

    const net = getNet();
    const foldT = state.fold / 100;
    const faceColors = getFaceColors(net);

    // Smooth camera blend: when completely flat (fold=0) gently tilt toward top-down so net reads like a blueprint
    const tiltFactor = Math.min(1, Math.max(0, (foldT - 0.0) / 0.22));
    const yaw = state.yaw * tiltFactor;
    const pitch = state.pitch * tiltFactor;

    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);

    function rotateCam(p) {
      // Rotate around Y (yaw), then X (pitch)
      const x1 = p[0] * cy + p[2] * sy;
      const z1 = -p[0] * sy + p[2] * cy;
      const y2 = p[1] * cp - z1 * sp;
      const z2 = p[1] * sp + z1 * cp;
      return [x1, y2, z2];
    }

    const { verts3D, shift } = ENGINE.poseFaces(net, foldT);

    // Compute camera projection scale dynamically so both 2D net & 3D solid fill ~68% of canvas cleanly
    const flatSpan = Math.max(net.printBounds2D.width, net.printBounds2D.height, 2.2);
    const solidSpan = net.solid === 'prism' ? 2.8 : 2.3;
    const targetSpan = flatSpan * (1 - tiltFactor * 0.42) + solidSpan * (tiltFactor * 0.42);
    const avail = Math.min(w - 46, h - 86);
    const baseScale = (avail / Math.max(targetSpan, 1.6)) * 0.92 * state.zoom;
    const fov = 7.5;
    const camZ = 6.2;

    const cx = w / 2;
    const cyCenter = h / 2 - 12;

    const project = p3 => {
      const r = rotateCam(p3);
      const persp = foldT < 0.01 ? 1 : (fov / Math.max(1.5, camZ - r[2]));
      const px = cx + r[0] * baseScale * persp;
      const py = cyCenter - r[1] * baseScale * persp;
      return { x: px, y: py, z: r[2], r };
    };

    // Draw subtle shadow plane underneath 3D folded form
    if (foldT > 0.15) {
      ctx.save();
      ctx.fillStyle = `rgba(38, 50, 41, ${0.06 * foldT})`;
      ctx.beginPath();
      ctx.ellipse(cx, cyCenter + avail * 0.34, avail * 0.28 * state.zoom, avail * 0.065 * state.zoom, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Draw glue tabs in 2D / early fold phase for tactile print-preview clarity
    if (state.showTabs && net.glueTabs.length && foldT < 0.35) {
      const tabAlpha = 1 - foldT / 0.35;
      ctx.save();
      ctx.globalAlpha = tabAlpha;
      for (const tab of net.glueTabs) {
        const pts = tab.quad.map(p2 => project([p2[0] + shift[0], p2[1] + shift[1], shift[2]]));
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.closePath();
        ctx.fillStyle = '#ece9df';
        ctx.fill();
        ctx.strokeStyle = '#9aa096';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Diagonal glue hatch lines
        ctx.save();
        ctx.clip();
        ctx.strokeStyle = '#cfcbc0';
        ctx.lineWidth = 0.9;
        const minX = Math.min(...pts.map(p => p.x)), maxX = Math.max(...pts.map(p => p.x));
        const minY = Math.min(...pts.map(p => p.y)), maxY = Math.max(...pts.map(p => p.y));
        for (let d = minX - (maxY - minY); d < maxX + (maxY - minY); d += 7) {
          ctx.beginPath();
          ctx.moveTo(d, minY);
          ctx.lineTo(d + (maxY - minY), maxY);
          ctx.stroke();
        }
        ctx.restore();
      }
      ctx.restore();
    }

    // Sort faces back-to-front by centroid depth
    const lightDir = ENGINE.vNorm([0.38, 0.52, 0.76]);
    const overlapSet = (foldT >= 0.68 && !net.valid) ? net.analysisFull.overlappingFaceIds : new Set();
    const freeEdgeKeys = new Set(net.freeEdges.map(e => `${e.faceId}:${e.edgeIdx}`));

    // Identify adjacent same-color conflicts on valid nets for direct canvas feedback
    const conflictFaceIds = new Set();
    if (net.valid && net.oppositePairs.length) {
      for (let i = 0; i < faceColors.length; i++) {
        if (faceColors[i] < 0) continue;
        for (let j = i + 1; j < faceColors.length; j++) {
          if (faceColors[j] === faceColors[i] && net.oppositeOf.get(i) !== j) {
            conflictFaceIds.add(i);
            conflictFaceIds.add(j);
          }
        }
      }
    }

    const drawList = net.faces.map(face => {
      const v3 = verts3D[face.id];
      const proj = v3.map(project);
      const centerZ = proj.reduce((s, p) => s + p.z, 0) / proj.length;
      const n3 = ENGINE.polyNormal(v3);
      const rn = rotateCam(n3);
      // Two-sided lighting so inside paper surface stays bright and readable
      const ndl = Math.abs(ENGINE.vDot(rn, lightDir));
      const shade = 0.84 + ndl * 0.2;
      const isBack = rn[2] < 0;
      const pcx = proj.reduce((s, p) => s + p.x, 0) / proj.length;
      const pcy = proj.reduce((s, p) => s + p.y, 0) / proj.length;
      return { face, proj, centerZ, shade, isBack, pcx, pcy };
    }).sort((a, b) => a.centerZ - b.centerZ);

    projectedFacesCache = drawList;

    for (const item of drawList) {
      const { face, proj, shade, isBack, pcx, pcy } = item;
      const colorIdx = faceColors[face.id];
      const isOverlap = overlapSet.has(face.id);

      let baseFill;
      if (Number.isInteger(colorIdx) && colorIdx >= 0 && PALETTE[colorIdx]) {
        baseFill = blendWithWhite(PALETTE[colorIdx], 0.42);
      } else if (isOverlap) {
        baseFill = 'rgb(245,212,208)';
      } else {
        baseFill = isBack ? 'rgb(241,238,229)' : 'rgb(252,250,244)';
      }

      ctx.beginPath();
      ctx.moveTo(proj[0].x, proj[0].y);
      for (let i = 1; i < proj.length; i++) ctx.lineTo(proj[i].x, proj[i].y);
      ctx.closePath();

      // Semi-translucent paper when showing overlaps on decoy nets so children see BOTH colliding layers!
      ctx.globalAlpha = isOverlap ? 0.72 : (foldT > 0.1 ? 0.94 : 1);
      ctx.fillStyle = applyLight(baseFill, shade);
      ctx.fill();
      ctx.globalAlpha = 1;

      // Diagonal red warning hatch on overlapping decoy faces
      if (isOverlap) {
        ctx.save();
        ctx.clip();
        ctx.strokeStyle = 'rgba(178, 67, 54, 0.35)';
        ctx.lineWidth = 1.6;
        const minX = Math.min(...proj.map(p => p.x)), maxX = Math.max(...proj.map(p => p.x));
        const minY = Math.min(...proj.map(p => p.y)), maxY = Math.max(...proj.map(p => p.y));
        for (let d = minX - (maxY - minY); d < maxX + (maxY - minY); d += 10) {
          ctx.beginPath();
          ctx.moveTo(d, minY);
          ctx.lineTo(d + (maxY - minY), maxY);
          ctx.stroke();
        }
        ctx.restore();
        // Rebuild face polygon path because Canvas restore() does not restore current path
        ctx.beginPath();
        ctx.moveTo(proj[0].x, proj[0].y);
        for (let i = 1; i < proj.length; i++) ctx.lineTo(proj[i].x, proj[i].y);
        ctx.closePath();
      }

      // Face outline: separate free cut edges (solid) from hinge fold creases (dashed) when unfolded/folding
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      if (foldT >= 0.95) {
        ctx.strokeStyle = isOverlap ? '#b24336' : '#334036';
        ctx.lineWidth = isOverlap ? 2.1 : 1.5;
        ctx.stroke();
      } else {
        const nVerts = proj.length;
        for (let ei = 0; ei < nVerts; ei++) {
          const pA = proj[ei];
          const pB = proj[(ei + 1) % nVerts];
          const isFree = freeEdgeKeys.has(`${face.id}:${ei}`);
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(pA.x, pA.y);
          ctx.lineTo(pB.x, pB.y);
          if (isFree) {
            ctx.strokeStyle = isOverlap ? '#b24336' : '#334036';
            ctx.lineWidth = isOverlap ? 2.1 : 1.6;
          } else {
            ctx.setLineDash([5, 4]);
            ctx.strokeStyle = isOverlap ? '#b24336' : '#4a6b58';
            ctx.lineWidth = 1.45;
          }
          ctx.stroke();
          ctx.restore();
        }
      }

      // Centered face number
      if (state.showNumbers) {
        const fontSize = Math.max(12, Math.min(22, baseScale * 0.28));
        ctx.font = `650 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = isOverlap ? '#8f2c22' : (colorIdx >= 0 ? '#1f2b22' : '#4a574d');
        ctx.fillText(face.label, pcx, pcy + 0.5);
      }

      // Subtle opposite-pair dot (matched) or adjacent-conflict warning mark on the face
      if (net.valid && colorIdx >= 0) {
        const markY = pcy + Math.max(15, baseScale * 0.25);
        if (conflictFaceIds.has(face.id)) {
          ctx.save();
          ctx.strokeStyle = '#b24336';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(pcx - 3.6, markY - 3.6);
          ctx.lineTo(pcx + 3.6, markY + 3.6);
          ctx.moveTo(pcx + 3.6, markY - 3.6);
          ctx.lineTo(pcx - 3.6, markY + 3.6);
          ctx.stroke();
          ctx.restore();
        } else {
          const opp = net.oppositeOf.get(face.id);
          if (opp !== undefined && faceColors[opp] === colorIdx) {
            ctx.beginPath();
            ctx.arc(pcx, markY, 3.3, 0, Math.PI * 2);
            ctx.fillStyle = PALETTE[colorIdx];
            ctx.fill();
          }
        }
      }
    }
  }

  // --- Hit testing & pointer drag (tap = paint face, drag = orbit 3D) ---
  canvas.addEventListener('pointerdown', ev => {
    canvas.setPointerCapture(ev.pointerId);
    dragInfo = {
      id: ev.pointerId,
      startX: ev.clientX,
      startY: ev.clientY,
      lastX: ev.clientX,
      lastY: ev.clientY,
      moved: false
    };
  });

  canvas.addEventListener('pointermove', ev => {
    if (!dragInfo || dragInfo.id !== ev.pointerId) return;
    const dx = ev.clientX - dragInfo.lastX;
    const dy = ev.clientY - dragInfo.lastY;
    dragInfo.lastX = ev.clientX;
    dragInfo.lastY = ev.clientY;
    const total = Math.hypot(ev.clientX - dragInfo.startX, ev.clientY - dragInfo.startY);
    if (total >= 6) {
      dragInfo.moved = true;
      // Gently nudge fold off 0 if user drags while flat so orbiting makes immediate visual sense
      let foldNudged = false;
      if (state.fold === 0) {
        stopAnimation(false);
        state.fold = 12;
        foldNudged = true;
      }
      state.yaw += dx * 0.0085;
      state.pitch = Math.max(-1.35, Math.min(1.35, state.pitch + dy * 0.0085));
      if (foldNudged) {
        saveState();
        updateMetaUI();
      } else {
        el('resetViewBtn').hidden = !isViewModified();
      }
      drawCanvas();
    }
  });

  function paintFaceAt(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    // Test front-to-back
    for (let i = projectedFacesCache.length - 1; i >= 0; i--) {
      const item = projectedFacesCache[i];
      const poly = item.proj.map(p => [p.x, p.y]);
      if (ENGINE.pointInPoly2D([x, y], poly)) {
        const net = getNet();
        const colors = getFaceColors(net);
        const target = state.activeColor;
        colors[item.face.id] = (colors[item.face.id] === target && target !== -1) ? -1 : target;
        sfxPaint();
        // Check if all opposite pairs just got matched cleanly!
        if (net.valid && net.oppositePairs.length) {
          let allMatched = true;
          let adj = false;
          for (const [a, b] of net.oppositePairs) {
            if (!(colors[a] >= 0 && colors[a] === colors[b])) allMatched = false;
          }
          for (let a = 0; a < colors.length; a++) {
            if (colors[a] < 0) continue;
            for (let b = a + 1; b < colors.length; b++) {
              if (colors[b] === colors[a] && net.oppositeOf.get(a) !== b) adj = true;
            }
          }
          if (allMatched && !adj) sfxMatchAll();
        }
        saveState();
        updateMetaUI();
        drawCanvas();
        return;
      }
    }
  }

  canvas.addEventListener('pointerup', ev => {
    if (!dragInfo || dragInfo.id !== ev.pointerId) return;
    if (!dragInfo.moved) paintFaceAt(ev.clientX, ev.clientY);
    dragInfo = null;
  });
  canvas.addEventListener('pointercancel', () => { dragInfo = null; });

  canvas.addEventListener('wheel', ev => {
    ev.preventDefault();
    const factor = ev.deltaY > 0 ? 0.93 : 1.07;
    state.zoom = Math.max(0.65, Math.min(1.65, state.zoom * factor));
    el('resetViewBtn').hidden = !isViewModified();
    drawCanvas();
  }, { passive: false });

  // --- Fold animation loop ---
  function stopAnimation(syncUI = true) {
    const wasAnimating = isAnimating;
    isAnimating = false;
    if (animRaf) cancelAnimationFrame(animRaf);
    animRaf = 0;
    if (syncUI && wasAnimating) updateMetaUI();
  }

  function stepAnimation(now) {
    if (!isAnimating) return;
    const dt = lastFrameTime ? Math.min(0.05, (now - lastFrameTime) / 1000) : 0.016;
    lastFrameTime = now;
    state.fold += animDir * dt * 42;
    if (state.fold >= 100) {
      state.fold = 100;
      triggerEndSound(100);
      stopAnimation();
      saveState();
      drawCanvas();
      return;
    }
    if (state.fold <= 0) {
      state.fold = 0;
      stopAnimation();
      saveState();
      drawCanvas();
      return;
    }
    updateMetaUI();
    drawCanvas();
    animRaf = requestAnimationFrame(stepAnimation);
  }

  function triggerEndSound(val) {
    const net = getNet();
    const key = net.id + ':' + Math.round(val);
    if (val >= 99 && lastClosedSoundKey !== key) {
      lastClosedSoundKey = key;
      if (net.valid) sfxClosedOk();
      else sfxClosedBad();
    } else if (val < 90) {
      lastClosedSoundKey = '';
    }
  }

  // --- Wire all controls ---
  el('foldSlider').oninput = ev => {
    const nextFold = Number(ev.target.value);
    stopAnimation(false);
    state.fold = nextFold;
    triggerEndSound(state.fold);
    saveState();
    updateMetaUI();
    drawCanvas();
  };

  el('btnFlat').onclick = () => {
    stopAnimation();
    state.fold = 0;
    lastClosedSoundKey = '';
    sfxTap();
    saveState();
    updateMetaUI();
    drawCanvas();
  };

  el('btnSolid').onclick = () => {
    stopAnimation();
    state.fold = 100;
    triggerEndSound(100);
    saveState();
    updateMetaUI();
    drawCanvas();
  };

  el('playBtn').onclick = () => {
    if (isAnimating) { stopAnimation(); return; }
    const reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      state.fold = state.fold >= 99 ? 0 : 100;
      triggerEndSound(state.fold);
      saveState();
      updateMetaUI();
      drawCanvas();
      return;
    }
    animDir = state.fold >= 99 ? -1 : 1;
    isAnimating = true;
    lastFrameTime = 0;
    updateMetaUI();
    animRaf = requestAnimationFrame(stepAnimation);
  };

  el('resetViewBtn').onclick = () => {
    state.yaw = DEFAULT_YAW;
    state.pitch = DEFAULT_PITCH;
    state.zoom = 1;
    sfxTap();
    updateMetaUI();
    drawCanvas();
  };

  // Swatches
  for (let i = 0; i < 4; i++) {
    el('swatch' + i).onclick = () => {
      state.activeColor = i;
      sfxTap();
      saveState();
      updateMetaUI();
    };
  }
  el('swatchErase').onclick = () => {
    state.activeColor = -1;
    sfxTap();
    saveState();
    updateMetaUI();
  };

  el('clearColorBtn').onclick = () => {
    const net = getNet();
    const prev = getFaceColors(net).slice();
    if (!prev.some(c => c >= 0)) return;
    state.colorsByNet[net.id] = new Array(net.faces.length).fill(-1);
    sfxTap();
    saveState();
    updateMetaUI();
    drawCanvas();
    showToast(t('colorsCleared'), t('undo'), () => {
      state.colorsByNet[net.id] = prev;
      sfxPaint();
      saveState();
      updateMetaUI();
      drawCanvas();
      showToast(t('colorsRestored'));
    });
  };

  el('revealOppBtn').onclick = () => {
    const net = getNet();
    if (!net.valid || !net.oppositePairs.length) {
      showToast(t('netBadgeInvalid'));
      return;
    }
    const colors = new Array(net.faces.length).fill(-1);
    net.oppositePairs.forEach(([a, b], idx) => {
      const c = idx % PALETTE.length;
      colors[a] = c;
      colors[b] = c;
    });
    state.colorsByNet[net.id] = colors;
    sfxMatchAll();
    saveState();
    updateMetaUI();
    drawCanvas();
  };

  // Category tabs
  for (const btn of document.querySelectorAll('.tab-btn')) {
    btn.onclick = () => {
      currentCategory = btn.dataset.cat;
      const first = ENGINE.LIBRARY.find(n => n.category === currentCategory);
      if (first && ENGINE.BY_ID.get(state.netId)?.category !== currentCategory) {
        stopAnimation();
        state.netId = first.id;
        lastClosedSoundKey = '';
      }
      sfxTap();
      saveState();
      updateMetaUI();
      renderNetGrid();
      drawCanvas();
    };
  }

  // Export A4 printable PDF (pure JS)
  el('exportPdfBtn').onclick = () => {
    try {
      const net = getNet();
      const colors = getFaceColors(net);
      const pdfBytes = PDF_MOD.buildPdfBytes(net, {
        faceColors: colors,
        palette: PALETTE,
        showNumbers: state.showNumbers,
        showTabs: state.showTabs,
        title: `${t('appTitle')} — ${net.code} ${t('netLabel_' + net.id)}`,
        subtitle: net.valid ? t('pdfSubtitleValid') : t('pdfSubtitleInvalid'),
        legendCut: t('legendCut'),
        legendFold: t('legendFold'),
        legendGlue: t('legendGlue'),
        warningNote: t('pdfWarning'),
        version: RELEASE
      });
      const blob = new Blob([pdfBytes], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.setAttribute('href', url);
      a.download = `net-fold-${net.id}.pdf`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      sfxClosedOk();
      showToast(t('pdfExported'));
    } catch {
      showToast(t('pdfFailed'));
    }
  };

  // Share link (R053: interactive / parameterized tool places share in header)
  el('shareBtn').onclick = async () => {
    const net = getNet();
    const colors = getFaceColors(net);
    const params = new URLSearchParams();
    params.set('net', net.id);
    if (Math.round(state.fold) > 0) params.set('fold', String(Math.round(state.fold)));
    if (colors.some(c => c >= 0)) params.set('c', colors.map(c => c >= 0 ? String(c) : '_').join(''));
    const shareUrl = location.origin === 'null'
      ? `#${params.toString()}`
      : `${location.origin}${location.pathname}#${params.toString()}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: t('appTitle'), url: shareUrl });
        return;
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        showToast(t('copied'));
        return;
      }
    } catch {}
    try {
      const ta = document.createElement('textarea');
      ta.value = shareUrl;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.append(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast(t('copied'));
    } catch {
      showToast(t('copyFailed'));
    }
  };

  // Help dialog & preferences
  el('help').onclick = () => dialog.showModal();
  el('prefNumbers').onchange = ev => { state.showNumbers = ev.target.checked; saveState(); drawCanvas(); };
  el('prefTabs').onchange = ev => { state.showTabs = ev.target.checked; saveState(); drawCanvas(); };
  el('prefSound').onchange = ev => { state.sound = ev.target.checked; saveState(); if (state.sound) sfxTap(); };

  document.addEventListener('keydown', ev => {
    if (ev.key === '?' && !ev.ctrlKey && !ev.metaKey && !dialog.open &&
        !['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
      dialog.showModal();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (isAnimating) stopAnimation();
      suspendAudio();
    }
  });

  window.addEventListener('resize', drawCanvas);

  // Initial paint
  translate();
  drawCanvas();
})();

;(() => {
  const b = typeof document !== 'undefined' && document.getElementById('helpShareApp');
  if (!b || b.dataset.boundShareApp) return;
  b.dataset.boundShareApp = '1';
  b.addEventListener('click', async () => {
    const u = (location.protocol === 'http:' || location.protocol === 'https:') ? (location.origin + location.pathname) : location.href;
    const title = document.title || '';
    try {
      if (navigator.share) { await navigator.share({ title, url: u }); return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(u); } catch { window.prompt('URL', u); }
  });
})();
