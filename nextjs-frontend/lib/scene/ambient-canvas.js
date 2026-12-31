/**
 * AmbientMotionCanvas Singleton
 * Throttled 30fps HTML5 Canvas Kinetic Motion Engine
 * - Higgsfield: Dynamic traveling starfield, undulating chromatic aurora waves & shooting stars
 */

import { getMotionController } from './motion-preference.js';
import { getRenderQualitySpec } from '../../../shared/domain/user-preferences.js';

const FRAME_INTERVAL_MS = 1000 / 30;
const MAX_BACKING_PIXELS = 1600000;
const STAR_COLOR_CHAMPAGNE = 'rgb(233, 200, 162)';
const STAR_COLOR_ICE_BLUE = 'rgb(143, 196, 240)';
const STAR_COLOR_IVORY = 'rgb(244, 239, 228)';
const SHOOTING_STAR_HEAD_COLOR = 'rgb(255, 252, 244)';
const CLOUD_SPECS = [
  {
    radiusFactor: 0.46,
    inner: 'rgba(233, 200, 162, 0.11)',
    mid: 'rgba(182, 144, 114, 0.045)'
  },
  {
    radiusFactor: 0.5,
    inner: 'rgba(116, 178, 232, 0.11)',
    mid: 'rgba(54, 102, 164, 0.045)'
  },
  {
    radiusFactor: 0.38,
    inner: 'rgba(244, 239, 228, 0.055)',
    mid: 'rgba(143, 196, 240, 0.025)'
  }
];
const OCCLUDED_ROUTE_PREFIXES = ['/chat', '/response-lab', '/admin'];

export function isAmbientCanvasOccludedRoute(pathname) {
  if (typeof pathname !== 'string' || !pathname) return false;
  return OCCLUDED_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export class AmbientMotionCanvas {
  constructor() {
    this.canvas = null;
    this.ctx = null;
    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.animId = null;
    this.lastTime = 0;
    this.lastDraw = -Infinity;
    this.frameIntervalMs = FRAME_INTERVAL_MS;
    this.currentTheme = 'higgsfield';
    this.isRunning = false;
    this.reducedMotion = false;
    this.routePaused = false;
    this.controller = null;
    this.destroyed = false;
    this._unsubscribeMotion = null;

    // Simulation states
    this.stars = [];
    this.shootingStars = [];
    this.shootingStarCooldown = 2.8;
    this.auroraPhase = 0;
    this.auroraGradients = [];
    this.fallbackCloudGradient = null;
    this.pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  }

  #canAnimate() {
    return (
      !this.destroyed &&
      !this.reducedMotion &&
      !this.routePaused &&
      !document.hidden &&
      Boolean(this.ctx)
    );
  }

  #bindMotionSubscription() {
    if (this._unsubscribeMotion) return;
    const motion = getMotionController();
    this._unsubscribeMotion = motion.subscribe((state) => {
      if (this.destroyed) return;
      this.setPaused(state.paused);
    });
  }

  setPaused(paused) {
    if (this.destroyed) return;
    this.reducedMotion = Boolean(paused);
    if (this.reducedMotion) {
      this.pause();
      if (!this.routePaused && !document.hidden) {
        this.renderStaticFrame();
      }
    } else {
      this.resume();
    }
  }

  setRoutePaused(paused) {
    if (this.destroyed) return;
    const next = Boolean(paused);
    if (this.routePaused === next) return;
    this.routePaused = next;
    if (this.routePaused) {
      this.pause();
    } else if (this.reducedMotion) {
      if (!document.hidden) {
        this.renderStaticFrame();
      }
    } else {
      this.resume();
    }
  }

  renderStaticFrame() {
    if (this.destroyed || !this.ctx || !this.canvas) return;
    if (!this.stars.length) this.#initParticles();
    this.shootingStars = [];
    this.#render(0, 0);
  }

  // Compatibility for callers that toggle or force-start ambient motion.
  toggleMotion() {
    const paused = getMotionController().toggle();
    return !paused;
  }

  forceStart() {
    if (this.destroyed) return;
    getMotionController().setPaused(false, { persist: true });
  }

  #initDom(signal) {
    let el = document.getElementById('ambient-canvas');
    if (!el) {
      el = document.createElement('canvas');
      el.id = 'ambient-canvas';
      el.className = 'ambient-motion-canvas';
      el.setAttribute('aria-hidden', 'true');
      el.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:0;display:block;';

      if (document.body) {
        document.body.prepend(el);
      } else {
        document.addEventListener('DOMContentLoaded', () => {
          if (this.destroyed) return;
          if (!document.getElementById('ambient-canvas')) {
            document.body.prepend(el);
          }
          this.#resize();
        }, signal ? { once: true, signal } : { once: true });
      }
    } else {
      el.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:0;display:block;';
    }

    this.canvas = el;
    this.ctx = el.getContext('2d', { alpha: true });
  }

  #getQualitySpec() {
    const tier = typeof document !== 'undefined' ? document.documentElement?.dataset?.renderQuality : '';
    return getRenderQualitySpec(tier || 'balanced');
  }

  #buildAuroraGradients() {
    if (!this.ctx) {
      this.auroraGradients = [];
      this.fallbackCloudGradient = null;
      return;
    }
    const ctx = this.ctx;
    const w = this.width || 1200;
    const h = this.height || 800;

    if (typeof ctx.createRadialGradient === 'function' && typeof ctx.translate === 'function') {
      const maxDim = Math.max(w, h);
      this.auroraGradients = CLOUD_SPECS.map((spec) => {
        const radius = maxDim * spec.radiusFactor;
        const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
        grad.addColorStop(0, spec.inner);
        grad.addColorStop(0.52, spec.mid);
        grad.addColorStop(1, 'transparent');
        return grad;
      });
      this.fallbackCloudGradient = null;
    } else {
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, 'rgba(116, 178, 232, 0.08)');
      grad.addColorStop(0.55, 'rgba(233, 200, 162, 0.06)');
      grad.addColorStop(1, 'transparent');
      this.auroraGradients = [];
      this.fallbackCloudGradient = grad;
    }
  }

  #resize() {
    if (!this.canvas) return;
    const spec = this.#getQualitySpec();
    this.width = Math.max(1, window.innerWidth || 1200);
    this.height = Math.max(1, window.innerHeight || 800);
    const compact = this.width < 769;
    const maxDpr = compact ? spec.maxDprCompact : spec.ambientMaxDpr;
    const pixelBudget = spec.pixelBudget || MAX_BACKING_PIXELS;
    this.frameIntervalMs = 1000 / (spec.targetFps || 30);
    this.dpr = Math.min(
      window.devicePixelRatio || 1,
      maxDpr,
      Math.sqrt(pixelBudget / (this.width * this.height))
    );

    this.canvas.width = Math.max(1, Math.floor(this.width * this.dpr));
    this.canvas.height = Math.max(1, Math.floor(this.height * this.dpr));

    if (this.ctx) {
      this.ctx.setTransform(
        this.canvas.width / this.width,
        0,
        0,
        this.canvas.height / this.height,
        0,
        0
      );
      this.#buildAuroraGradients();
    }
  }

  #initParticles() {
    const w = this.width || 1200;
    const h = this.height || 800;
    const spec = this.#getQualitySpec();

    this.stars = [];
    const starCount = Math.min(340, Math.max(64, Math.round(((w * h) / 11000) * spec.ambientStarFactor)));
    for (let i = 0; i < starCount; i++) {
      const depthRoll = Math.random();
      const depth = depthRoll < 0.55 ? 0.35 : depthRoll < 0.85 ? 0.72 : 1.15;
      this.stars.push({
        x: Math.random() * w,
        y: Math.random() * h,
        depth,
        vx: ((Math.random() - 0.5) * 0.22 + 0.14) * depth,
        vy: ((Math.random() - 0.5) * 0.18 - 0.1) * depth,
        size: (0.55 + Math.random() * 1.15) * (0.65 + depth * 0.45),
        baseAlpha: (0.24 + Math.random() * 0.48) * (0.65 + depth * 0.35),
        twinkleSpeed: 0.0012 + Math.random() * 0.0022,
        twinkleOffset: Math.random() * Math.PI * 2,
        colorType: Math.random()
      });
    }
    this.shootingStars = [];
    this.shootingStarCooldown = 2.4;
  }

  resume() {
    if (this.isRunning || !this.#canAnimate()) return;
    this.isRunning = true;
    this.lastTime = performance.now();
    this.lastDraw = -Infinity;
    const loop = (now) => {
      if (!this.isRunning) return;
      if (!this.#canAnimate()) {
        this.pause();
        return;
      }
      if (now - this.lastDraw >= this.frameIntervalMs) {
        const dt = Number.isFinite(this.lastDraw)
          ? Math.min(Math.max(0, (now - this.lastDraw) / 1000), 0.1)
          : Math.min(Math.max(0, (now - this.lastTime) / 1000), 0.1);
        this.lastTime = now;
        this.lastDraw = now;
        this.#render(now, dt);
      }
      if (this.isRunning) {
        this.animId = requestAnimationFrame(loop);
      }
    };
    this.animId = requestAnimationFrame(loop);
  }

  pause() {
    this.isRunning = false;
    if (this.animId) {
      cancelAnimationFrame(this.animId);
      this.animId = null;
    }
  }

  #render(now, dt) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;

    ctx.clearRect(0, 0, w, h);
    this.#renderHiggsfield(ctx, now, dt, w, h);
  }

  // --------------------------------------------------------------------------
  // 1. HIGGSFIELD (SPACE ATLAS): Volumetric Deep-Space Nebulae, 3-Depth Parallax Starfield & Meteors
  // --------------------------------------------------------------------------
  #renderHiggsfield(ctx, now, dt, w, h) {
    this.auroraPhase += 0.26 * dt;
    const damp = dt > 0 ? 1 - Math.exp(-dt * 4.5) : 1;
    this.pointer.x += (this.pointer.tx - this.pointer.x) * damp;
    this.pointer.y += (this.pointer.ty - this.pointer.y) * damp;
    const px = this.pointer.x;
    const py = this.pointer.y;

    // A. Volumetric Deep-Space Celestial Plumes (Warm Champagne Accretion + Ice Sapphire)
    if (typeof ctx.createRadialGradient === 'function' && typeof ctx.translate === 'function') {
      if (this.auroraGradients.length !== CLOUD_SPECS.length) {
        this.#buildAuroraGradients();
      }
      const maxDim = Math.max(w, h);
      const clouds = [
        {
          x: w * (0.78 + Math.sin(this.auroraPhase * 0.55) * 0.04) + px * 18,
          y: h * (0.22 + Math.cos(this.auroraPhase * 0.42) * 0.04) + py * 14,
          r: maxDim * CLOUD_SPECS[0].radiusFactor
        },
        {
          x: w * (0.2 + Math.cos(this.auroraPhase * 0.48) * 0.05) - px * 14,
          y: h * (0.74 + Math.sin(this.auroraPhase * 0.36) * 0.04) - py * 12,
          r: maxDim * CLOUD_SPECS[1].radiusFactor
        },
        {
          x: w * (0.5 + Math.sin(this.auroraPhase * 0.31) * 0.06) + px * 9,
          y: h * (0.48 + Math.cos(this.auroraPhase * 0.39) * 0.05) + py * 9,
          r: maxDim * CLOUD_SPECS[2].radiusFactor
        }
      ];

      for (let i = 0; i < clouds.length; i++) {
        const cloud = clouds[i];
        ctx.save();
        ctx.translate(cloud.x, cloud.y);
        ctx.fillStyle = this.auroraGradients[i];
        ctx.beginPath();
        ctx.arc(0, 0, cloud.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    } else {
      if (!this.fallbackCloudGradient) {
        this.#buildAuroraGradients();
      }
      ctx.fillStyle = this.fallbackCloudGradient;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(w, 0);
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();
    }

    // B. 3-Depth Parallax Starfield with Delicate Near-Layer Constellation Filaments
    const speedMultiplier = 60 * dt;
    const nearStars = [];

    for (const star of this.stars) {
      star.x += star.vx * speedMultiplier;
      star.y += star.vy * speedMultiplier;

      if (star.x < 0) star.x += w;
      if (star.x > w) star.x -= w;
      if (star.y < 0) star.y += h;
      if (star.y > h) star.y -= h;

      const drawX = (star.x + px * 26 * star.depth + w) % w;
      const drawY = (star.y + py * 20 * star.depth + h) % h;
      if (star.depth > 1.0) nearStars.push({ x: drawX, y: drawY });

      const twinkle = 0.62 + 0.38 * Math.sin(now * star.twinkleSpeed + star.twinkleOffset);
      const alpha = Math.min(1, star.baseAlpha * twinkle);

      if (star.colorType < 0.24) {
        ctx.fillStyle = STAR_COLOR_CHAMPAGNE; // Warm Champagne Star
      } else if (star.colorType < 0.54) {
        ctx.fillStyle = STAR_COLOR_ICE_BLUE; // Celestial Ice Blue
      } else {
        ctx.fillStyle = STAR_COLOR_IVORY; // Warm Ivory Starlight
      }

      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(drawX, drawY, star.size, 0, Math.PI * 2);
      ctx.fill();

      if (star.size > 1.55) {
        const warmHalo = star.colorType < 0.35;
        ctx.fillStyle = warmHalo ? STAR_COLOR_CHAMPAGNE : STAR_COLOR_ICE_BLUE;
        ctx.globalAlpha = alpha * (warmHalo ? 0.22 : 0.2);
        ctx.beginPath();
        ctx.arc(drawX, drawY, star.size * 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.lineWidth = 0.65;
    ctx.strokeStyle = STAR_COLOR_IVORY;
    for (let i = 0; i < nearStars.length; i++) {
      for (let j = i + 1; j < Math.min(i + 6, nearStars.length); j++) {
        const dx = nearStars[i].x - nearStars[j].x;
        const dy = nearStars[i].y - nearStars[j].y;
        const distSq = dx * dx + dy * dy;
        if (distSq < 9200) {
          ctx.globalAlpha = (1 - Math.sqrt(distSq) / 96) * 0.14;
          ctx.beginPath();
          ctx.moveTo(nearStars[i].x, nearStars[i].y);
          ctx.lineTo(nearStars[j].x, nearStars[j].y);
          ctx.stroke();
        }
      }
    }
    ctx.globalAlpha = 1;

    // C. Luminous Shooting Stars / Deep-Space Meteors
    if (dt > 0) {
      this.shootingStarCooldown -= dt;
      if (this.shootingStarCooldown <= 0) {
        this.shootingStarCooldown = Math.random() * 3.8 + 2.8;
        const startX = Math.random() * w * 0.85 + w * 0.08;
        const startY = Math.random() * h * 0.38;
        const angle = Math.PI * 0.22 + (Math.random() - 0.5) * 0.26;
        this.shootingStars.push({
          x: startX,
          y: startY,
          vx: Math.cos(angle) * (w * 0.42 + 280),
          vy: Math.sin(angle) * (w * 0.42 + 280),
          length: Math.random() * 110 + 90,
          life: 0,
          maxLife: Math.random() * 0.55 + 0.55
        });
      }
    }

    for (let i = this.shootingStars.length - 1; i >= 0; i--) {
      const s = this.shootingStars[i];
      s.life += dt;
      s.x += (s.vx / s.maxLife) * dt;
      s.y += (s.vy / s.maxLife) * dt;

      const progress = s.life / s.maxLife;
      if (progress >= 1) {
        this.shootingStars.splice(i, 1);
        continue;
      }

      const alpha = Math.sin(progress * Math.PI) * 0.88;
      const headX = s.x;
      const headY = s.y;
      const tailX = s.x - (s.vx / s.maxLife) * (s.length / Math.max(w * 0.5, 400));
      const tailY = s.y - (s.vy / s.maxLife) * (s.length / Math.max(w * 0.5, 400));

      const grad = ctx.createLinearGradient(headX, headY, tailX, tailY);
      grad.addColorStop(0, `rgba(255, 252, 244, ${alpha})`);
      grad.addColorStop(0.28, `rgba(233, 200, 162, ${alpha * 0.65})`);
      grad.addColorStop(0.65, `rgba(143, 196, 240, ${alpha * 0.25})`);
      grad.addColorStop(1, 'transparent');

      ctx.lineWidth = 1.8;
      ctx.strokeStyle = grad;
      ctx.beginPath();
      ctx.moveTo(tailX, tailY);
      ctx.lineTo(headX, headY);
      ctx.stroke();

      ctx.fillStyle = SHOOTING_STAR_HEAD_COLOR;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(headX, headY, 2.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
  mount(options = {}) {
    if (typeof window === 'undefined' || typeof document === 'undefined') return this;
    if (this.controller) {
      this.controller.abort();
      this.controller = null;
    }
    this.destroyed = false;
    this.routePaused = Boolean(options?.routePaused);

    this.controller = typeof AbortController === 'function' ? new AbortController() : null;
    const signal = this.controller?.signal;

    this.#initDom(signal);
    this.#resize();
    if (!this.stars.length) this.#initParticles();

    this._onResize = () => {
      if (this.destroyed) return;
      this.#resize();
      this.#initParticles();
      if (this.reducedMotion && !this.routePaused && !document.hidden) {
        this.renderStaticFrame();
      }
    };
    this._onPointerMove = (e) => {
      if (this.destroyed || e.pointerType !== 'mouse') return;
      const w = this.width || window.innerWidth || 1;
      const h = this.height || window.innerHeight || 1;
      this.pointer.tx = Math.max(-0.5, Math.min(0.5, e.clientX / w - 0.5));
      this.pointer.ty = Math.max(-0.5, Math.min(0.5, e.clientY / h - 0.5));
    };
    this._onPointerLeave = () => {
      if (this.destroyed) return;
      this.pointer.tx = 0;
      this.pointer.ty = 0;
    };
    this._onVisibilityChange = () => {
      if (this.destroyed) return;
      if (document.hidden) {
        this.pause();
      } else if (this.reducedMotion) {
        if (!this.routePaused) {
          this.renderStaticFrame();
        }
      } else {
        this.resume();
      }
    };

    this._onQualityChange = () => {
      if (this.destroyed) return;
      this.#resize();
      this.#initParticles();
      if (this.reducedMotion && !this.routePaused && !document.hidden) {
        this.renderStaticFrame();
      }
    };

    window.addEventListener('resize', this._onResize, signal ? { passive: true, signal } : { passive: true });
    window.addEventListener('cai:display-quality-change', this._onQualityChange, signal ? { signal } : undefined);
    window.addEventListener('pointermove', this._onPointerMove, signal ? { passive: true, signal } : { passive: true });
    document.addEventListener('pointerleave', this._onPointerLeave, signal ? { passive: true, signal } : { passive: true });
    document.addEventListener('visibilitychange', this._onVisibilityChange, signal ? { signal } : undefined);

    window.ambientCanvas = this;
    this.#bindMotionSubscription();
    const paused = getMotionController().syncFromEnvironment().paused;
    this.setPaused(paused);
    return this;
  }

  destroy() {
    this.destroyed = true;
    this.isRunning = false;
    if (this.controller) {
      this.controller.abort();
      this.controller = null;
    } else if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      if (this._onResize) window.removeEventListener('resize', this._onResize);
      if (this._onQualityChange) window.removeEventListener('cai:display-quality-change', this._onQualityChange);
      if (this._onPointerMove) window.removeEventListener('pointermove', this._onPointerMove);
      if (this._onPointerLeave) document.removeEventListener('pointerleave', this._onPointerLeave);
      if (this._onVisibilityChange) document.removeEventListener('visibilitychange', this._onVisibilityChange);
    }
    this._onResize = null;
    this._onQualityChange = null;
    this._onPointerMove = null;
    this._onPointerLeave = null;
    this._onVisibilityChange = null;
    if (this.animId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.animId);
      this.animId = null;
    }
    if (this._unsubscribeMotion) {
      this._unsubscribeMotion();
      this._unsubscribeMotion = null;
    }
    if (typeof window !== 'undefined' && window.ambientCanvas === this) {
      delete window.ambientCanvas;
    }
  }
}

export const ambientCanvas = new AmbientMotionCanvas();

export function mountAmbientCanvas(options = {}) {
  const instance = new AmbientMotionCanvas();
  instance.mount(options);
  return { instance, destroy: () => instance.destroy() };
}
