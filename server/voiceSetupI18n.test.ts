import { describe, expect, it } from "vitest";
import { voiceSetup, type VoiceSetupFacts } from "../shared/voiceSetup";
import es from "../shared/i18n/locales/es/voiceSetup";
import de from "../shared/i18n/locales/de/voiceSetup";

const base: VoiceSetupFacts = {
  available: true, key: { saved: false, check: "unknown", checkMessage: null } as any, assistant: { id: null, name: null }, phoneNumber: { id: null, number: null },
  secretUsable: false, secretTooShort: false, connectedAt: null, lastEventAt: null, lastCall: null,
};
const T = "2026-12-20T10:00:00.000Z";
const scenarios: VoiceSetupFacts[] = [
  { ...base, available: false },
  base,
  { ...base, key: { saved: true, check: "rejected" } as any },
  { ...base, key: { saved: true, check: "unreachable", checkMessage: "x" } as any },
  { ...base, key: { saved: true, check: "connected" } as any },
  { ...base, key: { saved: true, check: "connected" } as any, assistant: { id: "a", name: "Rec" }, secretTooShort: true },
  { ...base, key: { saved: true, check: "connected" } as any, assistant: { id: "a", name: "Rec" }, secretUsable: true },
  { ...base, key: { saved: true, check: "connected" } as any, assistant: { id: "a", name: "Rec" }, secretUsable: true, connectedAt: T, lastEventAt: T },
  { ...base, key: { saved: true, check: "connected" } as any, assistant: { id: "a", name: "Rec" }, secretUsable: true, connectedAt: T, lastCall: { at: T, durationSeconds: 5, status: "ended" }, phoneNumber: { id: "p", number: "+3490000" } },
  { ...base, key: { saved: true, check: "connected" } as any, assistant: { id: "a", name: "Rec" }, phoneNumber: { id: "p", number: "sip:x" } },
];

describe("Puesta en marcha de Voice IA: textos traducibles", () => {
  it("cada paso, detalle y carencia tiene su texto en español y en alemán, distinto entre sí", () => {
    for (const f of scenarios) {
      const r = voiceSetup(f);
      for (const s of r.steps) {
        const k = (es.stepText as any)[s.id], kd = (de.stepText as any)[s.id];
        expect(k?.title && kd?.title && k.title !== kd.title, `título ${s.id}`).toBeTruthy();
        expect(s.detailKey, `detailKey de ${s.id}`).toBeTruthy();
        const ed = (es.stepDetail as any)[s.detailKey!], dd = (de.stepDetail as any)[s.detailKey!];
        expect(ed && dd && ed !== dd, `detalle ${s.detailKey}`).toBeTruthy();
        // los marcadores del texto coinciden en ambos idiomas
        expect((ed.match(/\{\w+\}/g) ?? []).sort()).toEqual((dd.match(/\{\w+\}/g) ?? []).sort());
      }
      expect(r.missingIds).toHaveLength(r.missing.length);
      for (const id of r.missingIds) expect((es.missingStep as any)[id] && (de.missingStep as any)[id]).toBeTruthy();
    }
  });
});
