import { nanoid } from "nanoid";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData, type CanvasWorkflowGroup, type Position } from "@/types/canvas";

export const WORKFLOW_PADDING = 28;
export const WORKFLOW_HEADER = 44;
export const WORKFLOW_COLORS = ["#64748b", "#3b82f6", "#14b8a6", "#22c55e", "#eab308", "#f97316", "#ec4899", "#8b5cf6"];

export function workflowBounds(nodes: CanvasNodeData[]) {
    if (!nodes.length) return null;
    return nodes.reduce((bounds, node) => ({
        left: Math.min(bounds.left, node.position.x),
        top: Math.min(bounds.top, node.position.y),
        right: Math.max(bounds.right, node.position.x + node.width),
        bottom: Math.max(bounds.bottom, node.position.y + node.height),
    }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });
}

export function constrainWorkflowNodes(nodes: CanvasNodeData[], groups: CanvasWorkflowGroup[]) {
    if (!groups.length) return nodes;
    const groupsByMember = new Map(groups.flatMap((group) => group.nodeIds.map((id) => [id, group] as const)));
    let changed = false;
    const next = nodes.map((node) => {
        const group = groupsByMember.get(node.id);
        if (!group) return node;
        const width = Math.min(node.width, group.width - 16);
        const height = Math.min(node.height, group.height - WORKFLOW_HEADER - 8);
        const x = Math.max(group.x + 8, Math.min(node.position.x, group.x + group.width - width - 8));
        const y = Math.max(group.y + WORKFLOW_HEADER, Math.min(node.position.y, group.y + group.height - height - 8));
        if (x === node.position.x && y === node.position.y && width === node.width && height === node.height) return node;
        changed = true;
        return { ...node, width, height, position: { x, y } };
    });
    return changed ? next : nodes;
}

type DragOrigin = { position: Position; limits?: { left: number; top: number; right: number; bottom: number } };

export function getWorkflowDragOrigins(nodes: CanvasNodeData[], movedIds: Set<string>, workflows: Map<string, CanvasWorkflowGroup>) {
    const moving = nodes.filter((node) => movedIds.has(node.id));
    const origins = new Map<string, DragOrigin>(moving.map((node) => [node.id, { position: node.position }]));
    const elementGroups = new Map(moving.filter((node) => node.type === CanvasNodeType.Group && workflows.has(node.id)).map((node) => [node.id, [node]]));

    for (const node of moving) {
        const groupId = node.metadata?.groupId;
        if (groupId && workflows.get(groupId) === workflows.get(node.id)) elementGroups.get(groupId)?.push(node);
    }

    for (const [groupId, members] of elementGroups) {
        const workflow = workflows.get(groupId)!;
        const bounds = workflowBounds(members)!;
        const limits = {
            left: workflow.x + 8 - bounds.left,
            top: workflow.y + WORKFLOW_HEADER - bounds.top,
            right: workflow.x + workflow.width - 8 - bounds.right,
            bottom: workflow.y + workflow.height - 8 - bounds.bottom,
        };
        for (const { id, position } of members) origins.set(id, { position, limits });
    }
    return origins;
}

export function moveWorkflowDragNodes(nodes: CanvasNodeData[], origins: Map<string, DragOrigin>, dx: number, dy: number) {
    return nodes.map((node) => {
        const origin = origins.get(node.id);
        if (!origin) return node;
        const { position, limits } = origin;
        const x = position.x + (limits ? Math.max(limits.left, Math.min(limits.right, dx)) : dx);
        const y = position.y + (limits ? Math.max(limits.top, Math.min(limits.bottom, dy)) : dy);
        return x === node.position.x && y === node.position.y ? node : { ...node, position: { x, y } };
    });
}

export function copyWorkflowGroup(source: CanvasWorkflowGroup, nodes: CanvasNodeData[], connections: CanvasConnection[], workflows: CanvasWorkflowGroup[], title: string) {
    const memberIds = new Set(source.nodeIds);
    const members = nodes.filter((node) => memberIds.has(node.id));
    const ids = new Map(members.map((node) => [node.id, nanoid()]));
    const rightEdge = [...workflows, ...nodes.map(({ position, width, height }) => ({ ...position, width, height }))]
        .reduce((right, item) => item.y < source.y + source.height && item.y + item.height > source.y ? Math.max(right, item.x + item.width) : right, source.x + source.width);
    const dx = rightEdge + 64 - source.x;

    const remapPrompt = (prompt?: string) => prompt?.replace(/@\[node:(group:)?([^\]]+)\]/g, (_, prefix: string | undefined, reference: string) => {
        const parts = reference.split("::").map((id) => ids.get(id));
        return parts.every(Boolean) ? "@[node:" + (prefix ?? "") + parts.join("::") + "]" : "";
    });
    const remapIds = (references?: string[]) => references?.flatMap((id) => ids.get(id) ?? []);

    return {
        group: { ...source, id: nanoid(), title, x: source.x + dx, nodeIds: remapIds(source.nodeIds)! },
        nodes: members.map((node) => {
            const metadata = node.metadata ? structuredClone(node.metadata) : undefined;
            if (metadata) {
                if (metadata.status === "loading") {
                    metadata.status = "idle";
                    metadata.errorDetails = undefined;
                }
                if (metadata.images) metadata.images = metadata.images.map((image) => image.status === "loading" ? { ...image, status: "idle" } : image);
                if (metadata.groupId) metadata.groupId = ids.get(metadata.groupId);
                if (metadata.batchRootId) metadata.batchRootId = ids.get(metadata.batchRootId);
                if (metadata.elementOrderIds) metadata.elementOrderIds = remapIds(metadata.elementOrderIds);
                if (metadata.batchChildIds) metadata.batchChildIds = remapIds(metadata.batchChildIds);
                if (metadata.prompt) metadata.prompt = remapPrompt(metadata.prompt);
                if (metadata.composerContent) metadata.composerContent = remapPrompt(metadata.composerContent);
            }
            return { ...node, id: ids.get(node.id)!, position: { x: node.position.x + dx, y: node.position.y }, metadata };
        }),
        connections: connections.flatMap(({ fromNodeId, toNodeId }) => {
            const from = ids.get(fromNodeId);
            const to = ids.get(toNodeId);
            return from && to ? [{ id: nanoid(), fromNodeId: from, toNodeId: to }] : [];
        }),
    };
}
