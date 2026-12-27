// Directions of an Animatic: drawings that follow their item, and the shot notes on screen.

import { describe, expect, it } from "vitest";
import { drawingShown, sceneAt, withDrawings } from "@/components/reference/clip/clipDrawings";
import { makeClip, normalizeClip, type ClipData } from "@/components/reference/clip/clipModel";
import { noteAt, noteTitle } from "@/components/reference/clip/noteBand";
import { wrapLines } from "@/components/reference/clip/wrapText";
import { attachShape, indexItems, resolveShape } from "@/components/reference/drawAnchor";
import { isLink } from "@/components/reference/links/model";
import { resolveLinkGeos } from "@/components/reference/links/resolve";
import type { BoardItem, DrawShape } from "@/components/reference/referenceShared";

const F = { x: 0, y: 0, w: 1600, h: 900 };
const item = (id: string) => ({ id, kind: "image", ref: "", src: "", x: 0, y: 0, w: 10, h: 10, rotation: 0, z: 1 }) as BoardItem;
const shape = (id: string, extra: Partial<DrawShape> = {}): DrawShape => ({ id, t: "arrow", c: "#fff", w: 2, p: [0, 0, 5, 5], ...extra });
const board = (shapes: DrawShape[]): BoardItem[] => [item("a"), item("b"), { ...item("draw"), kind: "draw", shapes }];
const ids = (items: BoardItem[]) => items.find((i) => i.kind === "draw")?.shapes?.map((s) => s.id);

describe("drawings in an Animatic", () => {
  const free = shape("free");
  const onA = shape("onA", { own: "a", ownPts: [0, 0, 1, 1] });
  const inB = shape("inB", { a1: { id: "b", fx: 0, fy: 0 }, a2: { id: "b", fx: 1, fy: 1 } });
  const link = shape("link", { a1: { id: "a", fx: 0, fy: 0 }, a2: { id: "b", fx: 1, fy: 1 } });

  it("shows a drawing only with the item it is laid on, and never a link", () => {
    const items = board([free, onA, inB, link]);
    expect(ids(withDrawings(items, new Set()))).toEqual(["free"]);
    expect(ids(withDrawings(items, new Set(["a"])))).toEqual(["free", "onA"]);
    expect(ids(withDrawings(items, new Set(["a", "b"])))).toEqual(["free", "onA", "inB"]);
  });

  it("keeps an arrow drawn within one image as it was drawn", () => {
    const img = { ...item("a"), w: 1600, h: 900 };
    const arrow = attachShape({ ...shape("s"), p: [300, 700, 900, 200] }, [img]);
    expect(isLink(arrow)).toBe(false);
    expect(resolveShape(arrow, indexItems([img])).p).toEqual([300, 700, 900, 200]);
    // It follows its image.
    expect(resolveShape(arrow, indexItems([{ ...img, x: 100 }])).p).toEqual([400, 700, 1000, 200]);
    expect(resolveLinkGeos([arrow], indexItems([img]), 1).byId.size).toBe(0);
  });

  it("keeps a drawing whose item was deleted, and leaves the board untouched", () => {
    expect(drawingShown(shape("x", { own: "gone", ownPts: [0, 0, 1, 1] }), new Set(), () => false)).toBe(true);
    const items = board([onA]);
    withDrawings(items, new Set());
    expect(ids(items)).toEqual(["onA"]);
  });

  it("renders the present items and their drawings", () => {
    expect(sceneAt(board([onA]), new Set(["b"])).map((i) => i.id)).toEqual(["b", "draw"]);
  });
});

describe("shot notes on screen", () => {
  const base = makeClip(F, []);
  const clip: ClipData = {
    ...base,
    length: 10,
    showNotes: true,
    shots: [{ ...base.shots[0], label: "Intro", note: "Slow push" }, { ...base.shots[0], id: "two", start: 5 }],
  };

  it("shows the note of the current shot, only when asked to", () => {
    const n = noteAt(clip, 2);
    expect(n?.note).toBe("Slow push");
    expect(n && noteTitle(n)).toBe("1 · Intro");
    expect(noteAt(clip, 6)).toBeNull();
    expect(noteAt({ ...clip, showNotes: undefined }, 2)).toBeNull();
  });

  it("is kept when the clip is read back", () => {
    expect(normalizeClip(JSON.parse(JSON.stringify(clip)))?.showNotes).toBe(true);
    expect(normalizeClip({ ...clip, showNotes: undefined })).not.toHaveProperty("showNotes");
  });

  it("keeps the line breaks of a note, and ends a long one with an ellipsis", () => {
    const measure = (s: string) => s.length;
    expect(wrapLines("Camera: push\nCut: on the beat", 40, measure, 4)).toEqual(["Camera: push", "Cut: on the beat"]);
    const cut = wrapLines("one\ntwo\nthree four five", 8, measure, 3);
    expect(cut.slice(0, 2)).toEqual(["one", "two"]);
    expect(cut[2].endsWith("…")).toBe(true);
    expect(cut).toHaveLength(3);
  });
});
