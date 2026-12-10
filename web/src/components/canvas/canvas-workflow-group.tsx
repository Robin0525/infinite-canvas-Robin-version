import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Copy, Lock, Unlock, Ungroup } from "lucide-react";
import { canvasThemes } from "@/lib/canvas-theme";
import { WORKFLOW_COLORS } from "@/lib/canvas/canvas-workflow-groups";
import { useThemeStore } from "@/stores/use-theme-store";
import type { CanvasWorkflowGroup as WorkflowGroup, ViewportTransform } from "@/types/canvas";

type Props = {
    group: WorkflowGroup;
    selected: boolean;
    scale: number;
    onUpdate: (patch: Partial<WorkflowGroup>) => void;
    onResize: (resizing: boolean) => void;
};

export function CanvasWorkflowGroup({ group, selected, scale, onUpdate, onResize }: Props) {
    const { t } = useTranslation();
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const drag = useRef<{ startX: number; startY: number; original: WorkflowGroup } | null>(null);
    const edges = [
        { side: "left", style: "inset-y-2 left-0 w-2 cursor-ew-resize" },
        { side: "right", style: "inset-y-2 right-0 w-2 cursor-ew-resize" },
        { side: "top", style: "inset-x-2 top-0 h-2 cursor-ns-resize" },
        { side: "bottom", style: "inset-x-2 bottom-0 h-2 cursor-ns-resize" },
        { side: "corner", style: "bottom-0 right-0 size-4 cursor-nwse-resize rounded-br-xl" },
    ];
    return (
        <div data-workflow-group-id={group.id} className="absolute select-none rounded-2xl border-2"
            style={{ left: group.x, top: group.y, width: group.width, height: group.height, background: `${group.color}24`, borderColor: selected ? group.color : `${group.color}75`, color: theme.node.text }}>
            <input key={group.title} defaultValue={group.title} aria-label={t("canvas.workflow.name")} data-canvas-no-zoom
                className="absolute left-3 top-2 h-7 w-[calc(100%-24px)] rounded bg-transparent px-1 text-sm font-semibold outline-none focus:ring-1"
                onBlur={(event) => {
                    const title = event.currentTarget.value.trim() || group.title;
                    event.currentTarget.value = title;
                    if (title !== group.title) onUpdate({ title });
                }}
                onKeyDown={(event) => {
                    if (event.key === "Escape") event.currentTarget.value = group.title;
                    if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur();
                }} />
            {selected && edges.map(({ side, style }) => (
                <div key={side} data-canvas-no-zoom className={`absolute touch-none ${style}`}
                    onPointerDown={(event) => {
                        if (event.button !== 0) return;
                        event.preventDefault();
                        event.stopPropagation();
                        event.currentTarget.setPointerCapture(event.pointerId);
                        drag.current = { startX: event.clientX, startY: event.clientY, original: group };
                        onResize(true);
                    }}
                    onPointerMove={(event) => {
                        if (!drag.current) return;
                        const { startX, startY, original } = drag.current;
                        const dx = (event.clientX - startX) / scale;
                        const dy = (event.clientY - startY) / scale;
                        if (side === "left") onUpdate({ x: original.x + dx, width: original.width - dx });
                        if (side === "top") onUpdate({ y: original.y + dy, height: original.height - dy });
                        if (side === "right" || side === "corner") onUpdate({ width: original.width + dx, ...(side === "corner" ? { height: original.height + dy } : {}) });
                        if (side === "bottom") onUpdate({ height: original.height + dy });
                    }}
                    onLostPointerCapture={() => { drag.current = null; onResize(false); }} />
            ))}
        </div>
    );
}

export function CanvasWorkflowGroupToolbar({ group, viewport, onUpdate, onCopy, onUngroup }: Omit<Props, "selected" | "scale" | "onResize"> & { viewport: ViewportTransform; onCopy: () => void; onUngroup: () => void }) {
    const { t } = useTranslation();
    const mode = t(group.locked ? "canvas.workflow.locked" : "canvas.workflow.free");
    const ungroup = t("canvas.workflow.ungroup");
    return (
        <div data-canvas-no-zoom className="absolute z-[72] flex -translate-x-1/2 -translate-y-full items-center gap-1.5 rounded-2xl border border-black/10 bg-white px-2 py-1.5 text-sm text-[#242529] shadow-lg"
            style={{ left: viewport.x + (group.x + group.width / 2) * viewport.k, top: viewport.y + group.y * viewport.k - 10 }}>
            <button type="button" className="flex items-center gap-1 rounded-lg px-2 py-1.5 hover:bg-black/5" aria-pressed={group.locked} onClick={() => onUpdate({ locked: !group.locked })} title={t("canvas.workflow.toggleMode")}>
                {group.locked ? <Lock className="size-4" /> : <Unlock className="size-4" />}{mode}
            </button>
            <div className="flex gap-1" role="group" aria-label={t("canvas.workflow.color")}>
                {WORKFLOW_COLORS.map((color) => <button key={color} type="button" aria-label={`${t("canvas.workflow.color")} ${color}`} aria-pressed={group.color === color}
                    className="size-4 rounded-full border border-black/10 aria-pressed:outline aria-pressed:outline-offset-1" style={{ background: color }} onClick={() => onUpdate({ color })} />)}
            </div>
            <button type="button" className="flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1.5 hover:bg-black/5" onClick={onCopy}><Copy className="size-4" />{t("canvas.workflow.copy")}</button>
            <button type="button" className="flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1.5 hover:bg-black/5" onClick={onUngroup} title={`${ungroup} (Ctrl+Shift+G)`}><Ungroup className="size-4" />{ungroup}</button>
        </div>
    );
}
