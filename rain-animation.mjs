// Schematic rainfall animation for the daily forecast cards.
// The scene is decorative: streak density and speed follow the selected
// hour's modelled rainfall rate (mm/h). It is not radar, video or measured rain.

const TAU = Math.PI * 2;
const MAX_DPR = 2;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function randomBetween(min, max) {
  return min + Math.random() * (max - min);
}

function intensityFactor(mmPerHour) {
  const mm = Number(mmPerHour);
  if (!Number.isFinite(mm) || mm <= 0) return 0;
  // Compress the 0..20+ mm/h range so light rain is still visible.
  return Math.pow(clamp(mm / 20, 0, 1), 0.55);
}

function noopScene() {
  return {
    setIntensity() {},
    start() {},
    stop() {},
    redraw() {},
    resize() {},
    destroy() {},
    isRunning: () => false,
    getIntensity: () => 0,
  };
}

export function createRainScene(canvas, { intensityMmPerHour = 0 } = {}) {
  const ctx = canvas && typeof canvas.getContext === "function"
    ? canvas.getContext("2d", { alpha: false })
    : null;
  if (!canvas || !ctx) return noopScene();

  let width = 0;
  let height = 0;
  let dpr = 1;
  let intensity = Math.max(0, Number(intensityMmPerHour) || 0);
  let factor = intensityFactor(intensity);
  let drops = [];
  let ripples = [];
  let skyGradient = null;
  let groundGradient = null;
  let mistGradient = null;
  let running = false;
  let destroyed = false;
  let rafId = 0;
  let lastTime = 0;
  let elapsed = 0;

  const maxDropCount = () => Math.round(clamp((width * height) / 1600, 70, 320));

  function makeDrop({ fromTop = false } = {}) {
    const seed = Math.random();
    const drop = {
      x: randomBetween(-width * 0.08, width * 1.04),
      y: fromTop ? randomBetween(-height * 0.25, -20) : randomBetween(-height * 0.1, height * 0.92),
      seed,
      speed: 0,
      length: 0,
      alpha: 0,
      lineWidth: 1,
      drift: 0,
    };
    applyDropCharacter(drop);
    return drop;
  }

  function applyDropCharacter(drop) {
    const grow = 0.55 + 0.7 * factor;
    drop.speed = height * (0.6 + 0.9 * drop.seed) * grow;
    drop.length = (8 + 22 * drop.seed) * grow;
    drop.alpha = clamp(0.18 + 0.4 * drop.seed + 0.22 * factor, 0.14, 0.86);
    drop.lineWidth = 0.85 + 0.9 * drop.seed;
    drop.drift = -drop.speed * (0.1 + 0.15 * drop.seed);
  }

  function retargetDrops({ spread = false } = {}) {
    const target = factor > 0
      ? Math.round(maxDropCount() * (0.06 + 0.94 * factor))
      : 0;
    while (drops.length > target) drops.pop();
    while (drops.length < target) drops.push(makeDrop({ fromTop: false }));
    if (spread || factor === 0) {
      drops = drops.slice(0, target).map((drop) => makeDrop());
    } else {
      drops.forEach(applyDropCharacter);
    }
  }

  function resize() {
    if (destroyed) return;
    const rect = canvas.getBoundingClientRect();
    const nextWidth = Math.round(rect.width);
    const nextHeight = Math.round(rect.height);
    if (nextWidth < 2 || nextHeight < 2) return;
    const nextDpr = clamp(globalThis.devicePixelRatio || 1, 1, MAX_DPR);
    if (nextWidth === width && nextHeight === height && nextDpr === dpr) return;
    width = nextWidth;
    height = nextHeight;
    dpr = nextDpr;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    skyGradient = ctx.createLinearGradient(0, 0, 0, height);
    skyGradient.addColorStop(0, "#0b1e2c");
    skyGradient.addColorStop(0.55, "#123642");
    skyGradient.addColorStop(1, "#0d2a30");
    groundGradient = ctx.createLinearGradient(0, height * 0.78, 0, height);
    groundGradient.addColorStop(0, "rgba(7, 26, 30, 0)");
    groundGradient.addColorStop(1, "rgba(4, 16, 20, 0.92)");
    mistGradient = ctx.createRadialGradient(width * 0.7, height * 0.12, 0, width * 0.7, height * 0.12, Math.max(width, height) * 0.8);
    mistGradient.addColorStop(0, "rgba(122, 186, 196, 0.2)");
    mistGradient.addColorStop(0.5, "rgba(66, 132, 148, 0.06)");
    mistGradient.addColorStop(1, "rgba(10, 30, 38, 0)");
    drops = [];
    ripples = [];
    retargetDrops({ spread: true });
    draw();
  }

  function spawnRipple(drop) {
    if (ripples.length >= 18) return;
    const maxRadius = (5 + 20 * Math.random()) * (0.65 + 0.55 * factor);
    ripples.push({
      x: drop.x + drop.length * 0.16,
      y: height - randomBetween(3, Math.max(6, height * 0.08)),
      radius: 1,
      maxRadius,
      life: 0,
      ttl: 0.3 + 0.25 * Math.random(),
    });
  }

  function step(dt) {
    elapsed += dt;
    if (width < 2 || height < 2) return;
    for (const drop of drops) {
      drop.y += drop.speed * dt;
      drop.x += drop.drift * dt;
      if (drop.y - drop.length > height) {
        if (ripples.length < 18 && Math.random() < 0.28) spawnRipple(drop);
        drop.x = randomBetween(-width * 0.08, width * 1.04);
        drop.y = randomBetween(-drop.length * 3 - 12, -drop.length);
        applyDropCharacter(drop);
      }
    }
    for (const ripple of ripples) {
      ripple.life += dt;
      ripple.radius += ripple.maxRadius * dt * 2.4;
    }
    ripples = ripples.filter((ripple) => ripple.life < ripple.ttl);
  }

  function draw() {
    if (destroyed || width < 2 || height < 2) return;
    ctx.fillStyle = skyGradient;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = mistGradient;
    ctx.fillRect(0, 0, width, height);

    // Soft drifting haze bands near the top give the scene depth without
    // competing with the data readouts laid over the canvas.
    ctx.save();
    ctx.globalAlpha = 0.08 + 0.05 * factor;
    ctx.fillStyle = "#d7edf1";
    const drift = (elapsed * (8 + 14 * factor)) % (width + 260);
    ctx.beginPath();
    ctx.ellipse(((width * 0.22 + drift) % (width + 260)) - 130, height * 0.18, width * 0.2, height * 0.085, 0, 0, TAU);
    ctx.ellipse(((width * 0.68 + drift * 0.6) % (width + 260)) - 130, height * 0.1, width * 0.17, height * 0.07, 0, 0, TAU);
    ctx.fill();
    ctx.restore();

    // Low horizon silhouette.
    ctx.fillStyle = groundGradient;
    ctx.fillRect(0, height * 0.78, width, height * 0.22);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, height);
    ctx.lineTo(0, height * 0.9);
    ctx.quadraticCurveTo(width * 0.25, height * 0.84, width * 0.5, height * 0.895);
    ctx.quadraticCurveTo(width * 0.78, height * 0.95, width, height * 0.86);
    ctx.lineTo(width, height);
    ctx.closePath();
    ctx.fillStyle = "rgba(4, 17, 21, 0.88)";
    ctx.fill();
    ctx.restore();

    if (drops.length) {
      ctx.lineCap = "round";
      for (const drop of drops) {
        ctx.strokeStyle = `rgba(197, 233, 243, ${drop.alpha.toFixed(3)})`;
        ctx.lineWidth = drop.lineWidth;
        ctx.beginPath();
        ctx.moveTo(drop.x, drop.y - drop.length);
        ctx.lineTo(drop.x + drop.length * 0.16, drop.y);
        ctx.stroke();
      }
    }
    if (ripples.length) {
      for (const ripple of ripples) {
        const progress = ripple.life / ripple.ttl;
        ctx.strokeStyle = `rgba(170, 222, 236, ${(0.3 * (1 - progress)).toFixed(3)})`;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.ellipse(ripple.x, ripple.y, ripple.radius, ripple.radius * 0.34, 0, 0, TAU);
        ctx.stroke();
      }
    }
  }

  function frame(now) {
    if (!running || destroyed) return;
    const dt = lastTime ? clamp((now - lastTime) / 1000, 0, 0.05) : 0.016;
    lastTime = now;
    step(dt);
    draw();
    rafId = globalThis.requestAnimationFrame(frame);
  }

  function start() {
    if (destroyed || running) return;
    running = true;
    lastTime = 0;
    rafId = globalThis.requestAnimationFrame(frame);
  }

  function stop() {
    running = false;
    if (rafId) globalThis.cancelAnimationFrame(rafId);
    rafId = 0;
  }

  function setIntensity(nextMmPerHour) {
    if (destroyed) return;
    intensity = Math.max(0, Number(nextMmPerHour) || 0);
    factor = intensityFactor(intensity);
    if (factor === 0) ripples = [];
    retargetDrops();
    draw();
  }

  function destroy() {
    stop();
    destroyed = true;
    drops = [];
    ripples = [];
    if (resizeObserver) resizeObserver.disconnect();
    resizeObserver = null;
    canvas.width = 0;
    canvas.height = 0;
  }

  let resizeObserver = typeof ResizeObserver === "function"
    ? new ResizeObserver(() => resize())
    : null;
  if (resizeObserver) resizeObserver.observe(canvas);
  resize();

  return {
    setIntensity,
    start,
    stop,
    redraw: draw,
    resize,
    destroy,
    isRunning: () => running,
    getIntensity: () => intensity,
  };
}

export const RAIN_SCENE_INTERNALS = { intensityFactor };
