import { useEffect, useRef, useState } from "react";
import { Eraser, ImageUp } from "lucide-react";

const W = 600;
const H = 200;

/** Draw a signature with a finger, pen or mouse, or upload a picture of one. Gives a PNG data URL ('' when empty). */
export function SignaturePad({ onChange, disabled }: { onChange: (png: string) => void; disabled?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [empty, setEmpty] = useState(true);

  useEffect(() => {
    const ctx = canvas.current!.getContext("2d")!;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = "#0b1b3a";
  }, []);

  const point = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const done = () => {
    if (!drawing.current) return;
    drawing.current = false;
    last.current = null;
    setEmpty(false);
    onChange(canvas.current!.toDataURL("image/png"));
  };
  const clear = () => {
    canvas.current!.getContext("2d")!.clearRect(0, 0, W, H);
    setEmpty(true);
    onChange("");
  };
  const upload = (f: File) => {
    const img = new Image();
    img.onload = () => {
      const ctx = canvas.current!.getContext("2d")!;
      ctx.clearRect(0, 0, W, H);
      const s = Math.min(W / img.width, H / img.height);
      const w = img.width * s, h = img.height * s;
      ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
      URL.revokeObjectURL(img.src);
      setEmpty(false);
      onChange(canvas.current!.toDataURL("image/png"));
    };
    img.src = URL.createObjectURL(f);
  };

  return (
    <div>
      <div className="relative overflow-hidden rounded-lg bg-[#fff] ring-1 ring-slate-300">
        <canvas
          ref={canvas} width={W} height={H} aria-label="Signature pad: draw your signature here"
          className="block aspect-[3/1] w-full touch-none cursor-crosshair"
          onPointerDown={(e) => {
            if (disabled) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            drawing.current = true;
            last.current = point(e);
            const ctx = canvas.current!.getContext("2d")!;
            ctx.beginPath(); ctx.arc(last.current.x, last.current.y, 1.2, 0, Math.PI * 2); ctx.fillStyle = "#0b1b3a"; ctx.fill();
          }}
          onPointerMove={(e) => {
            if (!drawing.current || !last.current) return;
            const p = point(e);
            const ctx = canvas.current!.getContext("2d")!;
            ctx.beginPath(); ctx.moveTo(last.current.x, last.current.y); ctx.lineTo(p.x, p.y); ctx.stroke();
            last.current = p;
          }}
          onPointerUp={done} onPointerCancel={done} onPointerLeave={done}
        />
        {empty && <p className="pointer-events-none absolute inset-x-0 bottom-3 text-center text-xs text-slate-400">Sign here</p>}
        <div className="pointer-events-none absolute inset-x-6 bottom-8 border-b border-dashed border-slate-300" />
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" disabled={disabled || empty} onClick={clear} className="flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-600 ring-1 ring-slate-300 hover:bg-slate-50 disabled:opacity-50">
          <Eraser className="size-3.5" /> Clear
        </button>
        <button type="button" disabled={disabled} onClick={() => file.current?.click()} className="flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-600 ring-1 ring-slate-300 hover:bg-slate-50 disabled:opacity-50">
          <ImageUp className="size-3.5" /> Upload a picture of my signature
        </button>
        <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ""; }} />
      </div>
    </div>
  );
}
