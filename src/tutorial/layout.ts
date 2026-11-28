// Shared geometry for the tutorial stage.
//
// Every demo lays its mini screen out with fixed numbers, so the arrows can
// point at exact spots without measuring anything at runtime. The stage is then
// scaled as one unit to fit the device — nothing inside it reflows.

export const STAGE_W = 360;
export const STAGE_H = 440;

export const FRAME_W = 220;
export const FRAME_H = 408;
export const FRAME_BORDER = 2;
export const FRAME_X = (STAGE_W - FRAME_W) / 2;
export const FRAME_Y = (STAGE_H - FRAME_H) / 2;

/** Drawable area inside the phone frame. Demos lay out against this. */
export const MINI_W = FRAME_W - FRAME_BORDER * 2;
export const MINI_H = FRAME_H - FRAME_BORDER * 2;

/** Height of the mini tab bar pinned to the bottom of most demos. */
export const MINI_TAB_BAR_H = 34;

export type Point = readonly [number, number];
