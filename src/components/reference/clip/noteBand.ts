// The note of a shot at the bottom of the frame, in Present and in the exported video. Sizes are
// fractions of the frame height, shared by the DOM overlay and the canvas painter.

import { shotIndexAt, type ClipData } from "./clipModel";
import { wrapLines } from "./wrapText";

export const NOTE_BAND = {
  title: 0.032,
  text: 0.038,
  line: 1.35,
  pad: 0.03,
  maxLines: 4,
  bg: "rgba(0,0,0,0.72)",
  titleColor: "#c4b5fd",
  textColor: "#ffffff",
  font: "Inter, system-ui, sans-serif",
};

export interface ShownNote { index: number; label?: string; note: string }

/** The note on screen at t, or null: notes off, or nothing written for this shot. */
export function noteAt(clip: ClipData, t: number): ShownNote | null {
  if (!clip.showNotes) return null;
  const index = shotIndexAt(clip, t);
  const s = clip.shots[index];
  return s?.note ? { index, label: s.label, note: s.note } : null;
}

export const noteTitle = (n: ShownNote) => (n.label ? `${n.index + 1} · ${n.label}` : String(n.index + 1));

export function paintNote(ctx: CanvasRenderingContext2D, clip: ClipData, t: number, W: number, H: number): void {
  const n = noteAt(clip, t);
  if (!n) return;
  const b = NOTE_BAND;
  const pad = b.pad * H, title = b.title * H, text = b.text * H;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.textBaseline = "middle";
  ctx.font = `400 ${text}px ${b.font}`;
  const lines = wrapLines(n.note, W - 2 * pad, (s) => ctx.measureText(s).width, b.maxLines);
  const h = pad + (title + lines.length * text) * b.line;
  ctx.fillStyle = b.bg;
  ctx.fillRect(0, H - h, W, h);
  let y = H - h + pad / 2 + (title * b.line) / 2;
  ctx.font = `600 ${title}px ${b.font}`;
  ctx.fillStyle = b.titleColor;
  ctx.fillText(noteTitle(n), pad, y, W - 2 * pad);
  y += ((title + text) * b.line) / 2;
  ctx.font = `400 ${text}px ${b.font}`;
  ctx.fillStyle = b.textColor;
  for (const line of lines) {
    ctx.fillText(line, pad, y);
    y += text * b.line;
  }
  ctx.restore();
}
