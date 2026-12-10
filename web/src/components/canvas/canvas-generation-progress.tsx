import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useGenerationProgress } from "@/stores/canvas/use-generation-progress";

export function CanvasGenerationProgress({ nodeId, fallback = false }: { nodeId: string; fallback?: boolean }) {
    const { t } = useTranslation();
    const progress = useGenerationProgress((state) => state.byId[nodeId]);
    const [now, setNow] = useState(Date.now);
    const started = progress?.started;
    useEffect(() => {
        if (!started) return;
        setNow(Date.now());
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [started]);
    if (!progress && !fallback) return null;
    const elapsed = started ? Math.max(0, Math.floor((now - started) / 1000)) : null;
    const percent = progress?.total ? Math.floor(((progress.completed ?? 0) / progress.total) * 100) : undefined;
    const label = t(`canvas.progress.${progress?.stage ?? "wait"}`);
    return (
        <div className="flex min-w-0 flex-col gap-1.5 text-[11px]" title={label}>
            <div className="flex flex-wrap items-center justify-between gap-x-2">
                <span>{label}</span>
                <span className="tabular-nums">{percent != null ? `${percent}%` : elapsed != null ? t("canvas.progress.elapsed", { time: `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}` }) : null}</span>
            </div>
            <progress aria-label={label} className="h-1.5 w-full max-w-full overflow-hidden rounded-full accent-current" max={100} value={percent} />
            {progress?.total ? <span>{t("canvas.progress.processed", { count: progress.completed ?? 0, total: progress.total })}</span> : null}
        </div>
    );
}
