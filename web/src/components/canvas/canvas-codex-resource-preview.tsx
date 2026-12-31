import { useRef, useState, type DragEvent } from "react";
import { Button, Dropdown, Input, theme } from "antd";
import { ArrowDown, ArrowUp, GripVertical, MoreHorizontal, Plus } from "lucide-react";
import { buildCodexTask, describeCodexImageAttachments, MAX_CODEX_IMAGE_REFERENCES, planCodexImageAttachments } from "@/lib/canvas/canvas-codex-task";
import type { CanvasConnection, CanvasNodeData, CanvasNodeMetadata } from "@/types/canvas";

type Settings = NonNullable<CanvasNodeMetadata["codexImage"]>;
type DropTarget = { group: number; anchor?: string; after?: boolean };
type PreviewProps = {
    node: CanvasNodeData;
    snapshot?: { nodes: CanvasNodeData[]; connections: CanvasConnection[] };
    onChange: (patch: Partial<Settings>) => void;
};

export function CanvasCodexResourcePreview({ node, snapshot, onChange }: PreviewProps) {
    const { token } = theme.useToken();
    const groupList = useRef<HTMLDivElement>(null);
    const [emptyGroups, setEmptyGroups] = useState<number[]>([]);
    const [dragged, setDragged] = useState<string | null>(null);
    const [target, setTarget] = useState<DropTarget | null>(null);
    const [expandedImage, setExpandedImage] = useState<{ src: string; title: string } | null>(null);
    if (expandedImage) {
        return (
            <div className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                    <strong className="truncate">{expandedImage.title}</strong>
                    <Button onClick={() => setExpandedImage(null)}>返回分组</Button>
                </div>
                <div className="grid place-items-center rounded-xl p-3" style={{ background: token.colorFillAlter }}>
                    <img src={expandedImage.src} alt={expandedImage.title} className="max-h-[57vh] max-w-full object-contain" />
                </div>
            </div>
        );
    }
    const settings = node.metadata?.codexImage;
    let task: ReturnType<typeof buildCodexTask> | undefined;
    let brief: ReturnType<typeof describeCodexImageAttachments> | undefined;
    let attachmentCount = 0;
    let error = "";
    try {
        if (!snapshot) throw new Error("画布尚未就绪，请稍后查看预览。");
        task = buildCodexTask(node, snapshot.nodes, snapshot.connections, node.metadata?.composerContent ?? node.metadata?.prompt ?? "");
        const plan = planCodexImageAttachments(task);
        brief = describeCodexImageAttachments(task, plan);
        attachmentCount = plan.length;
    } catch (reason) {
        error = reason instanceof Error ? reason.message : String(reason);
    }
    const resources = brief?.resources ?? task?.brief.resources.map(resource => ({ ...resource, panelLabel: undefined })) ?? [];
    const images = new Map(resources.filter(resource => resource.imageId).map((resource, index) => [
        resource.inputId, task?.context.referenceImages[index]?.dataUrl,
    ]));
    const groups = [...new Set([...resources.map(resource => resource.inputGroup), ...emptyGroups])].sort((left, right) => left - right);
    const nextGroup = (groups.at(-1) ?? 0) + 1;
    const imageCount = images.size;

    const move = (inputId: string, destination: DropTarget) => {
        if (inputId === destination.anchor || !resources.some(resource => resource.inputId === inputId)) return;
        const order = resources.map(resource => resource.inputId).filter(id => id !== inputId);
        const lastInGroup = resources.filter(resource => resource.inputGroup === destination.group && resource.inputId !== inputId).at(-1);
        const anchor = destination.anchor || lastInGroup?.inputId;
        const index = anchor ? order.indexOf(anchor) + (destination.after || !destination.anchor ? 1 : 0) : order.length;
        order.splice(index, 0, inputId);
        setEmptyGroups(groups.filter(group => !resources.some(resource => resource.inputGroup === group && resource.inputId !== inputId) && group !== destination.group));
        onChange({ inputOrder: order, inputGroups: { ...settings?.inputGroups, [inputId]: destination.group } });
    };

    const swapGroups = (from: number, to: number) => {
        const inputGroups = { ...settings?.inputGroups };
        for (const resource of resources) {
            if (resource.inputGroup === from) inputGroups[resource.inputId] = to;
            if (resource.inputGroup === to) inputGroups[resource.inputId] = from;
        }
        setEmptyGroups(previous => previous.map(group => group === from ? to : group === to ? from : group));
        onChange({ inputGroups });
    };

    const clearDrag = () => { setDragged(null); setTarget(null); };
    const drop = (event: DragEvent, destination: DropTarget) => {
        if (!dragged) return;
        event.preventDefault();
        event.stopPropagation();
        move(dragged, destination);
        clearDrag();
    };
    const allowDrop = (event: DragEvent, destination: DropTarget) => {
        if (!dragged) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
        if (target?.group !== destination.group || target?.anchor !== destination.anchor || target?.after !== destination.after) setTarget(destination);
    };

    return (
        <div className="flex max-h-[68vh] flex-col overflow-hidden">
            <div className="flex flex-wrap items-start justify-between gap-2 pb-3">
                <div className="space-y-1">
                    {task && <div className="font-medium">{imageCount} 张原图{brief && ` · 将发送 ${attachmentCount} 个图片附件`}</div>}
                    {resources.length > 0 && <div className="text-xs opacity-70">拖动卡片左侧手柄换组或排序。也可从卡片菜单移动。</div>}
                    {imageCount > MAX_CODEX_IMAGE_REFERENCES && <div className="text-xs opacity-70">同组多张图会拼成一个附件。小字或细纹理重要的图片可单独成组。</div>}
                    {error && <div role="alert" style={{ color: token.colorError }}>{error}</div>}
                </div>
                {resources.length > 0 && <Button icon={<Plus size={16} />} onClick={() => {
                    setEmptyGroups(previous => [...previous, nextGroup]);
                    requestAnimationFrame(() => groupList.current?.scrollTo({ top: groupList.current.scrollHeight, behavior: "smooth" }));
                }}>新建组</Button>}
            </div>
            <div ref={groupList} className="flex min-h-0 flex-col gap-3 overflow-y-auto pr-1">
                {task && resources.length === 0 && <div className="opacity-70">本次没有引用上游图片或文本。</div>}
                {groups.map((group, groupIndex) => {
                    const members = resources.filter(resource => resource.inputGroup === group);
                    const count = members.filter(resource => resource.imageId).length;
                    const active = dragged && target?.group === group;
                    return (
                        <section key={group} aria-label={`第 ${groupIndex + 1} 组`}
                            className="space-y-2 rounded-xl border p-3"
                            style={{ background: token.colorFillAlter, borderColor: active ? token.colorPrimary : token.colorBorderSecondary }}
                            onDragOver={event => allowDrop(event, { group })}
                            onDrop={event => drop(event, { group })}
                        >
                            <header className="flex flex-wrap items-center gap-2">
                                <strong>第 {groupIndex + 1} 组</strong>
                                <span className="mr-auto text-xs opacity-70">{count} 张图 · {members.length - count} 段文本</span>
                                <Button size="small" type="text" aria-label={`上移第 ${groupIndex + 1} 组`} disabled={groupIndex === 0} icon={<ArrowUp size={14} />} onClick={() => swapGroups(group, groups[groupIndex - 1])} />
                                <Button size="small" type="text" aria-label={`下移第 ${groupIndex + 1} 组`} disabled={groupIndex === groups.length - 1} icon={<ArrowDown size={14} />} onClick={() => swapGroups(group, groups[groupIndex + 1])} />
                                {!members.length && <Button size="small" type="text" onClick={() => setEmptyGroups(previous => previous.filter(value => value !== group))}>删除空组</Button>}
                            </header>
                            {members.map((resource, index) => {
                                const src = images.get(resource.inputId);
                                const indicator = dragged !== resource.inputId && target?.anchor === resource.inputId;
                                const position = (event: DragEvent) => ({ group, anchor: resource.inputId, after: event.clientY > event.currentTarget.getBoundingClientRect().top + event.currentTarget.getBoundingClientRect().height / 2 });
                                return (
                                    <article key={resource.inputId} className="flex items-start gap-3 rounded-lg border p-2"
                                        style={{ background: token.colorBgContainer, borderColor: token.colorBorderSecondary, opacity: dragged === resource.inputId ? 0.5 : 1,
                                            boxShadow: indicator ? `inset 0 ${target?.after ? "-3px" : "3px"} 0 ${token.colorPrimary}` : undefined }}
                                        onDragOver={event => allowDrop(event, position(event))}
                                        onDrop={event => drop(event, position(event))}
                                    >
                                        <span draggable aria-label={`拖动 ${resource.title}`} className="flex cursor-grab items-center self-stretch opacity-65 active:cursor-grabbing"
                                            onDragStart={event => { event.dataTransfer.setData("text/plain", resource.inputId); event.dataTransfer.effectAllowed = "move"; setDragged(resource.inputId); }}
                                            onDragEnd={clearDrag}><GripVertical size={18} /></span>
                                        {src && <button type="button" aria-label={`查看 ${resource.title}`} className="grid size-20 shrink-0 cursor-zoom-in place-items-center overflow-hidden rounded-md" style={{ background: token.colorFillSecondary }}
                                            onClick={() => setExpandedImage({ src, title: resource.title })}>
                                            <img src={src} alt={resource.title} className="size-full object-contain" draggable={false} />
                                        </button>}
                                        <div className="min-w-0 flex-1 space-y-1">
                                            <div className="truncate font-medium" title={resource.title}>{resource.title}</div>
                                            {resource.attachmentName && <div className="text-xs opacity-70">{resource.promptImageLabel} · {resource.attachmentName}{resource.panelLabel ? ` · 格号 ${resource.panelLabel}` : ""}</div>}
                                            {resource.text && <div className="line-clamp-3 whitespace-pre-wrap break-words text-sm opacity-75" title={resource.text}>{resource.text}</div>}
                                            {resource.imageId && <Input size="small" aria-label={`${resource.title}用途`} placeholder="参考用途，例如只看材质"
                                                value={settings?.referenceRoles?.[resource.nodeId] ?? ""}
                                                onChange={event => onChange({ referenceRoles: { ...settings?.referenceRoles, [resource.nodeId]: event.target.value } })} />}
                                        </div>
                                        <Dropdown trigger={["click"]} menu={{ items: [
                                            { key: "up", label: "组内上移", disabled: index === 0, onClick: () => move(resource.inputId, { group, anchor: members[index - 1].inputId }) },
                                            { key: "down", label: "组内下移", disabled: index === members.length - 1, onClick: () => move(resource.inputId, { group, anchor: members[index + 1].inputId, after: true }) },
                                            ...groups.flatMap((value, groupIndex) => value === group ? [] : [{ key: `group-${value}`, label: `移到第 ${groupIndex + 1} 组`, onClick: () => move(resource.inputId, { group: value }) }]),
                                            { key: "new", label: "移到新组", onClick: () => move(resource.inputId, { group: nextGroup }) },
                                        ] }}>
                                            <Button size="small" type="text" aria-label={`${resource.title}操作`} icon={<MoreHorizontal size={16} />} />
                                        </Dropdown>
                                    </article>
                                );
                            })}
                            {!members.length && <div className="rounded-lg border border-dashed p-3 text-center text-xs opacity-70" style={{ borderColor: token.colorBorder }}>拖入图片或文本</div>}
                        </section>
                    );
                })}
                {brief && <details className="text-xs"><summary className="cursor-pointer opacity-75">查看发送内容</summary><pre className="whitespace-pre-wrap break-all pt-2">{JSON.stringify(brief, null, 2)}</pre></details>}
            </div>
        </div>
    );
}
