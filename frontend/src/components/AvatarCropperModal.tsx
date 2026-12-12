import { useEffect, useRef, useState } from 'react';
import { X, ZoomIn, ZoomOut } from 'lucide-react';
import { compressImageBlob } from '../utils/imageCompression';

interface AvatarCropperModalProps {
  file: File;
  onCancel: () => void;
  onConfirm: (result: { blob: Blob; dataUrl: string }) => void;
}

export function AvatarCropperModal({ file, onCancel, onConfirm }: AvatarCropperModalProps) {
  const [imgEl, setImgEl] = useState<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [saving, setSaving] = useState(false);
  const dragStart = useRef({ x: 0, y: 0 });
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => setImgEl(img);
    img.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !imgEl) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 256;
    canvas.width = size;
    canvas.height = size;
    ctx.clearRect(0, 0, size, size);

    const minDim = Math.min(imgEl.naturalWidth, imgEl.naturalHeight);
    const baseScale = size / minDim;
    const scale = baseScale * zoom;

    const drawW = imgEl.naturalWidth * scale;
    const drawH = imgEl.naturalHeight * scale;
    const dx = (size - drawW) / 2 + offset.x;
    const dy = (size - drawH) / 2 + offset.y;

    ctx.drawImage(imgEl, dx, dy, drawW, drawH);
  }, [imgEl, zoom, offset]);

  const handleSave = async () => {
    if (!imgEl) return;
    setSaving(true);
    try {
      const size = 256;
      const minDim = Math.min(imgEl.naturalWidth, imgEl.naturalHeight);
      const baseScale = size / minDim;
      const scale = baseScale * zoom;
      const drawW = imgEl.naturalWidth * scale;
      const drawH = imgEl.naturalHeight * scale;
      const dx = (size - drawW) / 2 + offset.x;
      const dy = (size - drawH) / 2 + offset.y;

      const sx = Math.max(0, -dx / scale);
      const sy = Math.max(0, -dy / scale);
      const sw = Math.min(imgEl.naturalWidth - sx, size / scale);
      const sh = Math.min(imgEl.naturalHeight - sy, size / scale);

      const compressed = await compressImageBlob(imgEl, {
        maxDimension: 512,
        quality: 0.85,
        cropRect: { sx, sy, sw, sh },
      });
      onConfirm(compressed);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Crop profile picture"
    >
      <div className="glass-panel w-full max-w-sm rounded-3xl border border-[#924329]/20 p-6 shadow-2xl dark:border-[#DED2C7]/18">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold text-[#202527] dark:text-[#FFF7EA]">
            Adjust your photo
          </h3>
          <button
            type="button"
            onClick={onCancel}
            className="flex h-9 w-9 items-center justify-center rounded-full text-[#595551] hover:bg-[#924329]/10 dark:text-[#C2C9D0] dark:hover:bg-white/10"
            aria-label="Close cropper"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="relative mx-auto mb-5 h-64 w-64 overflow-hidden rounded-full border-2 border-[#FF997C]/50 bg-[#151D29]/60">
          <canvas
            ref={canvasRef}
            className="h-full w-full cursor-grab touch-none active:cursor-grabbing"
            onPointerDown={(e) => {
              setDragging(true);
              dragStart.current = { x: e.clientX - offset.x, y: e.clientY - offset.y };
            }}
            onPointerMove={(e) => {
              if (!dragging) return;
              setOffset({
                x: Math.max(-120, Math.min(120, e.clientX - dragStart.current.x)),
                y: Math.max(-120, Math.min(120, e.clientY - dragStart.current.y)),
              });
            }}
            onPointerUp={() => setDragging(false)}
            onPointerLeave={() => setDragging(false)}
          />
        </div>

        <div className="mb-6 flex items-center gap-3">
          <ZoomOut className="h-4 w-4 text-[#595551] dark:text-[#C2C9D0]" />
          <input
            type="range"
            min="1"
            max="2.5"
            step="0.05"
            value={zoom}
            onChange={(e) => setZoom(parseFloat(e.target.value))}
            aria-label="Zoom"
            className="h-1.5 flex-1 cursor-pointer accent-[#FF997C]"
          />
          <ZoomIn className="h-4 w-4 text-[#595551] dark:text-[#C2C9D0]" />
        </div>

        <div className="flex gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[44px] flex-1 rounded-full border border-[#924329]/15 px-4 text-sm font-medium text-[#595551] hover:text-[#202527] dark:border-[#DED2C7]/18 dark:text-[#C2C9D0] dark:hover:text-[#FFF7EA]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="min-h-[44px] flex-1 rounded-full bg-[#D74729] px-4 text-sm font-semibold text-white transition hover:bg-[#BD3920] disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Use Photo'}
          </button>
        </div>
      </div>
    </div>
  );
}
