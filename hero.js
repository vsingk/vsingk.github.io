/*
 * Varun Singh — Fig. 01: Multimodal Media Fingerprint & Halftone Signal Field
 * Target canvas: #signal-art
 *
 * Inspired by Maxime Heckel's "Shades of Halftone"
 * (https://blog.maximeheckel.com/posts/shades-of-halftone/):
 * translates tonal halftone dot modulation, dual-angle multichannel screen
 * separation (pale chalk temporal tracks vs. 18-degree rotated warm orange
 * salience screen for optical Moire depth), and smooth topographic grid
 * displacement ("breaking the grid") to a responsive HiDPI 2D canvas.
 */
(function () {
  'use strict';

  var CANVAS_ID = 'signal-art';
  var TAU = Math.PI * 2;
  var DEG = Math.PI / 180;

  // Deterministic PRNG (Mulberry32) so shot cuts, grain, and stipples stay calm & flicker-free
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function smoothstep(e0, e1, x) {
    var t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function gaussian(x, mu, sigma) {
    var d = (x - mu) / sigma;
    return Math.exp(-0.5 * d * d);
  }

  // Smooth 1D value noise for subtle organic spectral modulation
  function hash1(n) {
    var x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return x - Math.floor(x);
  }

  function noise1D(x) {
    var i = Math.floor(x);
    var f = x - i;
    var u = f * f * (3 - 2 * f);
    return lerp(hash1(i), hash1(i + 1), u);
  }

  function fbm1D(x, octaves) {
    var sum = 0;
    var amp = 0.5;
    var freq = 1;
    var norm = 0;
    for (var o = 0; o < octaves; o++) {
      sum += amp * noise1D(x * freq);
      norm += amp;
      amp *= 0.5;
      freq *= 2.03;
    }
    return sum / norm;
  }

  // Quantized halftone ink ramps harmonized with style.css (--night, --paper, --rust)
  var PALE_BUCKETS = [
    'rgba(220, 215, 204, 0.16)',
    'rgba(226, 221, 210, 0.26)',
    'rgba(232, 227, 217, 0.38)',
    'rgba(237, 232, 223, 0.52)',
    'rgba(241, 237, 228, 0.66)',
    'rgba(244, 241, 234, 0.80)',
    'rgba(248, 245, 239, 0.93)'
  ];

  var ORANGE_BUCKETS = [
    'rgba(164, 62, 24, 0.24)',
    'rgba(188, 74, 30, 0.39)',
    'rgba(212, 89, 38, 0.55)',
    'rgba(228, 108, 52, 0.71)',
    'rgba(240, 134, 78, 0.84)',
    'rgba(246, 165, 112, 0.93)',
    'rgba(255, 208, 170, 0.97)'
  ];

  // Build deterministic stacked video-frame fingerprint tracks (slit-scan shot segments)
  function buildTrackSpecs(count, seed) {
    var rng = mulberry32(seed);
    var tracks = [];
    for (var i = 0; i < count; i++) {
      var frac = count === 1 ? 0.5 : i / (count - 1);
      var signed = (frac - 0.5) * 2; // -1..1
      var cuts = [];
      var cursor = 0;
      while (cursor < 1.08) {
        var segLen = 0.022 + rng() * 0.058;
        // Distinct shot luminance blocks evoking stacked slit-scan video fingerprints
        var roll = rng();
        var intensity = roll < 0.15 ? 0.24 + rng() * 0.18 : 0.52 + rng() * 0.48;
        var warmth = rng() > 0.7 ? 0.52 + rng() * 0.48 : rng() * 0.14;
        cuts.push({
          start: cursor,
          end: cursor + segLen,
          intensity: intensity,
          warmth: warmth
        });
        cursor += segLen;
      }
      tracks.push({
        index: i,
        frac: frac,
        signed: signed,
        phaseA: rng() * TAU,
        phaseB: rng() * TAU,
        weight: 0.82 + 0.24 * (1 - Math.abs(signed) * 0.65),
        isPrimary: Math.abs(signed) < 0.36,
        cuts: cuts
      });
    }
    return tracks;
  }

  function sampleTrackCut(track, u) {
    var cuts = track.cuts;
    for (var i = 0; i < cuts.length; i++) {
      if (u <= cuts[i].end) return cuts[i];
    }
    return cuts[cuts.length - 1];
  }

  function initHero() {
    var canvas = document.getElementById(CANVAS_ID);
    if (!canvas || typeof canvas.getContext !== 'function') return;
    var ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    var reducedMotionQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : { matches: false };

    var state = {
      width: 0,
      height: 0,
      dpr: 1,
      reducedMotion: !!reducedMotionQuery.matches,
      inView: true,
      rafId: 0,
      lastFrameTs: 0,
      phase: 0,
      scene: null,
      dprMedia: null,
      dprListener: null
    };

    // Track trajectory yNorm(u) in [0..1]:
    // Parallel stacked video-frame ribbons on the left -> smooth funnel convergence ->
    // aligned high-coherence match signature on the right.
    function computeTrackY(track, u, phase, cfg) {
      var uPeak = cfg.uPeak;
      var funnelIn = smoothstep(0.24, uPeak + 0.01, u);
      var postRelax = smoothstep(uPeak + 0.08, 0.94, u);
      var funnelFactor = clamp(funnelIn - 0.06 * postRelax, 0, 1);
      var spread = lerp(cfg.leftSpread, cfg.lockSpread, funnelFactor);

      var crestEnv = gaussian(u, uPeak, cfg.crestSigma);
      var preEnv = gaussian(u, uPeak - 0.18, 0.13);
      var du = u - uPeak;
      var waveOffset =
        Math.sin(du * 13.0 - phase * 0.6 + track.signed * 1.05) * 0.032 * crestEnv +
        Math.cos(du * 22.0 + track.phaseA - phase * 0.35) * 0.012 * crestEnv +
        Math.sin(u * 8.5 + track.phaseB + phase * 0.25) * 0.01 * preEnv;

      var ridgeLift = -0.022 * gaussian(u, uPeak, 0.095);

      return 0.5 + track.signed * spread + waveOffset + ridgeLift * (1 - 0.45 * Math.abs(track.signed));
    }

    // Cross-correlation-inspired multimodal waveform silhouette centered cleanly at uPeak
    // Primary correlation crest sits directly on the Match Lock axis with organic harmonic side lobes
    function evaluateEnvelope(u, phase, cfg) {
      var uPeak = cfg.uPeak;
      var du = u - uPeak;

      var mainPeak = gaussian(u, uPeak, cfg.crestSigma * 0.68);
      var leftLobe = gaussian(u, uPeak - 0.155, cfg.crestSigma * 0.62) * 0.58;
      var rightLobe = gaussian(u, uPeak + 0.145, cfg.crestSigma * 0.58) * 0.50;
      var wideEnv = gaussian(u, uPeak, cfg.crestSigma * 1.38);

      // Phase-locked cosine carrier peaks cleanly at du = 0 (canonical match lock)
      var breath = Math.sin(phase * 0.55) * 0.035;
      var hMain = 0.5 + 0.5 * Math.cos(du * 23.0 - phase * 0.45);
      var hFine = 0.5 + 0.5 * Math.cos(du * 46.0 + 0.4 + phase * 0.3);
      var hOrg = fbm1D(u * 13.0 + 2.9, 3);

      var center =
        0.5 +
        Math.sin(du * 11.5 - phase * 0.4) * 0.018 * wideEnv -
        0.012 * mainPeak;

      var peakScale = cfg.compact ? 0.365 : 0.395;
      var upperAmp =
        0.022 +
        peakScale * (0.64 + 0.20 * hMain + 0.10 * hFine + 0.06 * hOrg + breath) * mainPeak +
        peakScale * 0.48 * (0.45 + 0.35 * hFine + 0.20 * hOrg) * leftLobe +
        peakScale * 0.40 * (0.45 + 0.35 * hMain + 0.20 * hOrg) * rightLobe;

      var lowerAmp =
        0.020 +
        peakScale * 0.86 * (0.58 + 0.20 * hMain + 0.14 * hOrg + 0.08 * (1 - hFine) + breath * 0.8) * mainPeak +
        peakScale * 0.44 * (0.45 + 0.35 * hOrg + 0.20 * hMain) * leftLobe +
        peakScale * 0.36 * (0.45 + 0.35 * (1 - hFine * 0.5) + 0.20 * hOrg) * rightLobe;

      return {
        center: center,
        upper: upperAmp,
        lower: lowerAmp,
        mainPeak: mainPeak,
        leftLobe: leftLobe,
        rightLobe: rightLobe,
        wideEnv: wideEnv,
        hMain: hMain,
        hFine: hFine
      };
    }

    // Continuous dual-channel halftone intensity + smooth seam-free topographic displacement
    function evaluateField(u, v, phase, cfg) {
      // Graceful fade inside left and right safe margins so artwork never clips on mobile or desktop
      var edgeLeft = smoothstep(0.015, 0.075, u);
      var edgeRight = 1 - smoothstep(cfg.compact ? 0.86 : 0.885, 0.965, u);
      var edgeX = edgeLeft * edgeRight;
      if (edgeX <= 0.001) return { pale: 0, orange: 0, dispY: 0 };

      var uPeak = cfg.uPeak;
      var tracks = cfg.tracks;
      var bandStrength = 0;
      var bandWarmth = 0;
      var bandHalfH = cfg.bandHalfH;

      // Subtle traveling keyframe scan highlight (canonical position at phase = 0)
      var scanPos = ((uPeak - 0.28 + phase * 0.03) % 1.1 + 1.1) % 1.1 - 0.05;
      var scanGlow = gaussian(u, scanPos, 0.065) * (phase === 0 ? 0.18 : 0.28);

      // 1. Stacked video-frame fingerprint strips (bold, crisp slit-scan strata on the left)
      var leftWeight = lerp(1.12, 0.46, smoothstep(uPeak - 0.14, uPeak + 0.05, u));
      for (var t = 0; t < tracks.length; t++) {
        var tr = tracks[t];
        var ty = computeTrackY(tr, u, phase, cfg);
        var dy = Math.abs(v - ty);
        var localHalf = bandHalfH * lerp(1.0, 1.22, gaussian(u, uPeak, 0.16));
        if (dy < localHalf * 2.5) {
          var profile = Math.exp(-0.5 * Math.pow(dy / localHalf, 2.2));
          var cut = sampleTrackCut(tr, u);
          var frameRipple = 0.78 + 0.22 * Math.sin(u * 124 * (0.85 + 0.25 * tr.frac) + tr.phaseA);
          var distToEdge = Math.min(u - cut.start, cut.end - u);
          var cutGap = smoothstep(0.0, 0.0038, distToEdge);

          var contrib = profile * cut.intensity * frameRipple * tr.weight * (0.28 + 0.72 * cutGap) * leftWeight;
          if (contrib > bandStrength) bandStrength = contrib;
          else bandStrength = Math.min(1.08, bandStrength + contrib * 0.2);

          var warmContrib = profile * cut.warmth * (0.72 + 0.65 * scanGlow) * cutGap;
          if (warmContrib > bandWarmth) bandWarmth = warmContrib;
        }
      }

      // 2. Sculptural multimodal convergence waveform (cross-correlation match peak + side lobes)
      var env = evaluateEnvelope(u, phase, cfg);
      var relV = v - env.center;
      var localAmp = relV < 0 ? env.upper : env.lower;
      var normDist = Math.abs(relV) / Math.max(0.02, localAmp);

      var waveEnv = clamp(env.mainPeak * 1.15 + env.leftLobe * 0.92 + env.rightLobe * 0.85, 0, 1.1);
      var waveBody = smoothstep(1.12, 0.05, normDist) * waveEnv;

      // Concentric spectral contour bands carve airy dark negative space between dot ridges
      var contourPhase = normDist * Math.PI * 4.4 - phase * 0.5 + (u - uPeak) * 5.5;
      var ridgePale = 0.36 + 0.64 * (0.5 + 0.5 * Math.cos(contourPhase));
      var ridgeOrange = 0.38 + 0.62 * (0.5 + 0.5 * Math.sin(contourPhase - 0.5));
      var crestRim = gaussian(normDist, 0.86, 0.17) * (env.mainPeak + env.leftLobe * 0.5 + env.rightLobe * 0.45);

      // Clean, focused right-hand resolved match pulse train (gracefully tapering before right margin)
      var lockEnv = smoothstep(uPeak + 0.04, uPeak + 0.14, u) * (1 - smoothstep(0.84, 0.95, u));
      var lockPulse = 0.45 + 0.55 * (0.5 + 0.5 * Math.cos((u - uPeak) * 64.0 - phase * 0.85));
      var lockCore =
        lockEnv *
        Math.exp(-0.5 * Math.pow(relV / (cfg.compact ? 0.034 : 0.026), 2.0)) *
        lockPulse;

      // Complementary pale/orange channel balance ensures crisp dot separation everywhere
      var orangeCoreMask =
        (env.mainPeak * 1.05 + env.leftLobe * 0.58 + env.rightLobe * 0.62) *
        smoothstep(1.06, 0.04, normDist);

      var pale =
        (bandStrength +
          waveBody * ridgePale * lerp(0.82, 0.44, clamp(orangeCoreMask, 0, 1)) +
          crestRim * 0.32 +
          lockCore * 0.52) *
        edgeX;

      var orange =
        (clamp(orangeCoreMask, 0, 1) * ridgeOrange * (0.74 + 0.30 * env.hFine) +
          crestRim * 0.64 +
          bandWarmth * 0.72 +
          lockCore * 0.74) *
        edgeX;

      // Smooth zero-crossing vertical grid displacement ("Breaking the Grid" without seam tearing)
      var smoothSign = Math.tanh(relV * 13.0);
      var dispY =
        smoothSign *
        waveBody *
        env.wideEnv *
        cfg.gridBreakAmp *
        (0.45 + 0.55 * Math.cos((u - uPeak) * 20.0 - phase * 0.4));

      return {
        pale: clamp(pale, 0, 1.04),
        orange: clamp(orange, 0, 1.04),
        dispY: dispY
      };
    }

    // Build precomputed spatial grids on resize
    function buildScene(w, h) {
      var compact = w < 560;
      var veryNarrow = w < 380;

      var padX = compact ? clamp(w * 0.05, 16, 26) : clamp(w * 0.038, 28, 48);
      var padY = compact ? clamp(h * 0.098, 22, 32) : clamp(h * 0.095, 26, 44);
      var innerW = Math.max(40, w - padX * 2);
      var innerH = Math.max(40, h - padY * 2);

      // Fine-grain halftone pitch tuned for crisp dot separation on both desktop 21:9 and mobile 4:3
      var pitch = veryNarrow
        ? 4.7
        : compact
        ? 5.0
        : w < 900
        ? 5.3
        : clamp(w / 210, 5.3, 6.0);

      var trackCount = compact ? 7 : 9;
      var tracks = buildTrackSpecs(trackCount, 20260401);

      var cfg = {
        w: w,
        h: h,
        compact: compact,
        padX: padX,
        padY: padY,
        innerW: innerW,
        innerH: innerH,
        pitch: pitch,
        uPeak: compact ? 0.57 : 0.615,
        crestSigma: compact ? 0.145 : 0.132,
        leftSpread: compact ? 0.385 : 0.395,
        lockSpread: compact ? 0.042 : 0.036,
        bandHalfH: compact ? 0.024 : 0.020,
        gridBreakAmp: pitch * 0.40,
        tracks: tracks
      };

      // Channel 1: Pale chalk horizontal halftone lattice (hex-staggered for organic print grain)
      var cols = Math.floor(innerW / pitch) + 1;
      var rows = Math.floor(innerH / pitch) + 1;
      var startX = padX + (innerW - (cols - 1) * pitch) * 0.5;
      var startY = padY + (innerH - (rows - 1) * pitch) * 0.5;

      var rng = mulberry32(918273);
      var paleMax = cols * rows;
      var paleX = new Float32Array(paleMax);
      var paleY = new Float32Array(paleMax);
      var paleU = new Float32Array(paleMax);
      var paleV = new Float32Array(paleMax);
      var paleJitter = new Float32Array(paleMax);
      var idx = 0;

      for (var r = 0; r < rows; r++) {
        var stagger = (r & 1) ? pitch * 0.5 : 0;
        var y = startY + r * pitch;
        var v = (y - padY) / innerH;
        for (var c = 0; c < cols; c++) {
          var x = startX + c * pitch + stagger;
          if (x > w - padX + 0.5) continue;
          paleX[idx] = x;
          paleY[idx] = y;
          paleU[idx] = (x - padX) / innerW;
          paleV[idx] = v;
          paleJitter[idx] = (rng() - 0.5) * 0.14;
          idx++;
        }
      }

      // Channel 2: Warm orange halftone screen rotated by 18° (Multichannel Halftoning)
      var angle = 18 * DEG;
      var cosA = Math.cos(angle);
      var sinA = Math.sin(angle);
      var cx = padX + innerW * cfg.uPeak;
      var cy = padY + innerH * 0.5;
      var orangePitch = pitch * 1.07;
      var diag = Math.hypot(innerW, innerH) * 0.65;
      var steps = Math.ceil(diag / orangePitch);

      var oListX = [];
      var oListY = [];
      var oListU = [];
      var oListV = [];
      var oListJ = [];

      for (var gy = -steps; gy <= steps; gy++) {
        for (var gx = -steps; gx <= steps; gx++) {
          var lx = gx * orangePitch;
          var ly = gy * orangePitch;
          var rx = cx + lx * cosA - ly * sinA;
          var ry = cy + lx * sinA + ly * cosA;
          if (rx < padX || rx > w - padX || ry < padY || ry > h - padY) continue;
          oListX.push(rx);
          oListY.push(ry);
          oListU.push((rx - padX) / innerW);
          oListV.push((ry - padY) / innerH);
          oListJ.push((rng() - 0.5) * 0.15);
        }
      }

      // Deterministic archival stipple micro-grain along high-energy shoulders
      var stippleTarget = compact ? 400 : 860;
      var stippleX = new Float32Array(stippleTarget);
      var stippleY = new Float32Array(stippleTarget);
      var stippleR = new Float32Array(stippleTarget);
      var stippleWarm = new Uint8Array(stippleTarget);
      var sCount = 0;
      var attempts = 0;
      while (sCount < stippleTarget && attempts < stippleTarget * 12) {
        attempts++;
        var u = rng() < 0.68
          ? clamp(cfg.uPeak + (rng() + rng() - 1) * 0.30, 0.04, 0.94)
          : 0.04 + rng() * 0.90;
        var v = clamp(0.5 + (rng() + rng() + rng() - 1.5) * 0.36, 0.05, 0.95);
        var f = evaluateField(u, v, 0, cfg);
        var energy = Math.max(f.pale, f.orange * 1.12);
        if (energy > 0.14 && rng() < energy * 0.95) {
          stippleX[sCount] = padX + u * innerW;
          stippleY[sCount] = padY + v * innerH;
          stippleR[sCount] = 0.4 + rng() * (compact ? 0.55 : 0.65);
          stippleWarm[sCount] = f.orange > f.pale * 0.72 && rng() < 0.68 ? 1 : 0;
          sCount++;
        }
      }

      var slicePositions = compact
        ? [0.11, 0.25, 0.41, cfg.uPeak, 0.76, 0.89]
        : [0.08, 0.19, 0.31, 0.45, cfg.uPeak, 0.76, 0.88];

      return {
        cfg: cfg,
        paleCount: idx,
        paleX: paleX,
        paleY: paleY,
        paleU: paleU,
        paleV: paleV,
        paleJitter: paleJitter,
        orangeCount: oListX.length,
        orangeX: Float32Array.from(oListX),
        orangeY: Float32Array.from(oListY),
        orangeU: Float32Array.from(oListU),
        orangeV: Float32Array.from(oListV),
        orangeJitter: Float32Array.from(oListJ),
        stippleCount: sCount,
        stippleX: stippleX,
        stippleY: stippleY,
        stippleR: stippleR,
        stippleWarm: stippleWarm,
        slicePositions: slicePositions
      };
    }

    function drawBackground(scene) {
      var cfg = scene.cfg;
      var w = cfg.w;
      var h = cfg.h;
      var peakX = cfg.padX + cfg.innerW * cfg.uPeak;
      var peakY = cfg.padY + cfg.innerH * 0.48;

      ctx.fillStyle = '#121417';
      ctx.fillRect(0, 0, w, h);

      var coolGrad = ctx.createRadialGradient(
        w * 0.64,
        h * 0.44,
        0,
        w * 0.64,
        h * 0.44,
        Math.max(w, h) * 0.8
      );
      coolGrad.addColorStop(0, 'rgba(38, 43, 52, 0.76)');
      coolGrad.addColorStop(0.58, 'rgba(20, 23, 28, 0.35)');
      coolGrad.addColorStop(1, 'rgba(13, 15, 18, 0.92)');
      ctx.fillStyle = coolGrad;
      ctx.fillRect(0, 0, w, h);

      // Restrained warm ember radiance behind the primary match peak
      var warmRadius = Math.max(cfg.innerW * 0.28, cfg.innerH * 0.60);
      var warmGrad = ctx.createRadialGradient(peakX, peakY, 0, peakX, peakY, warmRadius);
      warmGrad.addColorStop(0, 'rgba(216, 94, 40, 0.14)');
      warmGrad.addColorStop(0.45, 'rgba(176, 67, 28, 0.055)');
      warmGrad.addColorStop(1, 'rgba(176, 67, 28, 0)');
      ctx.fillStyle = warmGrad;
      ctx.fillRect(0, 0, w, h);
    }

    // Layer 1: Minimalist technical registration hairlines & temporal ruler ticks
    function drawRegistrationGuides(scene) {
      var cfg = scene.cfg;
      var w = cfg.w;
      var h = cfg.h;
      var peakX = cfg.padX + cfg.innerW * cfg.uPeak;
      var midY = Math.round(cfg.padY + cfg.innerH * 0.5) + 0.5;

      ctx.save();

      // Faint horizontal datum rule
      ctx.strokeStyle = 'rgba(244, 241, 234, 0.065)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cfg.padX, midY);
      ctx.lineTo(w - cfg.padX, midY);
      ctx.stroke();

      // Keyframe vertical guide slices + rust-orange Match Lock axis
      var slices = scene.slicePositions;
      for (var i = 0; i < slices.length; i++) {
        var sx = Math.round(cfg.padX + slices[i] * cfg.innerW) + 0.5;
        var isPeak = Math.abs(slices[i] - cfg.uPeak) < 0.005;
        ctx.strokeStyle = isPeak
          ? 'rgba(228, 122, 72, 0.34)'
          : 'rgba(244, 241, 234, 0.055)';
        ctx.lineWidth = isPeak ? 1 : 0.75;
        ctx.beginPath();
        ctx.moveTo(sx, cfg.padY * 0.68);
        ctx.lineTo(sx, h - cfg.padY * 0.68);
        ctx.stroke();

        if (isPeak) {
          var bW = cfg.compact ? 5 : 7;
          var topY = Math.round(cfg.padY * 0.68) + 0.5;
          var botY = Math.round(h - cfg.padY * 0.68) + 0.5;
          ctx.strokeStyle = 'rgba(240, 152, 102, 0.78)';
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.moveTo(sx - bW, topY);
          ctx.lineTo(sx + bW, topY);
          ctx.moveTo(sx - bW, botY);
          ctx.lineTo(sx + bW, botY);
          ctx.stroke();
        }
      }

      // Top & bottom calibrated ruler ticks (kept well clear of CSS .hero__tick corners)
      var railLeft = Math.max(46, cfg.padX + 10);
      var railRight = w - Math.max(46, cfg.padX + 10);
      var tickCount = cfg.compact ? 18 : 36;
      var topRailY = cfg.compact ? 11 : 14;
      var botRailY = h - topRailY;

      ctx.strokeStyle = 'rgba(244, 241, 234, 0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (var k = 0; k <= tickCount; k++) {
        var tx = Math.round(lerp(railLeft, railRight, k / tickCount)) + 0.5;
        var len = k % 6 === 0 ? 5 : 2.5;
        ctx.moveTo(tx, topRailY);
        ctx.lineTo(tx, topRailY + len);
        ctx.moveTo(tx, botRailY);
        ctx.lineTo(tx, botRailY - len);
      }
      ctx.stroke();

      // Subtle diamond reticle marking match convergence origin on datum
      var dSize = cfg.compact ? 4 : 5;
      ctx.strokeStyle = 'rgba(244, 160, 118, 0.58)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(peakX, midY - dSize);
      ctx.lineTo(peakX + dSize, midY);
      ctx.lineTo(peakX, midY + dSize);
      ctx.lineTo(peakX - dSize, midY);
      ctx.closePath();
      ctx.stroke();

      ctx.restore();
    }

    // Layer 2: Dual-channel fine-grain halftone field (Pale Chalk + 18° Rotated Warm Orange)
    function drawHalftoneChannels(scene, phase) {
      var cfg = scene.cfg;
      var maxPaleR = cfg.pitch * 0.305;
      var maxOrangeR = cfg.pitch * 0.34;

      var paleBucketCount = PALE_BUCKETS.length;
      var orangeBucketCount = ORANGE_BUCKETS.length;
      var paleBuckets = new Array(paleBucketCount);
      var orangeBuckets = new Array(orangeBucketCount);
      var b;
      for (b = 0; b < paleBucketCount; b++) paleBuckets[b] = [];
      for (b = 0; b < orangeBucketCount; b++) orangeBuckets[b] = [];

      var pCount = scene.paleCount;
      var pX = scene.paleX;
      var pY = scene.paleY;
      var pU = scene.paleU;
      var pV = scene.paleV;
      var pJ = scene.paleJitter;

      for (var i = 0; i < pCount; i++) {
        var f = evaluateField(pU[i], pV[i], phase, cfg);
        var val = f.pale + pJ[i] * f.pale;
        if (val < 0.085) continue;

        var norm = clamp((val - 0.085) / 0.92, 0, 1);
        var radius = Math.pow(norm, 0.88) * maxPaleR;
        if (radius < 0.38) continue;

        var bi = Math.min(paleBucketCount - 1, (norm * paleBucketCount) | 0);
        paleBuckets[bi].push(pX[i], pY[i] + f.dispY, radius);
      }

      for (b = 0; b < paleBucketCount; b++) {
        var pts = paleBuckets[b];
        if (!pts.length) continue;
        ctx.fillStyle = PALE_BUCKETS[b];
        ctx.beginPath();
        for (var j = 0; j < pts.length; j += 3) {
          var dx = pts[j];
          var dy = pts[j + 1];
          var dr = pts[j + 2];
          ctx.moveTo(dx + dr, dy);
          ctx.arc(dx, dy, dr, 0, TAU);
        }
        ctx.fill();
      }

      var oCount = scene.orangeCount;
      var oX = scene.orangeX;
      var oY = scene.orangeY;
      var oU = scene.orangeU;
      var oV = scene.orangeV;
      var oJ = scene.orangeJitter;

      for (var m = 0; m < oCount; m++) {
        var fo = evaluateField(oU[m], oV[m], phase, cfg);
        var oval = fo.orange + oJ[m] * fo.orange;
        if (oval < 0.13) continue;

        var onorm = clamp((oval - 0.13) / 0.88, 0, 1);
        var oradius = Math.pow(onorm, 0.9) * maxOrangeR;
        if (oradius < 0.42) continue;

        var obi = Math.min(orangeBucketCount - 1, (onorm * orangeBucketCount) | 0);
        orangeBuckets[obi].push(oX[m], oY[m] + fo.dispY * 1.05, oradius);
      }

      for (b = 0; b < orangeBucketCount; b++) {
        var opts = orangeBuckets[b];
        if (!opts.length) continue;
        ctx.fillStyle = ORANGE_BUCKETS[b];
        ctx.beginPath();
        for (var k = 0; k < opts.length; k += 3) {
          var ox = opts[k];
          var oy = opts[k + 1];
          var or = opts[k + 2];
          ctx.moveTo(ox + or, oy);
          ctx.arc(ox, oy, or, 0, TAU);
        }
        ctx.fill();
      }
    }

    // Layer 3: Pale converging track traces + warm orange resonance contours + alignment nodes
    function drawSignalTraces(scene, phase) {
      var cfg = scene.cfg;
      var tracks = cfg.tracks;
      var steps = cfg.compact ? 104 : 180;
      var uPeak = cfg.uPeak;

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // 3a. Pale converging track traces guiding each stacked video-frame strip into the match lock
      for (var t = 0; t < tracks.length; t++) {
        var tr = tracks[t];
        var grad = ctx.createLinearGradient(cfg.padX, 0, cfg.w - cfg.padX, 0);
        var peakA = tr.isPrimary ? 0.36 : 0.21;
        grad.addColorStop(0, 'rgba(244, 241, 234, 0.04)');
        grad.addColorStop(0.16, 'rgba(244, 241, 234, ' + (peakA * 0.78) + ')');
        grad.addColorStop(uPeak, 'rgba(244, 241, 234, ' + peakA + ')');
        grad.addColorStop(0.84, 'rgba(244, 241, 234, ' + (peakA * 0.55) + ')');
        grad.addColorStop(0.95, 'rgba(244, 241, 234, 0)');

        ctx.strokeStyle = grad;
        ctx.lineWidth = tr.isPrimary ? 0.9 : 0.65;
        ctx.beginPath();

        for (var s = 0; s <= steps; s++) {
          var u = 0.035 + (s / steps) * 0.915;
          var yNorm = computeTrackY(tr, u, phase, cfg);
          var x = cfg.padX + u * cfg.innerW;
          var y = cfg.padY + yNorm * cfg.innerH;
          if (s === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      // 3b. Sculptural upper & lower waveform envelope traces + central matched resonance spine
      var upperPoints = [];
      var lowerPoints = [];
      var corePoints = [];

      for (var p = 0; p <= steps; p++) {
        var pu = 0.045 + (p / steps) * 0.90;
        var xPos = cfg.padX + pu * cfg.innerW;
        var env = evaluateEnvelope(pu, phase, cfg);
        var du = pu - uPeak;

        var coreY =
          env.center +
          Math.sin(du * 25.0 - phase * 0.75) * 0.036 * env.mainPeak +
          Math.sin(du * 50.0 + 0.5) * 0.01 * (env.mainPeak + env.rightLobe);

        upperPoints.push(xPos, cfg.padY + (env.center - env.upper * 0.92) * cfg.innerH);
        lowerPoints.push(xPos, cfg.padY + (env.center + env.lower * 0.92) * cfg.innerH);
        corePoints.push(xPos, cfg.padY + coreY * cfg.innerH);
      }

      // Pale lower harmonic contour trace
      var paleGrad = ctx.createLinearGradient(cfg.padX, 0, cfg.w - cfg.padX, 0);
      paleGrad.addColorStop(0, 'rgba(244, 241, 234, 0)');
      paleGrad.addColorStop(0.28, 'rgba(244, 241, 234, 0.14)');
      paleGrad.addColorStop(uPeak, 'rgba(246, 243, 236, 0.64)');
      paleGrad.addColorStop(0.84, 'rgba(244, 241, 234, 0.22)');
      paleGrad.addColorStop(0.95, 'rgba(244, 241, 234, 0)');

      ctx.strokeStyle = paleGrad;
      ctx.lineWidth = cfg.compact ? 0.95 : 1.05;
      ctx.beginPath();
      for (var lp = 0; lp < lowerPoints.length; lp += 2) {
        if (lp === 0) ctx.moveTo(lowerPoints[lp], lowerPoints[lp + 1]);
        else ctx.lineTo(lowerPoints[lp], lowerPoints[lp + 1]);
      }
      ctx.stroke();

      // Warm orange upper crest contour trace peaking cleanly at the Match Lock axis
      var orangeGrad = ctx.createLinearGradient(cfg.padX, 0, cfg.w - cfg.padX, 0);
      orangeGrad.addColorStop(0, 'rgba(176, 67, 28, 0)');
      orangeGrad.addColorStop(0.28, 'rgba(218, 102, 50, 0.22)');
      orangeGrad.addColorStop(uPeak, 'rgba(255, 196, 152, 0.94)');
      orangeGrad.addColorStop(0.83, 'rgba(232, 118, 62, 0.42)');
      orangeGrad.addColorStop(0.94, 'rgba(176, 67, 28, 0)');

      ctx.strokeStyle = 'rgba(232, 108, 52, 0.15)';
      ctx.lineWidth = cfg.compact ? 2.6 : 3.2;
      ctx.beginPath();
      for (var ug = 0; ug < upperPoints.length; ug += 2) {
        if (ug === 0) ctx.moveTo(upperPoints[ug], upperPoints[ug + 1]);
        else ctx.lineTo(upperPoints[ug], upperPoints[ug + 1]);
      }
      ctx.stroke();

      ctx.strokeStyle = orangeGrad;
      ctx.lineWidth = cfg.compact ? 1.05 : 1.2;
      ctx.stroke();

      // Subtle warm-orange resolved signal spine emerging from convergence peak into right lock
      var spineGrad = ctx.createLinearGradient(cfg.padX, 0, cfg.w - cfg.padX, 0);
      spineGrad.addColorStop(0, 'rgba(240, 140, 82, 0)');
      spineGrad.addColorStop(0.40, 'rgba(240, 140, 82, 0.16)');
      spineGrad.addColorStop(uPeak, 'rgba(255, 214, 180, 0.80)');
      spineGrad.addColorStop(0.80, 'rgba(244, 152, 96, 0.56)');
      spineGrad.addColorStop(0.94, 'rgba(240, 140, 82, 0)');

      ctx.strokeStyle = spineGrad;
      ctx.lineWidth = cfg.compact ? 0.9 : 1.0;
      ctx.beginPath();
      for (var cp = 0; cp < corePoints.length; cp += 2) {
        if (cp === 0) ctx.moveTo(corePoints[cp], corePoints[cp + 1]);
        else ctx.lineTo(corePoints[cp], corePoints[cp + 1]);
      }
      ctx.stroke();

      // 3c. Minimalist optical alignment nodes at correlation peak & flanking side lobes
      var nodeSpecs = [
        { u: uPeak - 0.155, upper: true, main: false },
        { u: uPeak - 0.085, upper: false, main: false },
        { u: uPeak, upper: true, main: true },
        { u: uPeak + 0.085, upper: false, main: false },
        { u: uPeak + 0.145, upper: true, main: false }
      ];

      for (var n = 0; n < nodeSpecs.length; n++) {
        var ns = nodeSpecs[n];
        var idxFloat = clamp(((ns.u - 0.045) / 0.90) * steps, 0, steps);
        var idxStep = Math.round(idxFloat) * 2;
        var nx = upperPoints[idxStep];
        var ny = ns.upper ? upperPoints[idxStep + 1] : lowerPoints[idxStep + 1];

        ctx.strokeStyle = ns.main ? 'rgba(255, 212, 176, 0.96)' : 'rgba(244, 241, 234, 0.65)';
        ctx.lineWidth = ns.main ? 1.25 : 0.9;
        ctx.beginPath();
        ctx.arc(nx, ny, ns.main ? 3.8 : 2.3, 0, TAU);
        ctx.stroke();

        ctx.fillStyle = ns.main ? '#ff9d62' : '#e08a63';
        ctx.beginPath();
        ctx.arc(nx, ny, ns.main ? 1.5 : 0.9, 0, TAU);
        ctx.fill();
      }

      ctx.restore();
    }

    // Layer 4: Fine archival stipple micro-grain
    function drawStippleGrain(scene) {
      var count = scene.stippleCount;
      var sx = scene.stippleX;
      var sy = scene.stippleY;
      var sr = scene.stippleR;
      var sw = scene.stippleWarm;

      ctx.fillStyle = 'rgba(244, 241, 234, 0.25)';
      ctx.beginPath();
      for (var i = 0; i < count; i++) {
        if (sw[i]) continue;
        var r = sr[i];
        ctx.moveTo(sx[i] + r, sy[i]);
        ctx.arc(sx[i], sy[i], r, 0, TAU);
      }
      ctx.fill();

      ctx.fillStyle = 'rgba(244, 152, 98, 0.38)';
      ctx.beginPath();
      for (var j = 0; j < count; j++) {
        if (!sw[j]) continue;
        var rw = sr[j];
        ctx.moveTo(sx[j] + rw, sy[j]);
        ctx.arc(sx[j], sy[j], rw, 0, TAU);
      }
      ctx.fill();
    }

    function render(phase) {
      if (!state.scene) return;
      drawBackground(state.scene);
      drawRegistrationGuides(state.scene);
      drawHalftoneChannels(state.scene, phase);
      drawSignalTraces(state.scene, phase);
      drawStippleGrain(state.scene);
    }

    function stopLoop() {
      if (state.rafId) {
        window.cancelAnimationFrame(state.rafId);
        state.rafId = 0;
      }
    }

    function tick(ts) {
      state.rafId = 0;
      if (state.reducedMotion || document.hidden || !state.inView) return;

      // Gentle ~30fps cadence for calm, battery-friendly ambient drift
      if (!state.lastFrameTs) state.lastFrameTs = ts;
      var dt = ts - state.lastFrameTs;
      if (dt >= 32) {
        state.lastFrameTs = ts;
        state.phase += Math.min(dt, 100) * 0.00022;
        render(state.phase);
      }
      state.rafId = window.requestAnimationFrame(tick);
    }

    function syncAnimation() {
      if (state.reducedMotion || document.hidden || !state.inView) {
        stopLoop();
        if (state.reducedMotion) {
          state.phase = 0;
          render(0);
        }
        return;
      }
      if (!state.rafId) {
        state.lastFrameTs = 0;
        state.rafId = window.requestAnimationFrame(tick);
      }
    }

    function watchDpr() {
      if (typeof window.matchMedia !== 'function') return;
      if (state.dprMedia && state.dprListener) {
        if (typeof state.dprMedia.removeEventListener === 'function') {
          state.dprMedia.removeEventListener('change', state.dprListener);
        } else if (typeof state.dprMedia.removeListener === 'function') {
          state.dprMedia.removeListener(state.dprListener);
        }
      }
      var currentDpr = window.devicePixelRatio || 1;
      var mq = window.matchMedia('(resolution: ' + currentDpr + 'dppx)');
      var onChange = function () {
        resize();
        watchDpr();
      };
      state.dprMedia = mq;
      state.dprListener = onChange;
      if (typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', onChange);
      } else if (typeof mq.addListener === 'function') {
        mq.addListener(onChange);
      }
    }

    function resize() {
      var rect = canvas.getBoundingClientRect();
      var cssW = Math.round(rect.width || canvas.clientWidth || 0);
      var cssH = Math.round(rect.height || canvas.clientHeight || 0);
      if (cssW < 2 || cssH < 2) return;

      var dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      if (cssW === state.width && cssH === state.height && dpr === state.dpr && state.scene) {
        return;
      }

      state.width = cssW;
      state.height = cssH;
      state.dpr = dpr;

      canvas.width = Math.max(1, Math.round(cssW * dpr));
      canvas.height = Math.max(1, Math.round(cssH * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      state.scene = buildScene(cssW, cssH);
      // Canonical static hero composition renders immediately on frame 0
      render(state.reducedMotion ? 0 : state.phase);
      syncAnimation();
    }

    if (typeof window.ResizeObserver === 'function') {
      var ro = new window.ResizeObserver(function () {
        resize();
      });
      ro.observe(canvas);
    }
    window.addEventListener('resize', resize, { passive: true });

    if (typeof window.IntersectionObserver === 'function') {
      var io = new window.IntersectionObserver(
        function (entries) {
          for (var i = 0; i < entries.length; i++) {
            state.inView = entries[i].isIntersecting;
          }
          syncAnimation();
        },
        { threshold: 0.02 }
      );
      io.observe(canvas);
    }

    document.addEventListener('visibilitychange', syncAnimation);

    var onMotionChange = function (e) {
      state.reducedMotion = !!e.matches;
      syncAnimation();
    };
    if (typeof reducedMotionQuery.addEventListener === 'function') {
      reducedMotionQuery.addEventListener('change', onMotionChange);
    } else if (typeof reducedMotionQuery.addListener === 'function') {
      reducedMotionQuery.addListener(onMotionChange);
    }

    watchDpr();
    resize();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initHero, { once: true });
  } else {
    initHero();
  }
})();
