/**
 * Shared responsive layout primitives for ChannelRack and ChannelRow.
 *
 * Below `md` (< 768px), multi-column rack rows stack into vertical bands
 * matching DOM reading order so controls never overflow 320 CSS px.
 * At `md:` and wider, rows align into the desktop three-column rack grid
 * using rem-based track widths that scale proportionally with text zoom.
 */

export const RACK_THREE_COL_ROW =
  "flex flex-col gap-1.5 lg:flex-row lg:items-center";

export const RACK_LEFT_COL =
  "flex w-full min-w-0 items-center gap-1.5 lg:w-[21rem] xl:w-[23rem] lg:shrink-0";

export const RACK_CENTER_COL = "w-full min-w-0 lg:flex-1";

export const RACK_RIGHT_COL =
  "flex w-full min-w-0 flex-wrap items-center justify-between gap-1.5 lg:w-[18.125rem] lg:shrink-0 lg:flex-nowrap lg:justify-end";

export const RACK_CHORD_ROW =
  "flex flex-col items-stretch gap-1 md:flex-row";

export const RACK_CHORD_LABEL =
  "flex w-full min-w-0 items-center justify-between gap-1 md:w-[9.375rem] md:shrink-0";
