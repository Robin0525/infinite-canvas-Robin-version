import type { CanvasConnection, CanvasNodeData } from "@/types/canvas";

// Arrays are immutable. Weak caches disappear with the canvas/history that owns them.
const nodeIndexes = new WeakMap<CanvasNodeData[], Map<string, CanvasNodeData>>();
const connectionIndexes = new WeakMap<CanvasConnection[], { incoming: Map<string, CanvasConnection[]>; outgoing: Map<string, CanvasConnection[]> }>();

export function indexCanvasNodes(nodes: CanvasNodeData[]) {
    let index = nodeIndexes.get(nodes);
    if (!index) {
        index = new Map(nodes.map((node) => [node.id, node]));
        nodeIndexes.set(nodes, index);
    }
    return index;
}

export function indexCanvasConnections(connections: CanvasConnection[]) {
    let index = connectionIndexes.get(connections);
    if (!index) {
        index = { incoming: new Map(), outgoing: new Map() };
        for (const connection of connections) {
            for (const [map, id] of [[index.incoming, connection.toNodeId], [index.outgoing, connection.fromNodeId]] as const) {
                const entries = map.get(id);
                if (entries) entries.push(connection);
                else map.set(id, [connection]);
            }
        }
        connectionIndexes.set(connections, index);
    }
    return index;
}

export function sameGenerationNodes(previous: CanvasNodeData[], next: CanvasNodeData[]) {
    return previous.length === next.length && next.every((node, index) => {
        const before = previous[index];
        return before === node || (before.id === node.id && before.type === node.type && before.title === node.title && before.metadata === node.metadata && before.width === node.width && before.height === node.height);
    });
}

export function connectionIntersectsView(from: CanvasNodeData, to: CanvasNodeData, view: { left: number; top: number; right: number; bottom: number }) {
    const startX = from.position.x + from.width;
    const startY = from.position.y + from.height / 2;
    const endX = to.position.x;
    const endY = to.position.y + to.height / 2;
    const curve = Math.max(Math.abs(endX - startX) * 0.5, 50);
    // A cubic Bezier stays inside its control-point bounds, including backwards links.
    return Math.max(startX, startX + curve, endX - curve, endX) >= view.left &&
        Math.min(startX, startX + curve, endX - curve, endX) <= view.right &&
        Math.max(startY, endY) >= view.top && Math.min(startY, endY) <= view.bottom;
}
