// ── How each business number's inbound calls are handled ─────────────────
// Stored per number on profiles.owned_numbers as two flags the call webhook
// already reads: aiOff (lib/call-routing.ts aiOffFor) and forwardEnabled
// (forwardingTarget). The four combinations are the four choices:
//
//   ai            AI receptionist answers; if it isn't taking calls right
//                 now (off, after-hours only, no funds) the browser rings
//   ai_then_cell  AI receptionist answers; otherwise your cell rings
//   cell          straight to your cell, no AI
//   browser       straight to your browser phone, no AI

export type NumberMode = "ai" | "ai_then_cell" | "cell" | "browser";
export const NUMBER_MODES: NumberMode[] = ["ai", "ai_then_cell", "cell", "browser"];

type Entry = { aiOff?: boolean | null; forwardEnabled?: boolean | null };

export function modeOf(entry: Entry): NumberMode {
  if (entry.aiOff) return entry.forwardEnabled ? "cell" : "browser";
  return entry.forwardEnabled ? "ai_then_cell" : "ai";
}

export function flagsFor(mode: NumberMode): { aiOff: boolean; forwardEnabled: boolean } {
  return { aiOff: mode === "cell" || mode === "browser", forwardEnabled: mode === "cell" || mode === "ai_then_cell" };
}

/** Whether a choice rings the forwarding cell. */
export const usesCell = (mode: NumberMode) => mode === "cell" || mode === "ai_then_cell";
