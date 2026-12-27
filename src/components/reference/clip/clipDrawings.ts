// Drawings (arrows, circles, zones) inside an Animatic. A drawing laid on an item shows and leaves
// with it; a free drawing stays on the board. Present, the video export, the thumbnails and the
// storyboard sheet all follow this one rule.

import type { BoardItem, DrawShape } from "../referenceShared";
import { isLink } from "../links/model";

/** Whether a drawing shows while `present` items do. An item that no longer exists holds nothing. */
export function drawingShown(shape: DrawShape, present: ReadonlySet<string>, exists: (id: string) => boolean): boolean {
  return [shape.own, shape.a1?.id, shape.a2?.id].every((id) => !id || !exists(id) || present.has(id));
}

/** The items with their draw layer cut down to what shows now. Links are a board tool: left out. */
export function withDrawings(items: BoardItem[], present: ReadonlySet<string>): BoardItem[] {
  const layer = items.find((it) => it.kind === "draw");
  if (!layer?.shapes?.length) return items;
  const ids = new Set(items.map((it) => it.id));
  const shapes = layer.shapes.filter((s) => !isLink(s) && drawingShown(s, present, (id) => ids.has(id)));
  return items.map((it) => (it === layer ? { ...layer, shapes } : it));
}

/** What an off-screen render of one moment paints: the present items and their drawings. */
export function sceneAt(items: BoardItem[], present: ReadonlySet<string>): BoardItem[] {
  return withDrawings(items, present).filter((it) => it.kind === "draw" || present.has(it.id));
}
