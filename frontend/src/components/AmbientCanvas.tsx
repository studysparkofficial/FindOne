import { useEffect, useRef } from 'react';

/**
 * Subtle ambient winter canvas combining serene snowfall and two independent
 * stars/particles gradually converging across a crisp winter night sky.
 * Respects prefers-reduced-motion.
 */
export function AmbientCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId = 0;
    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    const handleResize = () => {
      if (!canvas) return;
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
    };
    window.addEventListener('resize', handleResize);

    const snowflakes = Array.from({ length: 92 }, (_, idx) => {
      const layer = idx % 3; // 0 = far, 1 = mid, 2 = foreground frost
      return {
        x: Math.random() * width,
        y: Math.random() * height,
        r: layer === 2 ? Math.random() * 2.1 + 1.8 : layer === 1 ? Math.random() * 1.4 + 1.1 : Math.random() * 0.9 + 0.65,
        speedY: layer === 2 ? Math.random() * 0.65 + 0.55 : layer === 1 ? Math.random() * 0.45 + 0.32 : Math.random() * 0.28 + 0.16,
        swayAmp: layer === 2 ? Math.random() * 0.6 + 0.28 : Math.random() * 0.36 + 0.14,
        swayFreq: 0.011 + layer * 0.004,
        swayOffset: Math.random() * Math.PI * 2,
        alpha: layer === 2 ? Math.random() * 0.35 + 0.45 : layer === 1 ? Math.random() * 0.28 + 0.28 : Math.random() * 0.22 + 0.14,
        crystal: idx % 7 === 0,
        warmGold: idx % 13 === 0,
      };
    });

    let t = 0;

    const draw = () => {
      const isDark = document.documentElement.classList.contains('dark');
      ctx.clearRect(0, 0, width, height);

      // Multi-depth snowfall drifting across the whole screen
      for (const flake of snowflakes) {
        if (!reducedMotion) {
          flake.y += flake.speedY;
          flake.x += Math.sin(t * flake.swayFreq + flake.swayOffset) * flake.swayAmp + 0.08;
          if (flake.y > height + 10) {
            flake.y = -10;
            flake.x = Math.random() * width;
          }
          if (flake.x > width + 10) flake.x = -10;
          if (flake.x < -10) flake.x = width + 10;
        }

        if (flake.crystal && flake.r >= 2) {
          ctx.save();
          ctx.translate(flake.x, flake.y);
          ctx.strokeStyle = isDark
            ? `rgba(224, 242, 254, ${Math.min(0.85, flake.alpha + 0.1)})`
            : `rgba(56, 134, 184, ${Math.min(0.75, flake.alpha * 0.9)})`;
          ctx.lineWidth = 0.9;
          const arm = flake.r * 1.45;
          for (let a = 0; a < 3; a++) {
            ctx.rotate(Math.PI / 3);
            ctx.beginPath();
            ctx.moveTo(-arm, 0);
            ctx.lineTo(arm, 0);
            ctx.stroke();
          }
          ctx.restore();
          continue;
        }

        ctx.beginPath();
        ctx.arc(flake.x, flake.y, flake.r, 0, Math.PI * 2);
        if (isDark) {
          ctx.fillStyle = flake.warmGold
            ? `rgba(232, 197, 123, ${flake.alpha * 0.85})`
            : `rgba(224, 242, 254, ${flake.alpha})`;
        } else {
          ctx.fillStyle = flake.warmGold
            ? `rgba(184, 137, 51, ${flake.alpha * 0.72})`
            : `rgba(82, 150, 202, ${flake.alpha * 0.82})`;
        }
        ctx.fill();
      }

      // Two independent winter stars orbiting slowly toward a shared center
      const cx = width * 0.5;
      const cy = height * 0.46;
      const spreadX = Math.min(width * 0.24, 240);
      const spreadY = Math.min(height * 0.14, 110);

      const phase = reducedMotion ? 0.5 : t * 0.008;
      const convergence = 0.5 + 0.35 * Math.sin(phase * 0.7);

      const p1x = cx - spreadX * (1 - convergence) + Math.cos(phase) * 28;
      const p1y = cy - spreadY * (1 - convergence) + Math.sin(phase * 1.2) * 24;

      const p2x = cx + spreadX * (1 - convergence) - Math.cos(phase) * 28;
      const p2y = cy + spreadY * (1 - convergence) - Math.sin(phase * 1.2) * 24;

      const dist = Math.hypot(p2x - p1x, p2y - p1y);
      const maxDist = spreadX * 2;
      const threadAlpha = Math.max(0.08, 0.32 * (1 - dist / maxDist));

      ctx.beginPath();
      ctx.moveTo(p1x, p1y);
      ctx.quadraticCurveTo(cx, cy - 22, p2x, p2y);
      ctx.strokeStyle = isDark
        ? `rgba(232, 197, 123, ${threadAlpha})`
        : `rgba(29, 77, 62, ${threadAlpha * 0.7})`;
      ctx.lineWidth = 1.25;
      ctx.stroke();

      // Particle 1 (Winter Glacier Ice / Evergreen Frost)
      const g1 = ctx.createRadialGradient(p1x, p1y, 1, p1x, p1y, 34);
      g1.addColorStop(0, isDark ? 'rgba(125, 211, 252, 0.82)' : 'rgba(29, 77, 62, 0.52)');
      g1.addColorStop(1, isDark ? 'rgba(125, 211, 252, 0)' : 'rgba(29, 77, 62, 0)');
      ctx.fillStyle = g1;
      ctx.beginPath();
      ctx.arc(p1x, p1y, 34, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.arc(p1x, p1y, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = isDark ? '#F6EADF' : '#924329';
      ctx.fill();

      // Particle 2 (Candlelit Champagne Gold)
      const g2 = ctx.createRadialGradient(p2x, p2y, 1, p2x, p2y, 34);
      g2.addColorStop(0, isDark ? 'rgba(232, 197, 123, 0.85)' : 'rgba(184, 137, 51, 0.58)');
      g2.addColorStop(1, 'rgba(232, 197, 123, 0)');
      ctx.fillStyle = g2;
      ctx.beginPath();
      ctx.arc(p2x, p2y, 34, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.arc(p2x, p2y, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = isDark ? '#FFD0BC' : '#A13B22';
      ctx.fill();

      if (!reducedMotion) {
        t += 1;
        animId = requestAnimationFrame(draw);
      }
    };

    draw();

    return () => {
      window.removeEventListener('resize', handleResize);
      if (animId) cancelAnimationFrame(animId);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 opacity-75 dark:opacity-100"
    />
  );
}
