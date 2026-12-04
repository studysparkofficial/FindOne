import { useEffect, useRef } from 'react';

/**
 * Subtle ambient canvas representing two independent particles / stars
 * gradually discovering each other across midnight space.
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

    const ambientStars = Array.from({ length: 28 }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: Math.random() * 1.4 + 0.4,
      alpha: Math.random() * 0.35 + 0.1,
    }));

    let t = 0;

    const draw = () => {
      ctx.clearRect(0, 0, width, height);

      // Faint background stars
      for (const s of ambientStars) {
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(185, 164, 250, ${s.alpha})`;
        ctx.fill();
      }

      // Two independent particles orbiting slowly toward a shared center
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

      // Subtle connecting thread when close
      const dist = Math.hypot(p2x - p1x, p2y - p1y);
      const maxDist = spreadX * 2;
      const threadAlpha = Math.max(0.05, 0.32 * (1 - dist / maxDist));

      ctx.beginPath();
      ctx.moveTo(p1x, p1y);
      ctx.quadraticCurveTo(cx, cy - 22, p2x, p2y);
      ctx.strokeStyle = `rgba(185, 164, 250, ${threadAlpha})`;
      ctx.lineWidth = 1.25;
      ctx.stroke();

      // Particle 1 (Lavender)
      const g1 = ctx.createRadialGradient(p1x, p1y, 1, p1x, p1y, 34);
      g1.addColorStop(0, 'rgba(185, 164, 250, 0.85)');
      g1.addColorStop(1, 'rgba(185, 164, 250, 0)');
      ctx.fillStyle = g1;
      ctx.beginPath();
      ctx.arc(p1x, p1y, 34, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.arc(p1x, p1y, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = '#F4EFFF';
      ctx.fill();

      // Particle 2 (Soft White)
      const g2 = ctx.createRadialGradient(p2x, p2y, 1, p2x, p2y, 34);
      g2.addColorStop(0, 'rgba(244, 239, 255, 0.75)');
      g2.addColorStop(1, 'rgba(244, 239, 255, 0)');
      ctx.fillStyle = g2;
      ctx.beginPath();
      ctx.arc(p2x, p2y, 34, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.arc(p2x, p2y, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = '#B9A4FA';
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
      className="pointer-events-none fixed inset-0 z-0 opacity-70 dark:opacity-100"
    />
  );
}
