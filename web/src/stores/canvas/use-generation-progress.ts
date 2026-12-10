import { create } from "zustand";

export type GenerationProgress = { stage: "queued" | "submit" | "wait" | "save"; started: number; completed?: number; total?: number };

export const useGenerationProgress = create<{ byId: Record<string, GenerationProgress> }>(() => ({ byId: {} }));

export function setGenerationProgress(id: string, progress?: GenerationProgress) {
    useGenerationProgress.setState(({ byId }) => {
        if (!progress && !byId[id]) return { byId };
        const next = { ...byId };
        if (progress) next[id] = progress;
        else delete next[id];
        return { byId: next };
    });
}
