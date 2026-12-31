import { buildNodeGenerationContext, buildNodeGenerationInputs } from "@/components/canvas/canvas-node-generation";
import type { CanvasConnection, CanvasNodeData } from "@/types/canvas";
import { imageReferenceLabel } from "@/lib/image-reference-prompt";

export function buildCodexTask(node: CanvasNodeData, nodes: CanvasNodeData[], connections: CanvasConnection[], prompt: string) {
    nodes = nodes.map(item => item.id === node.id ? node : item);
    const inputs = buildNodeGenerationInputs(node.id, nodes, connections);
    // Composer group mentions select all resources in that group.
    const expandedPrompt = prompt.replace(/@\[node:group:([^\]]+)\]/g, (_, groupId: string) => {
        const members = inputs.filter(input => input.groupId === groupId);
        if (!members.length) throw new Error("引用的资源组已不存在，请重新选择。");
        return members.map(input => `@[node:${input.nodeId}]`).join(" ");
    });
    for (const match of expandedPrompt.matchAll(/@\[node:([^\]]+)\]/g)) {
        if (!inputs.some(input => input.nodeId === match[1])) throw new Error("引用的资源已断开或不存在，请重新选择：" + match[1]);
    }
    const context = buildNodeGenerationContext(node.id, nodes, connections, expandedPrompt);
    const imageInputs = [...inputs.filter(input => input.image)];
    const selected = [
        ...inputs.filter(input => input.text && context.prompt.includes(input.text)),
        ...context.referenceImages.map(image => {
            const index = imageInputs.findIndex(input => input.image?.id === image.id);
            if (index < 0) throw new Error("参考图缺少来源节点：" + image.name);
            return imageInputs.splice(index, 1)[0];
        }),
    ];
    const settings = node.metadata?.codexImage;
    const order = new Map((settings?.inputOrder || []).map((id, index) => [id, index]));
    const group = (id: string) => settings?.inputGroups?.[id] || 1;
    const imageLabels = new Map(selected.filter(input => input.image).map((input, index) => [input.nodeId, imageReferenceLabel(index)]));
    if (order.size || settings?.inputGroups) selected.sort((left, right) =>
        group(left.nodeId) - group(right.nodeId) || (order.get(left.nodeId) ?? order.size) - (order.get(right.nodeId) ?? order.size));
    const resources = selected.map((input, index) => ({
        resourceId: `R${index + 1}`, nodeId: input.originalNodeId || input.nodeId,
        inputId: input.nodeId, inputGroup: group(input.nodeId), promptImageLabel: imageLabels.get(input.nodeId),
        groupId: input.groupId, groupTitle: input.groupTitle, title: input.title, type: input.type,
        role: node.metadata?.codexImage?.referenceRoles?.[input.originalNodeId || input.nodeId] || "按本节点说明使用",
        text: input.text, imageId: input.image?.id,
        attachmentName: input.image ? `R${index + 1}.${input.image.type === "image/jpeg" ? "jpg" : input.image.type === "image/webp" ? "webp" : "png"}` : undefined,
    }));
    const ids = new Set([node.id, ...resources.flatMap(resource => [resource.nodeId, resource.groupId].filter((id): id is string => Boolean(id)))]);
    const ratio = node.metadata?.codexImage?.ratio || "4:3";
    const targetPixels = node.metadata?.codexImage?.targetPixels === "2k"
        ? ({ "1:1": "2048x2048", "4:3": "2352x1760", "3:4": "1760x2352", "16:9": "2720x1536", "9:16": "1536x2720" }[ratio] || "auto")
        : "auto";
    return {
        context: { ...context, referenceImages: selected.flatMap(input => input.image ? [input.image] : []) },
        brief: {
            title: node.title, instruction: context.prompt, resources,
            connections: connections.filter(edge => ids.has(edge.fromNodeId) && ids.has(edge.toNodeId)),
            settings: { ratio, targetPixels, detail: node.metadata?.codexImage?.detail === "standard" ? "标准产品图" : "精细呈现材质、结构、文字与产品辨识细节" },
            rules: ["附件以 attachmentName 和资源编号对应；提示词中的图片称呼以 promptImageLabel 为准。", "按 inputGroup 顺序处理资源，同组文本与图片共同解释，资源用途以 role 和 text 为准。", "遇到互相冲突且未指定优先级的产品约束，说明冲突，不自行猜测。", "完整保留产品数量、结构、尺寸、标签与禁止修改项。"],
        },
    };
}

export type CodexImageTask = ReturnType<typeof buildCodexTask>;

export const MAX_CODEX_IMAGE_REFERENCES = 5;

export function planCodexImageAttachments(task: CodexImageTask) {
    const entries = task.brief.resources.filter(resource => resource.imageId).map((resource, index) => ({ resource, image: task.context.referenceImages[index] }));
    if (entries.length <= MAX_CODEX_IMAGE_REFERENCES) return entries.map(entry => ({
        id: entry.resource.resourceId, name: entry.resource.attachmentName!, entries: [entry],
    }));
    const groups = new Map<number, typeof entries>();
    for (const entry of entries) {
        const group = entry.resource.inputGroup;
        const members = groups.get(group) || [];
        members.push(entry);
        groups.set(group, members);
    }
    if (groups.size > MAX_CODEX_IMAGE_REFERENCES) {
        throw new Error(`当前有 ${groups.size} 个图片组，请将参考图调整到最多 ${MAX_CODEX_IMAGE_REFERENCES} 组后再生成。`);
    }
    return [...groups].map(([group, members]) => members.length === 1
        ? { id: members[0].resource.resourceId, name: members[0].resource.attachmentName!, entries: members }
        : { id: `G${group}`, name: `G${group}.png`, entries: members });
}

export function describeCodexImageAttachments(task: CodexImageTask, plan: ReturnType<typeof planCodexImageAttachments>) {
    const placement = new Map(plan.flatMap(({ name, entries }) => entries.map(({ resource }) => [
        resource.resourceId, { attachmentName: name, panelLabel: entries.length > 1 ? resource.resourceId : undefined },
    ] as const)));
    return {
        ...task.brief,
        resources: task.brief.resources.map(resource => ({ ...resource, ...placement.get(resource.resourceId) })),
    };
}
