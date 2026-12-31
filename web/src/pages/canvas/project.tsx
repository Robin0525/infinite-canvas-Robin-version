import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent as ReactChangeEvent, DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { invoke } from "@tauri-apps/api/core";
import { Group, Video } from "lucide-react";
import { useTranslation } from "react-i18next";

import { requestEdit, requestGeneration, requestImageQuestion } from "@/services/api/image";
import { generationErrorMessage } from "@/services/api/generation-errors";
import { setGenerationProgress, useGenerationProgress, type GenerationProgress } from "@/stores/canvas/use-generation-progress";
import { requestAudioGeneration, storeGeneratedAudio } from "@/services/api/audio";
import { requestVideoGeneration, storeGeneratedVideo } from "@/services/api/video";
import { defaultConfig, useConfigStore, useEffectiveConfig, type AiConfig } from "@/stores/use-config-store";
import { getImageBlob, uploadImage } from "@/services/image-storage";
import { getMediaBlob, uploadMediaFile } from "@/services/file-storage";
import { downloadFile } from "@/lib/download-file";
import { nanoid } from "nanoid";
import { getDataUrlByteSize, readImageMeta } from "@/lib/image-utils";
import { canvasThemes, type CanvasBackgroundMode } from "@/lib/canvas-theme";
import { useAssetStore } from "@/stores/use-asset-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { cropDataUrl, splitDataUrl, upscaleDataUrl } from "@/lib/canvas/canvas-image-data";
import { fitNodeSize, nodeSizeFromRatio } from "@/lib/canvas/canvas-node-size";
import { autoArrangeCanvasNodes } from "@/lib/canvas/canvas-auto-arrange";
import { createImageOverview } from "@/lib/canvas/canvas-image-overview";
import { App, Button, Modal } from "antd";
import { NODE_DEFAULT_SIZE, getNodeSpec } from "@/constant/canvas";
import { ActiveConnectionPath, ConnectionPath } from "@/components/canvas/canvas-connections";
import { CanvasConfigComposer } from "@/components/canvas/canvas-config-composer";
import { CanvasConfigNodePanel } from "@/components/canvas/canvas-config-node-panel";
import { CanvasNodeContextMenu } from "@/components/canvas/canvas-context-menu";
import { CanvasNodeAngleDialog, type CanvasImageAngleParams } from "@/components/canvas/canvas-node-angle-dialog";
import { CanvasNodeCropDialog, type CanvasImageCropRect } from "@/components/canvas/canvas-node-crop-dialog";
import { CanvasNodeMaskEditDialog, type CanvasImageMaskEditPayload } from "@/components/canvas/canvas-node-mask-edit-dialog";
import { CanvasNodeSplitDialog, type CanvasImageSplitParams } from "@/components/canvas/canvas-node-split-dialog";
import { CanvasNodeUpscaleDialog, type CanvasImageUpscaleParams } from "@/components/canvas/canvas-node-upscale-dialog";
import {
    buildBatchGenerationContexts,
    buildElementGroupMentionInputs,
    buildNodeGenerationContext,
    buildNodeGenerationGroups,
    buildNodeGenerationInputs,
    buildNodeResponseMessages,
    hydrateNodeGenerationContext,
    type NodeGenerationGroup,
    type NodeGenerationInput,
} from "@/components/canvas/canvas-node-generation";
import { CanvasElementGroupControls } from "@/components/canvas/canvas-element-group-controls";
import { CanvasNodeHoverToolbar, CanvasNodeInfoModal } from "@/components/canvas/canvas-node-hover-toolbar";
import { CanvasImagePreviewModal } from "@/components/canvas/canvas-image-preview-modal";
import { CanvasMultiSelectionToolbar } from "@/components/canvas/canvas-multi-selection-toolbar";
import { CanvasWorkflowGroup, CanvasWorkflowGroupToolbar } from "@/components/canvas/canvas-workflow-group";
import { constrainWorkflowNodes, copyWorkflowGroup, getWorkflowDragOrigins, moveWorkflowDragNodes, workflowBounds, WORKFLOW_COLORS, WORKFLOW_HEADER, WORKFLOW_PADDING } from "@/lib/canvas/canvas-workflow-groups";
import { InfiniteCanvas } from "@/components/canvas/infinite-canvas";
import { Minimap } from "@/components/canvas/canvas-mini-map";
import { CanvasNode } from "@/components/canvas/canvas-node";
import { CanvasNodePromptPanel, type CanvasNodeGenerationMode } from "@/components/canvas/canvas-node-prompt-panel";
import { CanvasToolbar } from "@/components/canvas/canvas-toolbar";
import { AssetPickerModal, type InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { CanvasSidePanel } from "@/components/canvas/canvas-side-panel";
import { CanvasZoomControls } from "@/components/canvas/canvas-zoom-controls";
import { useAgentStore } from "@/stores/use-agent-store";
import { sendCanvasImageTask, waitCanvasImageTask } from "@/services/api/canvas-codex-generation";
import { buildCodexTask, planCodexImageAttachments } from "@/lib/canvas/canvas-codex-task";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useAgentBridge } from "@/pages/canvas/hooks/use-agent-bridge";
import { connectionIntersectsView, indexCanvasNodes, sameGenerationNodes } from "@/lib/canvas/canvas-graph-index";
import { usePluginHost } from "@/pages/canvas/hooks/use-plugin-host";
import { buildNodeMentionReferences, type CanvasResourceReference } from "@/lib/canvas/canvas-resource-references";
import { exportCanvasNodes, exportCanvasProjects } from "@/lib/canvas/canvas-export";
import { closeCanvasExportProgress, showCanvasExportProgress } from "@/components/canvas/canvas-export-progress";
import { applyNodeConfigPatch, audioMetadata, buildAudioGenerationMetadata, buildImageGenerationMetadata, createCanvasNode, imageMetadata, videoMetadata } from "@/lib/canvas/canvas-node-factory";
import { findGroupAtPosition, getConnectionTargetAnchor, isHiddenBatchChild, isHiddenBatchConnectionEndpoint, normalizeConnection, snapNodesIntoGroup } from "@/lib/canvas/canvas-node-geometry";
import { cartesianGroupMembers, ELEMENT_GROUP_REORDER_MIME, getBatchElementGroups, getElementGroupMembers, layoutAllElementGroups, layoutElementGroupMembers, reorderElementGroup, syncElementGroupOrders } from "@/lib/canvas/canvas-element-groups";
import {
    audioExtension,
    buildAngleLabel,
    buildAnglePrompt,
    buildGenerationConfig,
    findRetrySourceNode,
    generationReferenceUrls,
    getGenerationCount,
    getInputSummary,
    hydrateAssistantImages,
    hydrateCanvasImages,
    imageExtension,
    isAudioFile,
    isGenerationCanceled,
    resetInterruptedGeneration,
    resolveMetadataReferences,
    sourceNodeReferenceImages,
} from "@/lib/canvas/canvas-generation-helpers";
import { getNodeDefinition, isBuiltinNodeType as isBuiltinType, useNodeRegistryVersion } from "@/lib/canvas/node-registry";
import { registerBuiltinNodes } from "@/components/canvas/nodes/builtin-nodes";
import { CanvasPluginManagerModal } from "@/components/canvas/canvas-plugin-manager-modal";
import { CanvasRefreshShell } from "@/components/canvas/canvas-refresh-shell";
import { CanvasTopBar } from "@/components/canvas/canvas-top-bar";
import { ConnectionCreateMenu, NodeCreateMenu, type PendingConnectionCreate } from "@/components/canvas/canvas-create-menus";
import {
    CanvasNodeType,
    type CanvasAssistantImage,
    type CanvasAssistantSession,
    type CanvasConnection,
    type CanvasNodeData,
    type CanvasNodeMetadata,
    type CanvasNodeTypeId,
    type CanvasWorkflowGroup as WorkflowGroup,
    type ConnectionHandle,
    type ContextMenuState,
    type Position,
    type SelectionBox,
    type ViewportTransform,
} from "@/types/canvas";
import type { ReferenceImage } from "@/types/image";
import type { ReferenceAudio } from "@/types/media";

// Register built-in nodes in the shared registry once when the module loads.
registerBuiltinNodes();

type CanvasClipboard = {
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
};

type ConnectionDropTarget = {
    nodeId: string | null;
    isNearNode: boolean;
};

type CanvasHistoryEntry = Pick<CanvasClipboard, "nodes" | "connections"> & {
    workflowGroups: WorkflowGroup[];
    chatSessions: CanvasAssistantSession[];
    activeChatId: string | null;
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
};

type CanvasGenerationRequest = {
    targetNodeId: string;
    originNodeId: string;
    runningNodeId: string;
    controller: AbortController;
};

const VIDEO_NODE_MAX_WIDTH = 420;
const VIDEO_NODE_MAX_HEIGHT = 420;
// Stable empty reference array prevents `... || []` from invalidating CanvasNode's React.memo on every render.
const EMPTY_REFERENCES: CanvasResourceReference[] = [];
const CONNECTION_HANDLE_HIT_RADIUS = 40;
const CONNECTION_NODE_HIT_PADDING = 32;
const NODE_STATUS_IDLE = "idle" as const;
const NODE_STATUS_LOADING = "loading" as const;

function rememberedConfigMetadata(nodes: CanvasNodeData[], config: AiConfig): CanvasNodeMetadata {
    const previous = [...nodes].reverse().find((node) => node.type === CanvasNodeType.Config)?.metadata;
    return {
        generationMode: previous?.generationMode || "image",
        model: previous?.model || config.imageModel || config.model,
        reasoningEffort: previous?.reasoningEffort || config.reasoningEffort,
        quality: previous?.quality || config.quality,
        imageResolution: previous?.imageResolution || config.imageResolution,
        size: previous?.size || config.size,
        background: previous?.background ?? config.background,
        count: previous?.count || getGenerationCount(config.canvasImageCount || config.count),
        seconds: previous?.seconds || config.videoSeconds,
        vquality: previous?.vquality || config.vquality,
        generateAudio: previous?.generateAudio || config.videoGenerateAudio,
        watermark: previous?.watermark || config.videoWatermark,
        audioVoice: previous?.audioVoice || config.audioVoice,
        audioFormat: previous?.audioFormat || config.audioFormat,
        audioSpeed: previous?.audioSpeed || config.audioSpeed,
        audioInstructions: previous?.audioInstructions || config.audioInstructions,
    };
}

function alignNodeRow(nodes: CanvasNodeData[], ids: string[], start: Position, gap = 36) {
    const positions = new Map<string, Position>();
    let x = start.x;
    ids.forEach((id) => {
        const node = nodes.find((item) => item.id === id);
        if (!node) return;
        positions.set(id, { x, y: start.y });
        x += node.width + gap;
    });
    return nodes.map((node) => (positions.has(node.id) ? { ...node, position: positions.get(node.id)! } : node));
}
const NODE_STATUS_SUCCESS = "success" as const;
const NODE_STATUS_ERROR = "error" as const;
async function runWithConcurrency<T>(items: T[], limit: number, worker: (item: T, index: number) => Promise<unknown>) {
    let nextIndex = 0;
    const runners = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
        while (nextIndex < items.length) {
            const index = nextIndex++;
            await worker(items[index], index);
        }
    });
    await Promise.all(runners);
}

const MAX_CONCURRENT_BATCH_REQUESTS = 10;

async function runBatchTasks<T>(items: T[], sequential: boolean, worker: (item: T, index: number) => Promise<unknown>) {
    if (sequential) {
        for (let index = 0; index < items.length; index += 1) await worker(items[index], index);
        return;
    }
    await runWithConcurrency(items, MAX_CONCURRENT_BATCH_REQUESTS, worker);
}

function nextGeneratedRowPosition(source: CanvasNodeData, nodes: CanvasNodeData[], connections: CanvasConnection[], type: CanvasNodeType, itemHeight: number) {
    const roots = connections
        .filter((connection) => connection.fromNodeId === source.id)
        .map((connection) => nodes.find((node) => node.id === connection.toNodeId))
        .filter((node): node is CanvasNodeData => node?.type === type);
    const outputIds = new Set(roots.flatMap((root) => [root.id, ...(root.metadata?.batchChildIds || [])]));
    const outputs = nodes.filter((node) => outputIds.has(node.id));
    const defaultY = source.position.y + source.height / 2 - itemHeight / 2;
    const y = outputs.length ? Math.max(...outputs.map((node) => node.position.y + node.height)) + 64 : defaultY;
    return { x: source.position.x + source.width + 96, y };
}

const TRANSIENT_BATCH_RETRY_DELAYS = [1200, 2600];

async function runBatchRequestWithRetry<T>(request: () => Promise<T>, signal: AbortSignal) {
    for (let attempt = 0; ; attempt += 1) {
        try {
            return await request();
        } catch (error) {
            if (signal.aborted || !isTransientBatchError(error) || attempt >= TRANSIENT_BATCH_RETRY_DELAYS.length) throw error;
            await waitForBatchDelay(TRANSIENT_BATCH_RETRY_DELAYS[attempt], signal);
        }
    }
}

function isTransientBatchError(error: unknown) {
    const detail = error instanceof Error ? error.message : String(error || "");
    return /(?:\b429\b|\b502\b|\b503\b|bad gateway|网关错误|请求过于频繁|服务繁忙)/i.test(detail);
}

function waitForBatchDelay(milliseconds: number, signal: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        if (signal.aborted) return reject(new DOMException("Aborted", "AbortError"));
        const timer = window.setTimeout(() => {
            signal.removeEventListener("abort", abort);
            resolve();
        }, milliseconds);
        const abort = () => {
            window.clearTimeout(timer);
            reject(new DOMException("Aborted", "AbortError"));
        };
        signal.addEventListener("abort", abort, { once: true });
    });
}

export default function CanvasPage() {
    const [mounted, setMounted] = useState(false);

    useEffect(() => {
        setMounted(true);
    }, []);

    if (!mounted) return <CanvasRefreshShell />;

    return <InfiniteCanvasPage />;
}

function InfiniteCanvasPage() {
    const { message, modal } = App.useApp();
    const { t } = useTranslation();
    // Subscribe to the registry version so plugin registration changes rerender the canvas.
    const nodeRegistryVersion = useNodeRegistryVersion((state) => state.version);
    const params = useParams<{ id: string }>();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const projectId = params.id || "";
    const currentProjectId = useRef(projectId);
    currentProjectId.current = projectId;
    const onlineUpscalePending = useRef(false);
    const localAgentConnected = useAgentStore((state) => state.connected);
    const localAgentActivity = useAgentStore((state) => state.activity);
    const localAgentEnabled = useAgentStore((state) => state.enabled);
    const agentPanelOpen = useAgentStore((state) => state.panelOpen);
    const toggleAgentPanel = useAgentStore((state) => state.togglePanel);
    const openAgentPanel = useAgentStore((state) => state.openPanel);
    const containerRef = useRef<HTMLDivElement>(null);
    const imageInputRef = useRef<HTMLInputElement>(null);
    const uploadTargetRef = useRef<{ nodeId?: string; groupId?: string; position?: Position } | null>(null);
    const clipboardRef = useRef<CanvasClipboard | null>(null);
    const historyRef = useRef<{ past: CanvasHistoryEntry[]; future: CanvasHistoryEntry[] }>({ past: [], future: [] });
    const lastHistoryRef = useRef<CanvasHistoryEntry | null>(null);
    const historyCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const viewportSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const applyingHistoryRef = useRef(false);
    const historyPausedRef = useRef(false);
    const didInitialCenterRef = useRef(false);
    const rafRef = useRef<number | null>(null);
    const nodeDraggingRef = useRef(false);
    const dragRef = useRef<{
        isDraggingNode: boolean;
        hasMoved: boolean;
        startX: number;
        startY: number;
        initialSelectedNodes: ReturnType<typeof getWorkflowDragOrigins>;
        movedIds: Set<string>;
    }>({
        isDraggingNode: false,
        hasMoved: false,
        startX: 0,
        startY: 0,
        initialSelectedNodes: new Map(),
        movedIds: new Set(),
    });

    const config = useConfigStore((state) => state.config);
    const effectiveConfig = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const addAsset = useAssetStore((state) => state.addAsset);
    const cleanupAssetImages = useAssetStore((state) => state.cleanupImages);
    const hydrated = useCanvasStore((state) => state.hydrated);
    const createProject = useCanvasStore((state) => state.createProject);
    const openProject = useCanvasStore((state) => state.openProject);
    const updateProject = useCanvasStore((state) => state.updateProject);
    const renameProject = useCanvasStore((state) => state.renameProject);
    const deleteProjects = useCanvasStore((state) => state.deleteProjects);
    const currentProject = useCanvasStore((state) => state.projects.find((project) => project.id === projectId));
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const [nodes, setNodesState] = useState<CanvasNodeData[]>([]);
    const [connections, setConnections] = useState<CanvasConnection[]>([]);
    const [workflowGroups, setWorkflowGroups] = useState<WorkflowGroup[]>([]);
    const [selectedWorkflowId, setSelectedWorkflowId] = useState<string | null>(null);
    const workflowByMember = useMemo(() => new Map(workflowGroups.flatMap((group) => group.nodeIds.map((id) => [id, group] as const))), [workflowGroups]);
    const selectedWorkflow = workflowGroups.find((group) => group.id === selectedWorkflowId);
    const workflowsRef = useRef(workflowGroups);
    const workflowByMemberRef = useRef(workflowByMember);
    const workflowDragRef = useRef<{ group: WorkflowGroup; x: number; y: number; nodes: Map<string, Position> } | null>(null);
    const setNodes = useCallback((update: React.SetStateAction<CanvasNodeData[]>) => {
        setNodesState((previous) => {
            if (typeof update !== "function") return update;
            const groups = workflowsRef.current;
            const next = update(previous);
            if (!groups.length) return next;
            const protectedNodes = new Map(previous.filter((node) => workflowByMemberRef.current.get(node.id)?.locked).map((node) => [node.id, node]));
            return constrainWorkflowNodes(next.map((node) => {
                const original = protectedNodes.get(node.id);
                if (!original || (node.position === original.position && node.width === original.width && node.height === original.height && node.metadata?.groupId === original.metadata?.groupId)) return node;
                return { ...node, position: original.position, width: original.width, height: original.height, metadata: { ...node.metadata, groupId: original.metadata?.groupId } };
            }), groups);
        });
    }, []);

    const createWorkflowGroup = useCallback(() => {
        const ids = new Set(selectedNodeIdsRef.current);
        if (ids.size < 2) return;
        const currentNodes = nodesRef.current;
        for (const node of currentNodes) {
            if (!ids.has(node.id)) continue;
            if (node.metadata?.groupId) ids.add(node.metadata.groupId);
            if (node.metadata?.batchRootId) ids.add(node.metadata.batchRootId);
        }
        for (const node of currentNodes) {
            if (node.metadata?.groupId && ids.has(node.metadata.groupId)) ids.add(node.id);
            if (ids.has(node.id)) node.metadata?.batchChildIds?.forEach((id) => ids.add(id));
        }
        if ([...ids].some((id) => workflowByMemberRef.current.has(id))) {
            message.info(t("canvas.workflow.alreadyGrouped"));
            return;
        }
        const bounds = workflowBounds(currentNodes.filter((node) => ids.has(node.id)));
        if (!bounds) return;
        const group: WorkflowGroup = {
            id: nanoid(), title: t("canvas.workflow.defaultName", { count: workflowsRef.current.length + 1 }), nodeIds: [...ids], locked: true, color: WORKFLOW_COLORS[0],
            x: bounds.left - WORKFLOW_PADDING, y: bounds.top - WORKFLOW_HEADER - WORKFLOW_PADDING,
            width: bounds.right - bounds.left + WORKFLOW_PADDING * 2, height: bounds.bottom - bounds.top + WORKFLOW_HEADER + WORKFLOW_PADDING * 2,
        };
        setWorkflowGroups((current) => [...current, group]);
        setSelectedWorkflowId(group.id);
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(null);
        setToolbarNodeId(null);
        setDialogNodeId(null);
        setContextMenu(null);
        setConnectingParams(null);
        setPendingConnectionCreate(null);
    }, [message, t]);

    const updateWorkflowGroup = useCallback((id: string, patch: Partial<WorkflowGroup>) => {
        const group = workflowsRef.current.find((item) => item.id === id);
        if (!group) return;
        const next = { ...group, ...patch };
        if (patch.width != null || patch.height != null) {
            const bounds = workflowBounds(nodesRef.current.filter((node) => group.nodeIds.includes(node.id)));
            const right = next.x + next.width;
            const bottom = next.y + next.height;
            if (patch.x != null) next.x = Math.min(next.x, right - 160, (bounds?.left ?? Infinity) - 8);
            if (patch.y != null) next.y = Math.min(next.y, bottom - 100, (bounds?.top ?? Infinity) - WORKFLOW_HEADER);
            next.width = Math.max(160, right - next.x, (bounds?.right ?? -Infinity) - next.x + 8);
            next.height = Math.max(100, bottom - next.y, (bounds?.bottom ?? -Infinity) - next.y + 8);
        }
        setWorkflowGroups((current) => current.map((item) => item.id === id ? next : item));
    }, []);

    const ungroupWorkflow = useCallback(() => {
        if (!selectedWorkflowId) return;
        setWorkflowGroups((current) => current.filter((group) => group.id !== selectedWorkflowId));
        setSelectedWorkflowId(null);
    }, [selectedWorkflowId]);
    const [chatSessions, setChatSessions] = useState<CanvasAssistantSession[]>([]);
    const [activeChatId, setActiveChatId] = useState<string | null>(null);
    const [viewport, setViewport] = useState<ViewportTransform>({ x: 0, y: 0, k: 1 });
    const [canvasTool, setCanvasTool] = useState<"select" | "pan">("select");
    const [size, setSize] = useState({ width: 1200, height: 720 });
    const [selectedNodeIds, setSelectedNodeIds] = useState<Set<string>>(new Set());
    const [selectedConnectionId, setSelectedConnectionId] = useState<string | null>(null);
    const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
    const [connectingParams, setConnectingParams] = useState<ConnectionHandle | null>(null);
    const [connectionTargetNodeId, setConnectionTargetNodeId] = useState<string | null>(null);
    const [pendingConnectionCreate, setPendingConnectionCreate] = useState<PendingConnectionCreate | null>(null);
    const [mouseWorld, setMouseWorld] = useState<Position>({ x: 0, y: 0 });
    const [selectionBox, setSelectionBox] = useState<SelectionBox | null>(null);
    const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
    const [nodeCreatePosition, setNodeCreatePosition] = useState<Position | null>(null);
    const [runningNodeIds, setRunningNodeIds] = useState<Set<string>>(() => new Set());
    const [isMiniMapOpen, setIsMiniMapOpen] = useState(false);
    const [backgroundMode, setBackgroundMode] = useState<CanvasBackgroundMode>("lines");
    const [showImageInfo, setShowImageInfo] = useState(false);
    const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);
    const [projectLoaded, setProjectLoaded] = useState(false);
    const [toolbarNodeId, setToolbarNodeId] = useState<string | null>(null);
    const [nodeImageSettingsOpen, setNodeImageSettingsOpen] = useState(false);
    const [dialogNodeId, setDialogNodeId] = useState<string | null>(null);
    const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
    const [editRequestNonce, setEditRequestNonce] = useState(0);
    const [infoNodeId, setInfoNodeId] = useState<string | null>(null);
    const [pluginManagerOpen, setPluginManagerOpen] = useState(false);
    const [cropNodeId, setCropNodeId] = useState<string | null>(null);
    const [maskEditNodeId, setMaskEditNodeId] = useState<string | null>(null);
    const [splitNodeId, setSplitNodeId] = useState<string | null>(null);
    const [upscaleNodeId, setUpscaleNodeId] = useState<string | null>(null);
    const [superResolveNodeId, setSuperResolveNodeId] = useState<string | null>(null);
    const [angleNodeId, setAngleNodeId] = useState<string | null>(null);
    const [previewNodeId, setPreviewNodeId] = useState<string | null>(null);
    const [selectedMediaDownloading, setSelectedMediaDownloading] = useState(false);
    const [titleEditing, setTitleEditing] = useState(false);
    const [titleDraft, setTitleDraft] = useState("");
    const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
    const [collapsingBatchIds, setCollapsingBatchIds] = useState<Set<string>>(new Set());
    const [openingBatchIds, setOpeningBatchIds] = useState<Set<string>>(new Set());
    const [isNodeDragging, setIsNodeDragging] = useState(false);
    const [isNodeResizing, setIsNodeResizing] = useState(false);
    const [dropTargetGroupId, setDropTargetGroupId] = useState<string | null>(null);

    const nodesRef = useRef(nodes);
    const connectionsRef = useRef(connections);
    const selectedNodeIdsRef = useRef(selectedNodeIds);
    const viewportRef = useRef(viewport);
    const focusAnimRef = useRef<number | null>(null);
    const generateNodeRef = useRef<((nodeId: string, mode: CanvasNodeGenerationMode, prompt: string) => Promise<void>) | null>(null);
    const connectingParamsRef = useRef(connectingParams);
    const connectionTargetNodeIdRef = useRef(connectionTargetNodeId);
    const selectionBoxRef = useRef(selectionBox);
    const pendingConnectionCreateRef = useRef(pendingConnectionCreate);
    const generationRequestsRef = useRef(new Map<string, CanvasGenerationRequest>());

    const createHistoryEntry = useCallback(
        (): CanvasHistoryEntry => ({
            nodes: nodesRef.current,
            connections: connectionsRef.current,
            workflowGroups,
            chatSessions,
            activeChatId,
            backgroundMode,
            showImageInfo,
        }),
        [activeChatId, backgroundMode, chatSessions, showImageInfo, workflowGroups],
    );

    const cleanupCanvasFiles = useCallback(
        (extra?: unknown) => {
            cleanupAssetImages({ extra, history: historyRef.current, lastHistory: lastHistoryRef.current });
        },
        [cleanupAssetImages],
    );

    const startGenerationRequest = useCallback((targetNodeId: string, originNodeId: string, runningId = originNodeId, controller = new AbortController()) => {
        const previous = generationRequestsRef.current.get(targetNodeId);
        if (previous?.controller === controller) return controller;
        previous?.controller.abort();
        generationRequestsRef.current.set(targetNodeId, { targetNodeId, originNodeId, runningNodeId: runningId, controller });
        setGenerationProgress(targetNodeId, { stage: targetNodeId === runningId ? "submit" : "queued", started: Date.now() });
        setRunningNodeIds((current) => current.has(runningId) ? current : new Set([...current, runningId]));
        return controller;
    }, []);

    const updateGenerationProgress = useCallback((id: string, controller: AbortController, patch: Partial<GenerationProgress>) => {
        const current = useGenerationProgress.getState().byId[id];
        if (current && generationRequestsRef.current.get(id)?.controller === controller) setGenerationProgress(id, { ...current, ...patch });
    }, []);

    const finishGenerationRequest = useCallback((targetNodeId: string, controller: AbortController) => {
        const request = generationRequestsRef.current.get(targetNodeId);
        if (request?.controller !== controller) return;
        generationRequestsRef.current.delete(targetNodeId);
        setGenerationProgress(targetNodeId);
        if (![...generationRequestsRef.current.values()].some((item) => item.runningNodeId === request.runningNodeId)) {
            setRunningNodeIds((current) => new Set([...current].filter((id) => id !== request.runningNodeId)));
        }
    }, []);

    const finishGenerationRun = useCallback((controller: AbortController) => {
        for (const request of generationRequestsRef.current.values()) {
            if (request.controller === controller) finishGenerationRequest(request.targetNodeId, controller);
        }
    }, [finishGenerationRequest]);

    const stopGenerationByRunningId = useCallback((runningId: string) => {
        const affectedNodeIds = new Set<string>();
        generationRequestsRef.current.forEach((request) => {
            if (request.runningNodeId !== runningId) return;
            request.controller.abort();
            finishGenerationRequest(request.targetNodeId, request.controller);
            affectedNodeIds.add(request.targetNodeId);
            affectedNodeIds.add(request.originNodeId);
        });
        if (!affectedNodeIds.size) return;
        setNodes((prev) => prev.map((node) => (affectedNodeIds.has(node.id) && node.metadata?.status === NODE_STATUS_LOADING ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_IDLE, errorDetails: undefined } } : node)));
    }, [finishGenerationRequest]);

    useEffect(() => () => {
        for (const request of generationRequestsRef.current.values()) {
            request.controller.abort();
            setGenerationProgress(request.targetNodeId);
        }
        generationRequestsRef.current.clear();
    }, [projectId]);

    const confirmStopGeneration = useCallback(
        (nodeId: string) => {
            modal.confirm({
                title: t("canvas.projectPage.stopTitle"),
                content: t("canvas.projectPage.stopDescription"),
                okText: t("canvas.projectPage.stop"),
                cancelText: t("canvas.projectPage.continue"),
                okButtonProps: { danger: true },
                onOk: () => stopGenerationByRunningId(nodeId),
            });
        },
        [modal, stopGenerationByRunningId, t],
    );

    useEffect(() => {
        if (!hydrated) return;
        setProjectLoaded(false);
        const project = openProject(projectId);
        if (!project) {
            navigate("/canvas", { replace: true });
            return;
        }

        const restore = async () => {
            const restoredNodes = await hydrateCanvasImages(resetInterruptedGeneration(project.nodes));
            const arrangedNodes = layoutAllElementGroups(syncElementGroupOrders(restoredNodes));
            const restoredSessions = await hydrateAssistantImages(project.chatSessions || []);
            const restoredGroups = project.workflowGroups || [];
            const restoredLayout = constrainWorkflowNodes(arrangedNodes, restoredGroups);
            setWorkflowGroups(restoredGroups);
            setSelectedWorkflowId(null);
            setNodes(restoredLayout);
            setConnections(project.connections);
            setChatSessions(restoredSessions);
            setActiveChatId(project.activeChatId || null);
            setBackgroundMode(project.backgroundMode);
            setShowImageInfo(project.showImageInfo || false);
            setViewport(project.viewport);
            historyRef.current = { past: [], future: [] };
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
            lastHistoryRef.current = {
                nodes: restoredLayout,
                connections: project.connections,
                workflowGroups: restoredGroups,
                chatSessions: restoredSessions,
                activeChatId: project.activeChatId || null,
                backgroundMode: project.backgroundMode,
                showImageInfo: project.showImageInfo || false,
            };
            setHistoryState({ canUndo: false, canRedo: false });
            setProjectLoaded(true);
        };
        void restore();
    }, [hydrated, navigate, openProject, projectId]);

    useEffect(() => {
        if (!projectLoaded || !["new", "recent", "choose"].includes(searchParams.get("mode") || "")) return;
        if (!searchParams.has("agentUrl")) openAgentPanel();
    }, [openAgentPanel, projectLoaded, searchParams]);

    useEffect(() => {
        if (!projectLoaded || isNodeDragging || isNodeResizing || applyingHistoryRef.current || historyPausedRef.current) return;
        const next = createHistoryEntry();
        const previous = lastHistoryRef.current;
        if (
            previous?.nodes === next.nodes &&
            previous.connections === next.connections &&
            previous.workflowGroups === next.workflowGroups &&
            previous.chatSessions === next.chatSessions &&
            previous.activeChatId === next.activeChatId &&
            previous.backgroundMode === next.backgroundMode &&
            previous.showImageInfo === next.showImageInfo
        )
            return;

        if (historyCommitTimerRef.current) clearTimeout(historyCommitTimerRef.current);
        historyCommitTimerRef.current = setTimeout(() => {
            const current = createHistoryEntry();
            const last = lastHistoryRef.current;
            if (!last) return;
            historyRef.current.past = [...historyRef.current.past.slice(-49), last];
            historyRef.current.future = [];
            setHistoryState({ canUndo: true, canRedo: false });
            lastHistoryRef.current = current;
            historyCommitTimerRef.current = null;
        }, 180);

        return () => {
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
        };
    }, [activeChatId, backgroundMode, chatSessions, connections, createHistoryEntry, isNodeDragging, isNodeResizing, nodes, projectLoaded, showImageInfo]);

    useEffect(() => {
        if (!projectLoaded || isNodeDragging || isNodeResizing || historyPausedRef.current) return;
        updateProject(projectId, { nodes, connections, workflowGroups, chatSessions, activeChatId, backgroundMode, showImageInfo });
    }, [activeChatId, backgroundMode, chatSessions, connections, isNodeDragging, isNodeResizing, nodes, projectId, projectLoaded, showImageInfo, updateProject, workflowGroups]);

    useEffect(() => {
        if (!dialogNodeId) setNodeImageSettingsOpen(false);
    }, [dialogNodeId]);

    useEffect(() => {
        if (!projectLoaded) return;
        if (viewportSaveTimerRef.current) clearTimeout(viewportSaveTimerRef.current);
        viewportSaveTimerRef.current = setTimeout(() => {
            updateProject(projectId, { viewport: viewportRef.current });
            viewportSaveTimerRef.current = null;
        }, 500);
        return () => {
            if (viewportSaveTimerRef.current) clearTimeout(viewportSaveTimerRef.current);
        };
    }, [projectId, projectLoaded, updateProject, viewport]);

    useLayoutEffect(() => {
        nodesRef.current = nodes;
        workflowsRef.current = workflowGroups;
        workflowByMemberRef.current = workflowByMember;
        connectionsRef.current = connections;
        selectedNodeIdsRef.current = selectedNodeIds;
        viewportRef.current = viewport;
        connectingParamsRef.current = connectingParams;
        connectionTargetNodeIdRef.current = connectionTargetNodeId;
        pendingConnectionCreateRef.current = pendingConnectionCreate;
    }, [nodes, connections, selectedNodeIds, viewport, connectingParams, connectionTargetNodeId, pendingConnectionCreate, workflowGroups, workflowByMember]);

    useLayoutEffect(() => {
        selectionBoxRef.current = selectionBox;
    }, [selectionBox]);

    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;

        const updateSize = () => {
            const rect = el.getBoundingClientRect();
            setSize({ width: rect.width, height: rect.height });
            if (!didInitialCenterRef.current) {
                didInitialCenterRef.current = true;
                setViewport({ x: rect.width / 2, y: rect.height / 2, k: 1 });
            }
        };

        updateSize();
        const resizeObserver = new ResizeObserver(updateSize);
        resizeObserver.observe(el);
        return () => resizeObserver.disconnect();
    }, []);

    const screenToCanvas = useCallback((clientX: number, clientY: number) => {
        const rect = containerRef.current?.getBoundingClientRect();
        const currentViewport = viewportRef.current;
        const localX = clientX - (rect?.left || 0);
        const localY = clientY - (rect?.top || 0);

        return {
            x: (localX - currentViewport.x) / currentViewport.k,
            y: (localY - currentViewport.y) / currentViewport.k,
        };
    }, []);

    const getCanvasCenter = useCallback(() => {
        const rect = containerRef.current?.getBoundingClientRect();
        return screenToCanvas((rect?.left || 0) + (rect?.width || size.width) / 2, (rect?.top || 0) + (rect?.height || size.height) / 2);
    }, [screenToCanvas, size.height, size.width]);

    const setConnecting = useCallback((next: ConnectionHandle | null) => {
        connectingParamsRef.current = next;
        setConnectingParams(next);
        if (!next) {
            connectionTargetNodeIdRef.current = null;
            setConnectionTargetNodeId(null);
        }
    }, []);

    const keepNodeToolbar = useCallback(
        (nodeId: string) => {
            if (nodeDraggingRef.current || nodeImageSettingsOpen || !selectedNodeIdsRef.current.has(nodeId)) return;
            setToolbarNodeId(nodeId);
        },
        [nodeImageSettingsOpen],
    );

    const hideNodeToolbar = useCallback(() => {}, []);

    const connectNodes = useCallback(
        (current: ConnectionHandle, targetNodeId: string) => {
            if (current.nodeId === targetNodeId || workflowByMemberRef.current.get(current.nodeId)?.locked || workflowByMemberRef.current.get(targetNodeId)?.locked) return;

            const connection = normalizeConnection(current.nodeId, targetNodeId, nodesRef.current, current.handleType);
            if (!connection) {
                message.warning(t("canvas.projectPage.configConnection"));
                return;
            }
            const { fromNodeId, toNodeId } = connection;
            const exists = connectionsRef.current.some((conn) => conn.fromNodeId === fromNodeId && conn.toNodeId === toNodeId);
            if (!exists) {
                setConnections((prev) => [...prev, { id: `conn-${Date.now()}`, fromNodeId, toNodeId }]);
            }
            setContextMenu(null);
        },
        [message, t],
    );

    const createConnectedNode = useCallback(
        (type: CanvasNodeType.Image | CanvasNodeType.Text | CanvasNodeType.Config | CanvasNodeType.Video | CanvasNodeType.Audio, pending: PendingConnectionCreate) => {
            const metadata = type === CanvasNodeType.Config ? rememberedConfigMetadata(nodesRef.current, effectiveConfig) : undefined;
            const newNode = createCanvasNode(type, pending.position, metadata);
            const connection = normalizeConnection(pending.connection.nodeId, newNode.id, [...nodesRef.current, newNode], pending.connection.handleType);
            if (!connection) {
                message.warning(t("canvas.projectPage.configConnection"));
                return;
            }
            setNodes((prev) => [...prev, newNode]);
            setConnections((prev) => [...prev, { id: nanoid(), ...connection }]);
            setSelectedNodeIds(new Set([newNode.id]));
            setSelectedConnectionId(null);
            if (type !== CanvasNodeType.Text && type !== CanvasNodeType.Audio) setDialogNodeId(newNode.id);
            setPendingConnectionCreate(null);
            setConnecting(null);
        },
        [effectiveConfig, message, setConnecting, t],
    );

    const cancelPendingConnectionCreate = useCallback(() => {
        setPendingConnectionCreate(null);
        setConnecting(null);
    }, [setConnecting]);

    const getConnectionDropTarget = useCallback(
        (clientX: number, clientY: number, current: ConnectionHandle): ConnectionDropTarget => {
            const world = screenToCanvas(clientX, clientY);
            const scale = Math.max(viewportRef.current.k, 0.05);
            const padding = CONNECTION_NODE_HIT_PADDING / scale;
            const handleRadius = CONNECTION_HANDLE_HIT_RADIUS / scale;
            let isNearNode = false;
            let bestNodeId: string | null = null;
            let bestPriority = Number.POSITIVE_INFINITY;

            [...nodesRef.current]
                .filter((node) => !isHiddenBatchChild(node, nodesRef.current))
                .reverse()
                .forEach((node) => {
                    const anchor = getConnectionTargetAnchor(node, current);
                    const dx = world.x - anchor.x;
                    const dy = world.y - anchor.y;
                    const hitsHandle = dx * dx + dy * dy <= handleRadius * handleRadius;
                    const hitsInside = world.x >= node.position.x && world.x <= node.position.x + node.width && world.y >= node.position.y && world.y <= node.position.y + node.height;
                    const hitsExpanded = world.x >= node.position.x - padding && world.x <= node.position.x + node.width + padding && world.y >= node.position.y - padding && world.y <= node.position.y + node.height + padding;

                    if (!hitsHandle && !hitsInside && !hitsExpanded) return;
                    isNearNode = true;
                    if (node.id === current.nodeId || workflowByMemberRef.current.get(node.id)?.locked || !normalizeConnection(current.nodeId, node.id, nodesRef.current, current.handleType)) return;

                    const priority = hitsInside ? 0 : hitsHandle ? 1 : 2;
                    if (priority < bestPriority) {
                        bestNodeId = node.id;
                        bestPriority = priority;
                    }
                });

            return { nodeId: bestNodeId, isNearNode };
        },
        [screenToCanvas],
    );

    const nodeById = useMemo(() => indexCanvasNodes(nodes), [nodes]);
    // Position-only updates do not change generation inputs or resource ordering.
    const generationNodesRef = useRef(nodes);
    if (!sameGenerationNodes(generationNodesRef.current, nodes)) generationNodesRef.current = nodes;
    const generationNodes = generationNodesRef.current;

    const visibleNodes = useMemo(() => {
        const padding = 280;
        const rect = containerRef.current?.getBoundingClientRect();
        const width = rect?.width || size.width;
        const height = rect?.height || size.height;
        const viewLeft = -viewport.x / viewport.k - padding;
        const viewTop = -viewport.y / viewport.k - padding;
        const viewRight = viewLeft + width / viewport.k + padding * 2;
        const viewBottom = viewTop + height / viewport.k + padding * 2;

        return nodes.filter((node) => !isHiddenBatchChild(node, nodes, collapsingBatchIds, nodeById) && node.position.x + node.width > viewLeft && node.position.x < viewRight && node.position.y + node.height > viewTop && node.position.y < viewBottom);
    }, [collapsingBatchIds, nodeById, nodes, size.height, size.width, viewport.k, viewport.x, viewport.y]);

    // The toolbar follows a single selected node selected by click, creation, marquee, or keyboard.
    // It stays hidden for multi-selection and while isNodeDragging is true.
    const hasMultipleSelectedNodes = selectedNodeIds.size > 1;
    const singleSelectedNodeId = selectedNodeIds.size === 1 ? Array.from(selectedNodeIds)[0] : null;
    const toolbarNode = hasMultipleSelectedNodes ? null : (toolbarNodeId && selectedNodeIds.has(toolbarNodeId) ? nodeById.get(toolbarNodeId) || null : null) || (singleSelectedNodeId ? nodeById.get(singleSelectedNodeId) || null : null);
    const infoNode = infoNodeId ? nodeById.get(infoNodeId) || null : null;
    const cropNode = cropNodeId ? nodeById.get(cropNodeId) || null : null;
    const maskEditNode = maskEditNodeId ? nodeById.get(maskEditNodeId) || null : null;
    const splitNode = splitNodeId ? nodeById.get(splitNodeId) || null : null;
    const upscaleNode = upscaleNodeId ? nodeById.get(upscaleNodeId) || null : null;
    const superResolveNode = superResolveNodeId ? nodeById.get(superResolveNodeId) || null : null;
    const angleNode = angleNodeId ? nodeById.get(angleNodeId) || null : null;
    const previewNode = previewNodeId ? nodeById.get(previewNodeId) || null : null;
    const selectedMediaNodes = useMemo(() => nodes.filter((node) => selectedNodeIds.has(node.id) && (node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Video)), [nodes, selectedNodeIds]);
    const activeNodeId = hasMultipleSelectedNodes ? null : hoveredNodeId || (selectedNodeIds.size === 1 ? Array.from(selectedNodeIds)[0] : null);
    const batchChildCountById = useMemo(() => {
        const map = new Map<string, number>();
        nodes.forEach((node) => {
            if (node.metadata?.isBatchRoot) map.set(node.id, node.metadata.batchChildIds?.length || 0);
        });
        return map;
    }, [nodes]);
    const groupChildCountById = useMemo(() => {
        const map = new Map<string, number>();
        nodes.forEach((node) => {
            const groupId = node.metadata?.groupId;
            if (groupId) map.set(groupId, (map.get(groupId) || 0) + 1);
        });
        return map;
    }, [nodes]);
    const batchMotionById = useMemo(() => {
        const map = new Map<string, { x: number; y: number; index: number }>();
        nodes.forEach((node) => {
            const rootId = node.metadata?.batchRootId;
            if (!rootId) return;
            const root = nodeById.get(rootId);
            const index = root?.metadata?.batchChildIds?.indexOf(node.id) ?? 0;
            const stackX = root ? root.position.x + 34 + index * 14 : node.position.x;
            const stackY = root ? root.position.y + 14 + index * 8 : node.position.y;
            map.set(node.id, { x: stackX - node.position.x, y: stackY - node.position.y, index: Math.max(index, 0) });
        });
        return map;
    }, [nodeById, nodes]);
    const relatedHighlight = useMemo(() => {
        const nodeIds = new Set<string>();
        const connectionIds = new Set<string>();

        if (!activeNodeId) return { nodeIds, connectionIds };

        nodeIds.add(activeNodeId);
        connections.forEach((connection) => {
            if (connection.fromNodeId !== activeNodeId && connection.toNodeId !== activeNodeId) return;
            connectionIds.add(connection.id);
            nodeIds.add(connection.fromNodeId);
            nodeIds.add(connection.toNodeId);
        });

        return { nodeIds, connectionIds };
    }, [activeNodeId, connections]);

    const visibleConnections = useMemo(() => {
        const padding = 280;
        const view = {
            left: -viewport.x / viewport.k - padding,
            top: -viewport.y / viewport.k - padding,
            right: (size.width - viewport.x) / viewport.k + padding,
            bottom: (size.height - viewport.y) / viewport.k + padding,
        };
        return connections.filter((connection) => {
            const from = nodeById.get(connection.fromNodeId);
            const to = nodeById.get(connection.toNodeId);
            if (!from || !to || isHiddenBatchConnectionEndpoint(from, nodes, nodeById) || isHiddenBatchConnectionEndpoint(to, nodes, nodeById)) return false;
            return connection.id === selectedConnectionId || relatedHighlight.connectionIds.has(connection.id) || connectionIntersectsView(from, to, view);
        });
    }, [connections, nodeById, nodes, relatedHighlight.connectionIds, selectedConnectionId, size, viewport]);

    const configInputsById = useMemo(() => {
        const map = new Map<string, NodeGenerationInput[]>();
        generationNodes.forEach((node) => {
            if (node.type !== CanvasNodeType.Config && node.type !== CanvasNodeType.Group) return;
            map.set(node.id, buildNodeGenerationInputs(node.id, generationNodes, connections));
        });
        return map;
    }, [connections, generationNodes]);
    const generationGroupsById = useMemo(() => {
        const map = new Map<string, NodeGenerationGroup[]>();
        generationNodes.forEach((node) => {
            if (node.type === CanvasNodeType.Config || node.type === CanvasNodeType.Group) map.set(node.id, buildNodeGenerationGroups(node.id, generationNodes, connections));
        });
        return map;
    }, [connections, generationNodes]);
    const mentionReferencesByNodeId = useMemo(() => {
        const map = new Map<string, ReturnType<typeof buildNodeMentionReferences>>();
        generationNodes.forEach((node) => map.set(node.id, buildNodeMentionReferences(node, generationNodes, connections)));
        return map;
    }, [connections, generationNodes]);
    const { applyAgentOps } = useAgentBridge({
        isNodeDragging,
        projectId,
        title: currentProject?.title,
        nodes,
        connections,
        selectedNodeIds,
        viewport,
        nodesRef,
        connectionsRef,
        selectedNodeIdsRef,
        viewportRef,
        generateNodeRef,
        setNodes,
        setConnections,
        setSelectedNodeIds,
        setSelectedConnectionId,
        setViewport,
        setContextMenu,
    });

    const { pluginHost, renderPluginPanel, buildNodeToolbarItems } = usePluginHost({
        effectiveConfig,
        isAiConfigReady,
        openConfigDialog,
        theme,
        nodesRef,
        connectionsRef,
        viewportRef,
        setNodes,
        setDialogNodeId,
        applyAgentOps,
    });
    const createNode = useCallback(
        (type: CanvasNodeTypeId, position?: Position) => {
            const targetPosition = position || getCanvasCenter();
            const configMetadata = type === CanvasNodeType.Config ? rememberedConfigMetadata(nodesRef.current, effectiveConfig) : undefined;
            const newNode = createCanvasNode(type, targetPosition, configMetadata);
            if (type === CanvasNodeType.Group) {
                const usedNumbers = new Set(
                    nodesRef.current
                        .filter((node) => node.type === CanvasNodeType.Group)
                        .map((node) => Number(node.title.match(/(\d+)\s*$/)?.[1]))
                        .filter((value) => Number.isInteger(value) && value > 0),
                );
                let index = 1;
                while (usedNumbers.has(index)) index += 1;
                newNode.title = t("canvas.elementGroup.groupLabel", { index });
            }

            setNodes((prev) => [...prev, newNode]);
            setSelectedNodeIds(new Set([newNode.id]));
            setSelectedConnectionId(null);
            const definition = getNodeDefinition(type);
            // Display-only plugin nodes with hidePanel do not open a panel; custom Panels require autoOpenPanel on creation.
            // Plugin nodes declaring useBuiltinPanel open the built-in generation panel on creation, like image nodes.
            // Built-in image, video, and config nodes retain their existing open-on-create behavior.
            const wantsPanel = definition?.hidePanel ? false : definition?.Panel ? Boolean(definition.autoOpenPanel) : definition?.useBuiltinPanel ? true : isBuiltinType(type) && type !== CanvasNodeType.Text && type !== CanvasNodeType.Audio;
            if (wantsPanel) setDialogNodeId(newNode.id);
        },
        [effectiveConfig, getCanvasCenter, t],
    );

    const deleteNodes = useCallback(
        (ids: Set<string>) => {
            if (!ids.size) return;
            const allIds = new Set([...ids].filter((id) => !workflowByMemberRef.current.get(id)?.locked));
            nodesRef.current.forEach((node) => {
                if (allIds.has(node.id)) node.metadata?.batchChildIds?.forEach((childId) => { if (!workflowByMemberRef.current.get(childId)?.locked) allIds.add(childId); });
            });
            if (!allIds.size) return;
            setWorkflowGroups((current) => current.map((group) => ({ ...group, nodeIds: group.nodeIds.filter((id) => !allIds.has(id)) })).filter((group) => group.nodeIds.length));
            setNodes((prev) => {
                const next = prev.filter((node) => !allIds.has(node.id));
                return layoutAllElementGroups(
                    syncElementGroupOrders(
                        next.map((node) => {
                            const groupId = node.metadata?.groupId;
                            if (groupId && allIds.has(groupId)) return { ...node, metadata: { ...node.metadata, groupId: undefined } };
                            const childIds = node.metadata?.batchChildIds?.filter((childId) => !allIds.has(childId));
                            if (!node.metadata?.isBatchRoot || childIds?.length === node.metadata.batchChildIds?.length) return node;
                            return {
                                ...node,
                                metadata: {
                                    ...node.metadata,
                                    batchChildIds: childIds,
                                },
                            };
                        }),
                    ),
                );
            });
            setConnections((prev) => prev.filter((conn) => !allIds.has(conn.fromNodeId) && !allIds.has(conn.toNodeId)));
            setSelectedNodeIds(new Set());
            setSelectedConnectionId(null);
            setHoveredNodeId((current) => (current && allIds.has(current) ? null : current));
            setToolbarNodeId((current) => (current && allIds.has(current) ? null : current));
            setDialogNodeId((current) => (current && allIds.has(current) ? null : current));
            setEditingNodeId((current) => (current && allIds.has(current) ? null : current));
            setInfoNodeId((current) => (current && allIds.has(current) ? null : current));
            setCropNodeId((current) => (current && allIds.has(current) ? null : current));
            setMaskEditNodeId((current) => (current && allIds.has(current) ? null : current));
            setAngleNodeId((current) => (current && allIds.has(current) ? null : current));
            setPreviewNodeId((current) => (current && allIds.has(current) ? null : current));
            setContextMenu((current) => (current?.type === "node" && allIds.has(current.nodeId) ? null : current));
            cleanupCanvasFiles({ projectId, nodes: nodesRef.current.filter((node) => !allIds.has(node.id)), chatSessions });
        },
        [chatSessions, cleanupCanvasFiles, projectId],
    );

    const deleteConnection = useCallback((connectionId: string) => {
        const edge = connectionsRef.current.find((connection) => connection.id === connectionId);
        if (edge && [edge.fromNodeId, edge.toNodeId].some((id) => workflowByMemberRef.current.get(id)?.locked)) return;
        setConnections((prev) => prev.filter((conn) => conn.id !== connectionId));
        setSelectedConnectionId((current) => (current === connectionId ? null : current));
        setContextMenu((current) => (current?.type === "connection" && current.connectionId === connectionId ? null : current));
    }, []);

    const deselectCanvas = useCallback(() => {
        cancelPendingConnectionCreate();
        setSelectedWorkflowId(null);
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(null);
        setContextMenu(null);
        setSelectionBox(null);
        setHoveredNodeId(null);
        setToolbarNodeId(null);
        setDialogNodeId(null);
        setEditingNodeId(null);
    }, [cancelPendingConnectionCreate]);

    const clearCanvas = useCallback(() => {
        setNodes([]);
        setConnections([]);
        setWorkflowGroups([]);
        setInfoNodeId(null);
        setCropNodeId(null);
        setMaskEditNodeId(null);
        setAngleNodeId(null);
        setPreviewNodeId(null);
        deselectCanvas();
        setClearConfirmOpen(false);
        cleanupCanvasFiles({ projectId, nodes: [], chatSessions: [] });
    }, [cleanupCanvasFiles, deselectCanvas, projectId]);

    const duplicateWorkflowGroup = useCallback((group: WorkflowGroup) => {
        const copy = copyWorkflowGroup(group, nodesRef.current, connectionsRef.current, workflowsRef.current, t("canvas.workflow.copyTitle", { title: group.title }));
        deselectCanvas();
        setNodes((current) => [...current, ...copy.nodes]);
        setConnections((current) => [...current, ...copy.connections]);
        setWorkflowGroups((current) => [...current, copy.group]);
        setSelectedWorkflowId(copy.group.id);
        const { x, y, width, height } = copy.group;
        const k = Math.max(0.05, Math.min(viewportRef.current.k, size.width * 0.85 / width, size.height * 0.75 / height));
        setViewport({ k, x: size.width / 2 - (x + width / 2) * k, y: size.height / 2 - (y + height / 2) * k });
    }, [deselectCanvas, setNodes, size.height, size.width, t]);

    const duplicateNode = useCallback((nodeId: string) => {
        const source = nodesRef.current.find((node) => node.id === nodeId);
        if (!source) return;

        const id = `${source.type}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const next: CanvasNodeData = {
            ...source,
            id,
            title: `${source.title} Copy`,
            position: { x: source.position.x + 36, y: source.position.y + 36 },
        };

        setNodes((prev) => [...prev, next]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        setDialogNodeId(id);
    }, []);

    const duplicateSelectedMedia = useCallback(() => {
        if (selectedMediaNodes.length < 2) return;
        const selectedIds = new Set(selectedMediaNodes.map((node) => node.id));
        const idMap = new Map(selectedMediaNodes.map((node, index) => [node.id, `${node.type}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`]));
        const copies = selectedMediaNodes.map((node) => ({
            ...node,
            id: idMap.get(node.id)!,
            title: `${node.title} ${t("canvas.controls.duplicate")}`,
            position: { x: node.position.x + 36, y: node.position.y + 36 },
            metadata: node.metadata
                ? {
                      ...node.metadata,
                      groupId: node.metadata.groupId,
                      isBatchRoot: undefined,
                      batchRootId: undefined,
                      batchChildIds: undefined,
                      primaryImageId: undefined,
                      imageBatchExpanded: undefined,
                  }
                : undefined,
        }));
        const copiedConnections = connectionsRef.current.flatMap((connection, index) => {
            if (!selectedIds.has(connection.fromNodeId) || !selectedIds.has(connection.toNodeId)) return [];
            return [
                {
                    ...connection,
                    id: `conn-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
                    fromNodeId: idMap.get(connection.fromNodeId)!,
                    toNodeId: idMap.get(connection.toNodeId)!,
                },
            ];
        });

        setNodes((current) => [...current, ...copies]);
        if (copiedConnections.length) setConnections((current) => [...current, ...copiedConnections]);
        setSelectedNodeIds(new Set(copies.map((node) => node.id)));
        setSelectedConnectionId(null);
        setToolbarNodeId(null);
        message.success(t("canvas.multiSelection.copied", { count: copies.length }));
    }, [message, selectedMediaNodes, t]);

    const downloadSelectedMedia = useCallback(async () => {
        if (selectedMediaDownloading) return;
        const downloadable = selectedMediaNodes.filter((node) => Boolean(node.metadata?.content));
        if (!downloadable.length) {
            message.warning(t("canvas.multiSelection.nothingToDownload"));
            return;
        }
        setSelectedMediaDownloading(true);
        const hide = message.loading(t("canvas.multiSelection.downloading"), 0);
        try {
            const saved = await exportCanvasNodes(downloadable, `${currentProject?.title || t("canvas.title")}-${t("canvas.multiSelection.archiveName")}`);
            if (saved) message.success(t("canvas.multiSelection.downloaded", { count: downloadable.length }));
        } catch (error) {
            console.error(error);
            message.error(t("canvas.multiSelection.downloadFailed"));
        } finally {
            hide();
            setSelectedMediaDownloading(false);
        }
    }, [currentProject?.title, message, selectedMediaDownloading, selectedMediaNodes, t]);

    const copySelectedNodes = useCallback(() => {
        const selectedIds = selectedNodeIdsRef.current;
        if (!selectedIds.size) return;

        const copiedNodes = nodesRef.current
            .filter((node) => selectedIds.has(node.id))
            .map((node) => ({
                ...node,
                position: { ...node.position },
                metadata: node.metadata ? { ...node.metadata } : undefined,
            }));

        if (!copiedNodes.length) return;

        clipboardRef.current = {
            nodes: copiedNodes,
            connections: connectionsRef.current.filter((connection) => selectedIds.has(connection.fromNodeId) && selectedIds.has(connection.toNodeId)).map((connection) => ({ ...connection })),
        };
    }, []);

    const pasteCopiedNodes = useCallback(() => {
        const clipboard = clipboardRef.current;
        if (!clipboard?.nodes.length) return false;

        const center = getCanvasCenter();
        const bounds = clipboard.nodes.reduce(
            (acc, node) => ({
                left: Math.min(acc.left, node.position.x),
                top: Math.min(acc.top, node.position.y),
                right: Math.max(acc.right, node.position.x + node.width),
                bottom: Math.max(acc.bottom, node.position.y + node.height),
            }),
            { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
        );
        const dx = center.x - (bounds.left + bounds.right) / 2;
        const dy = center.y - (bounds.top + bounds.bottom) / 2;
        const idMap = new Map<string, string>();
        const nextNodes = clipboard.nodes.map((node, index) => {
            const id = `${node.type}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`;
            idMap.set(node.id, id);
            return {
                ...node,
                id,
                title: node.title.endsWith(" Copy") ? node.title : `${node.title} Copy`,
                position: {
                    x: node.position.x + dx,
                    y: node.position.y + dy,
                },
                metadata: node.metadata ? { ...node.metadata } : undefined,
            };
        });

        const pastedNodes = nextNodes.map((node) => {
            const groupId = node.metadata?.groupId;
            const elementOrderIds = node.metadata?.elementOrderIds?.map((id) => idMap.get(id)).filter((id): id is string => Boolean(id));
            if (!groupId && !elementOrderIds) return node;
            return { ...node, metadata: { ...node.metadata, groupId: groupId ? idMap.get(groupId) : undefined, elementOrderIds } };
        });

        const nextConnections = clipboard.connections.flatMap((connection, index) => {
            const fromNodeId = idMap.get(connection.fromNodeId);
            const toNodeId = idMap.get(connection.toNodeId);
            if (!fromNodeId || !toNodeId) return [];
            return [
                {
                    ...connection,
                    id: `conn-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
                    fromNodeId,
                    toNodeId,
                },
            ];
        });

        setNodes((prev) => [...prev, ...pastedNodes]);
        setConnections((prev) => [...prev, ...nextConnections]);
        setSelectedNodeIds(new Set(pastedNodes.map((node) => node.id)));
        setSelectedConnectionId(null);
        setContextMenu(null);
        setDialogNodeId(pastedNodes[0]?.type === CanvasNodeType.Group ? null : pastedNodes[0]?.id || null);
        return true;
    }, [getCanvasCenter]);

    const resetViewport = useCallback(() => {
        setViewport({ x: size.width / 2, y: size.height / 2, k: 1 });
        setContextMenu(null);
    }, [size.height, size.width]);

    const focusNode = useCallback(
        (nodeId: string) => {
            const node = nodesRef.current.find((item) => item.id === nodeId);
            if (!node) return;
            const worldX = node.position.x + node.width / 2;
            const worldY = node.position.y + node.height / 2;
            const k = Math.min(Math.max(Math.min((size.width * 0.6) / node.width, (size.height * 0.6) / node.height), 0.05), 1.5);
            const target = { x: size.width / 2 - worldX * k, y: size.height / 2 - worldY * k, k };
            setSelectedNodeIds(new Set([nodeId]));
            setSelectedConnectionId(null);
            setContextMenu(null);

            if (focusAnimRef.current) cancelAnimationFrame(focusAnimRef.current);
            const start = { ...viewportRef.current };
            const duration = 450;
            const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
            let startTime: number | null = null;
            const step = (now: number) => {
                if (startTime === null) startTime = now;
                const progress = Math.min((now - startTime) / duration, 1);
                const t = easeOutCubic(progress);
                setViewport({ x: start.x + (target.x - start.x) * t, y: start.y + (target.y - start.y) * t, k: start.k + (target.k - start.k) * t });
                focusAnimRef.current = progress < 1 ? requestAnimationFrame(step) : null;
            };
            focusAnimRef.current = requestAnimationFrame(step);
        },
        [size.height, size.width],
    );

    useEffect(() => () => void (focusAnimRef.current && cancelAnimationFrame(focusAnimRef.current)), []);

    const setZoomScale = useCallback(
        (scale: number) => {
            const nextScale = Math.min(Math.max(scale, 0.05), 5);
            setViewport((prev) => ({
                x: size.width / 2 - ((size.width / 2 - prev.x) / prev.k) * nextScale,
                y: size.height / 2 - ((size.height / 2 - prev.y) / prev.k) * nextScale,
                k: nextScale,
            }));
            setContextMenu(null);
        },
        [size.height, size.width],
    );

    const autoArrangeCanvas = useCallback(() => {
        if (!selectedNodeIdsRef.current.size) {
            message.info(t("canvas.autoArrange.selectFirst"));
            return;
        }
        const result = autoArrangeCanvasNodes(nodesRef.current, connectionsRef.current, selectedNodeIdsRef.current);
        if (!result) {
            message.info(t("canvas.autoArrange.needConnectedNodes"));
            return;
        }
        setNodes(() => result.nodes);
        setContextMenu(null);
        message.success(t("canvas.autoArrange.done", { count: result.atomCount }));
    }, [message, t]);

    const applyHistory = useCallback((entry: CanvasHistoryEntry) => {
        if (historyCommitTimerRef.current) {
            clearTimeout(historyCommitTimerRef.current);
            historyCommitTimerRef.current = null;
        }
        applyingHistoryRef.current = true;
        setNodes(entry.nodes);
        setConnections(entry.connections);
        setWorkflowGroups(entry.workflowGroups);
        setSelectedWorkflowId(null);
        setChatSessions(entry.chatSessions);
        setActiveChatId(entry.activeChatId);
        setBackgroundMode(entry.backgroundMode);
        setShowImageInfo(entry.showImageInfo);
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(null);
        setContextMenu(null);
        setTimeout(() => {
            lastHistoryRef.current = entry;
            applyingHistoryRef.current = false;
            setHistoryState({ canUndo: historyRef.current.past.length > 0, canRedo: historyRef.current.future.length > 0 });
        });
    }, []);

    const undoCanvas = useCallback(() => {
        const previous = historyRef.current.past.pop();
        const current = lastHistoryRef.current;
        if (!previous || !current) return;
        historyRef.current.future.push(current);
        applyHistory(previous);
    }, [applyHistory]);

    const redoCanvas = useCallback(() => {
        const next = historyRef.current.future.pop();
        const current = lastHistoryRef.current;
        if (!next || !current) return;
        historyRef.current.past.push(current);
        applyHistory(next);
    }, [applyHistory]);

    const createAndOpenProject = useCallback(() => {
        const id = createProject(t("canvas.defaultTitle", { count: useCanvasStore.getState().projects.length + 1 }), currentProject?.folderId);
        navigate(`/canvas/${id}`);
    }, [createProject, currentProject?.folderId, navigate, t]);

    const deleteCurrentProject = useCallback(() => {
        modal.confirm({
            title: "确定删除当前画布？",
            content: "画布将移入回收站，可在回收站选择路径恢复。",
            okText: "移入回收站",
            cancelText: "取消",
            okButtonProps: { danger: true },
            onOk: () => {
                deleteProjects([projectId]);
                navigate(currentProject?.folderId ? `/canvas?folder=${encodeURIComponent(currentProject.folderId)}` : "/canvas");
            },
        });
    }, [modal, currentProject?.folderId, deleteProjects, navigate, projectId]);

    const exportCurrentProject = useCallback(async () => {
        const project = useCanvasStore.getState().projects.find((item) => item.id === projectId);
        if (!project) return message.error(t("canvas.projectPage.notFound"));
        showCanvasExportProgress({ stage: "media", completed: 0, total: 0, percent: 0 });
        try {
            const saved = await exportCanvasProjects([project], project.title || t("canvas.title"), showCanvasExportProgress);
            if (saved) message.success(t("canvas.projectPage.exported"));
        } catch (error) {
            console.error(error);
            message.error(t("canvas.sidePanel.exportFailed"));
        } finally {
            closeCanvasExportProgress();
        }
    }, [message, projectId, t]);

    const handleCanvasMouseDown = useCallback(
        (event: ReactPointerEvent<HTMLDivElement>) => {
            setContextMenu(null);
            setNodeCreatePosition(null);
            if (pendingConnectionCreateRef.current) cancelPendingConnectionCreate();
            if (event.button !== 0) return;
            const workflowId = (event.target as Element).closest<HTMLElement>("[data-workflow-group-id]")?.dataset.workflowGroupId;
            setSelectedWorkflowId(workflowId && !event.ctrlKey && !event.metaKey ? workflowId : null);
            const group = workflowId ? workflowsRef.current.find((item) => item.id === workflowId) : undefined;
            if (group && !event.ctrlKey && !event.metaKey) {
                const ids = new Set(group.nodeIds);
                workflowDragRef.current = { group, x: event.clientX, y: event.clientY, nodes: new Map(nodesRef.current.filter((node) => ids.has(node.id)).map((node) => [node.id, node.position])) };
                setDialogNodeId(null);
                setToolbarNodeId(null);
                setHoveredNodeId(null);
            }

            if (!event.ctrlKey && !event.metaKey) {
                setSelectionBox(null);
                setSelectedNodeIds(new Set());
                setSelectedConnectionId(null);
                return;
            }

            const world = screenToCanvas(event.clientX, event.clientY);
            const nextSelectionBox = {
                startWorldX: world.x,
                startWorldY: world.y,
                currentWorldX: world.x,
                currentWorldY: world.y,
                additive: event.shiftKey,
                initialSelectedNodeIds: event.shiftKey ? Array.from(selectedNodeIdsRef.current) : [],
            };
            selectionBoxRef.current = nextSelectionBox;
            setSelectionBox(nextSelectionBox);
            if (!event.shiftKey) {
                setSelectedNodeIds(new Set());
            }

            setSelectedConnectionId(null);
        },
        [cancelPendingConnectionCreate, screenToCanvas],
    );

    // Selection-only logic shared by the bubbling drag entry point and outer capture handler.
    // Returns the single target ID after the click, or null for multi-selection or deselection, to sync the toolbar.
    const selectNodeByEvent = useCallback((event: Pick<ReactMouseEvent, "shiftKey" | "metaKey" | "ctrlKey">, nodeId: string) => {
        setSelectedWorkflowId(null);
        const nextSelected = new Set(selectedNodeIdsRef.current);
        if (event.shiftKey || event.metaKey || event.ctrlKey) {
            if (nextSelected.has(nodeId)) nextSelected.delete(nodeId);
            else nextSelected.add(nodeId);
        } else if (!nextSelected.has(nodeId)) {
            nextSelected.clear();
            nextSelected.add(nodeId);
        }
        setSelectedNodeIds(nextSelected);
        const soloId = nextSelected.size === 1 && nextSelected.has(nodeId) ? nodeId : null;
        setToolbarNodeId(soloId);
        return { nextSelected, soloId };
    }, []);

    // Capture-phase selection lets any inner element, including textarea or iframe, select the node and show its toolbar.
    // It only selects; body onMouseDown still starts dragging, so text selection inside editors does not drag the node.
    // Cache the capture result for the following bubbling drag handler to avoid applying shift-selection twice.
    const pendingSelectionRef = useRef<Set<string> | null>(null);
    const handleNodeSelectCapture = useCallback(
        (event: ReactMouseEvent, nodeId: string) => {
            if (event.button !== 0) return;
            setContextMenu(null);
            setHoveredNodeId(null);
            setSelectedConnectionId(null);
            const { nextSelected } = selectNodeByEvent(event, nodeId);
            pendingSelectionRef.current = nextSelected;
        },
        [selectNodeByEvent],
    );

    const handleNodeMouseDown = useCallback((event: ReactMouseEvent, nodeId: string) => {
        event.stopPropagation();
        // Capture already selected the node; this only starts dragging, with a fallback selection if capture did not run.
        const currentNodes = nodesRef.current;
        const nextSelected = pendingSelectionRef.current ?? selectNodeByEvent(event, nodeId).nextSelected;
        pendingSelectionRef.current = null;
        const dragIds = new Set(nextSelected);
        currentNodes.forEach((node) => {
            if (!nextSelected.has(node.id)) return;
            node.metadata?.batchChildIds?.forEach((childId) => dragIds.add(childId));
            if (node.type === CanvasNodeType.Group) {
                currentNodes.forEach((child) => {
                    if (child.metadata?.groupId === node.id) dragIds.add(child.id);
                });
            }
        });
        for (const id of dragIds) if (workflowByMemberRef.current.get(id)?.locked) dragIds.delete(id);
        dragRef.current = {
            isDraggingNode: true,
            hasMoved: false,
            startX: event.clientX,
            startY: event.clientY,
            initialSelectedNodes: getWorkflowDragOrigins(currentNodes, dragIds, workflowByMemberRef.current),
            movedIds: dragIds,
        };
        historyPausedRef.current = true;
        nodeDraggingRef.current = true;
        setIsNodeDragging(true);
    }, []);

    const finishNodeDrag = useCallback(
        (clientX?: number, clientY?: number) => {
            if (rafRef.current) {
                cancelAnimationFrame(rafRef.current);
                rafRef.current = null;
            }
            if (!dragRef.current.isDraggingNode) return;

            // Dragging a group also carries its children, so initialSelectedNodes may contain many entries even for
            // a single click. Use the actual selection to distinguish click-to-open from a multi-selection drag.
            const clickedNodeId = selectedNodeIdsRef.current.size === 1 ? Array.from(selectedNodeIdsRef.current)[0] : undefined;
            const wasClick = !dragRef.current.hasMoved && Boolean(clickedNodeId);
            const currentViewport = viewportRef.current;
            const dx = clientX == null ? 0 : (clientX - dragRef.current.startX) / currentViewport.k;
            const dy = clientY == null ? 0 : (clientY - dragRef.current.startY) / currentViewport.k;
            const initialPositions = dragRef.current.initialSelectedNodes;

            historyPausedRef.current = false;
            nodeDraggingRef.current = false;
            setIsNodeDragging(false);
            setDropTargetGroupId(null);
            if (dragRef.current.hasMoved && clientX != null && clientY != null) {
                const movedIds = dragRef.current.movedIds;
                setNodes((prev) => {
                    const moved = moveWorkflowDragNodes(prev, initialPositions, dx, dy);
                    const movedContainsGroup = moved.some((node) => movedIds.has(node.id) && node.type === CanvasNodeType.Group);
                    if (movedContainsGroup) return [...movedIds].some((id) => workflowByMemberRef.current.has(id)) ? moved : layoutAllElementGroups(moved);
                    const targetGroup = findGroupAtPosition(screenToCanvas(clientX, clientY), movedIds, moved);
                    if (targetGroup && [...movedIds].every((id) => workflowByMemberRef.current.get(id)?.id === workflowByMemberRef.current.get(targetGroup.id)?.id) && !workflowByMemberRef.current.get(targetGroup.id)?.locked) return layoutAllElementGroups(syncElementGroupOrders(snapNodesIntoGroup(movedIds, moved, targetGroup)));
                    return layoutAllElementGroups(
                        syncElementGroupOrders(
                            moved.map((node) => {
                                if (!movedIds.has(node.id) || node.type === CanvasNodeType.Group) return node;
                                if (!node.metadata?.groupId) return node;
                                return { ...node, metadata: { ...node.metadata, groupId: undefined } };
                            }),
                        ),
                    );
                });
            }

            dragRef.current.isDraggingNode = false;
            dragRef.current.hasMoved = false;
            dragRef.current.initialSelectedNodes = new Map();
            dragRef.current.movedIds = new Set();
            if (wasClick && clickedNodeId) {
                const clickedNode = nodesRef.current.find((node) => node.id === clickedNodeId);
                const clickedDefinition = clickedNode ? getNodeDefinition(clickedNode.type) : undefined;
                if (clickedNode?.type === CanvasNodeType.Text) {
                    setDialogNodeId((current) => (current === clickedNodeId ? current : null));
                } else if (clickedDefinition?.hidePanel) {
                    // Clicking a display-only plugin node selects it without opening a lower panel.
                    setDialogNodeId((current) => (current === clickedNodeId ? current : null));
                } else {
                    setDialogNodeId(clickedNodeId);
                }
            }
        },
        [screenToCanvas],
    );

    const handleGlobalMouseMove = useCallback(
        (event: MouseEvent) => {
            const currentViewport = viewportRef.current;

            if (dragRef.current.isDraggingNode) {
                const dx = (event.clientX - dragRef.current.startX) / currentViewport.k;
                const dy = (event.clientY - dragRef.current.startY) / currentViewport.k;
                const initialPositions = dragRef.current.initialSelectedNodes;
                if (Math.abs(event.clientX - dragRef.current.startX) > 3 || Math.abs(event.clientY - dragRef.current.startY) > 3) {
                    dragRef.current.hasMoved = true;
                }

                const movedIds = dragRef.current.movedIds;
                if (rafRef.current) cancelAnimationFrame(rafRef.current);
                rafRef.current = requestAnimationFrame(() => {
                    setDropTargetGroupId(findGroupAtPosition(screenToCanvas(event.clientX, event.clientY), movedIds, nodesRef.current)?.id || null);
                    setNodes((prev) => moveWorkflowDragNodes(prev, initialPositions, dx, dy));
                    rafRef.current = null;
                });
                return;
            }

            if (connectingParamsRef.current && !pendingConnectionCreateRef.current) {
                const dropTarget = getConnectionDropTarget(event.clientX, event.clientY, connectingParamsRef.current);
                connectionTargetNodeIdRef.current = dropTarget.nodeId;
                setConnectionTargetNodeId(dropTarget.nodeId);
                setMouseWorld(screenToCanvas(event.clientX, event.clientY));
            }
        },
        [finishNodeDrag, getConnectionDropTarget, screenToCanvas],
    );

    const handleGlobalPointerMove = useCallback(
        (event: PointerEvent) => {
            const workflowDrag = workflowDragRef.current;
            if (workflowDrag) {
                const { group, nodes: positions } = workflowDrag;
                const dx = (event.clientX - workflowDrag.x) / viewportRef.current.k;
                const dy = (event.clientY - workflowDrag.y) / viewportRef.current.k;
                if (!historyPausedRef.current && Math.hypot(event.clientX - workflowDrag.x, event.clientY - workflowDrag.y) < 3) return;
                historyPausedRef.current = true;
                setIsNodeDragging(true);
                setWorkflowGroups((current) => current.map((item) => item.id === group.id ? { ...item, x: group.x + dx, y: group.y + dy } : item));
                setNodesState((current) => current.map((node) => {
                    const initial = positions.get(node.id);
                    return initial ? { ...node, position: { x: initial.x + dx, y: initial.y + dy } } : node;
                }));
                return;
            }
            const currentSelection = selectionBoxRef.current;
            if (!currentSelection) return;

            if (event.buttons === 0) {
                selectionBoxRef.current = null;
                setSelectionBox(null);
                return;
            }

            const world = screenToCanvas(event.clientX, event.clientY);
            const rectX = Math.min(currentSelection.startWorldX, world.x);
            const rectY = Math.min(currentSelection.startWorldY, world.y);
            const rectW = Math.abs(world.x - currentSelection.startWorldX);
            const rectH = Math.abs(world.y - currentSelection.startWorldY);
            const nextSelected = new Set<string>(currentSelection.additive ? currentSelection.initialSelectedNodeIds : []);

            nodesRef.current
                .filter((node) => !isHiddenBatchChild(node, nodesRef.current))
                .forEach((node) => {
                    const intersects = rectX < node.position.x + node.width && rectX + rectW > node.position.x && rectY < node.position.y + node.height && rectY + rectH > node.position.y;

                    if (intersects) nextSelected.add(node.id);
                });

            const nextSelectionBox = { ...currentSelection, currentWorldX: world.x, currentWorldY: world.y };
            selectionBoxRef.current = nextSelectionBox;
            setSelectionBox(nextSelectionBox);
            setSelectedNodeIds(nextSelected);
        },
        [screenToCanvas],
    );

    const handleGlobalMouseUp = useCallback(
        (event: MouseEvent) => {
            finishNodeDrag(event.clientX, event.clientY);

            selectionBoxRef.current = null;
            setSelectionBox(null);

            if (pendingConnectionCreateRef.current) return;

            const currentConnection = connectingParamsRef.current;
            if (currentConnection) {
                const dropTarget = getConnectionDropTarget(event.clientX, event.clientY, currentConnection);
                if (dropTarget.nodeId) {
                    connectNodes(currentConnection, dropTarget.nodeId);
                    setConnecting(null);
                } else if (dropTarget.isNearNode) {
                    setConnecting(null);
                } else {
                    setMouseWorld(screenToCanvas(event.clientX, event.clientY));
                    setPendingConnectionCreate({ connection: currentConnection, position: screenToCanvas(event.clientX, event.clientY) });
                }
            }
        },
        [connectNodes, finishNodeDrag, getConnectionDropTarget, screenToCanvas, setConnecting],
    );

    useEffect(() => {
        const finishWorkflowDrag = () => {
            if (!workflowDragRef.current) return;
            workflowDragRef.current = null;
            historyPausedRef.current = false;
            setIsNodeDragging(false);
        };
        const handlePointerUp = (event: PointerEvent) => { finishWorkflowDrag(); finishNodeDrag(event.clientX, event.clientY); };
        const cancelNodeDrag = () => { finishWorkflowDrag(); finishNodeDrag(); };
        window.addEventListener("mousemove", handleGlobalMouseMove);
        window.addEventListener("mouseup", handleGlobalMouseUp);
        window.addEventListener("pointerup", handlePointerUp);
        window.addEventListener("pointercancel", cancelNodeDrag);
        window.addEventListener("blur", cancelNodeDrag);
        window.addEventListener("pointermove", handleGlobalPointerMove);
        return () => {
            window.removeEventListener("mousemove", handleGlobalMouseMove);
            window.removeEventListener("mouseup", handleGlobalMouseUp);
            window.removeEventListener("pointerup", handlePointerUp);
            window.removeEventListener("pointercancel", cancelNodeDrag);
            window.removeEventListener("blur", cancelNodeDrag);
            window.removeEventListener("pointermove", handleGlobalPointerMove);
        };
    }, [finishNodeDrag, handleGlobalMouseMove, handleGlobalMouseUp, handleGlobalPointerMove]);

    const createImageFileNode = useCallback(async (file: File, position: Position) => {
        const image = await uploadImage(file);
        const size = fitNodeSize(image.width, image.height);
        const id = `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const newNode: CanvasNodeData = {
            id,
            type: CanvasNodeType.Image,
            title: file.name,
            position: { x: position.x - size.width / 2, y: position.y - size.height / 2 },
            width: size.width,
            height: size.height,
            metadata: imageMetadata(image),
        };

        setNodes((prev) => [...prev, newNode]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        setDialogNodeId(id);
    }, []);

    const createVideoFileNode = useCallback(async (file: File, position: Position) => {
        const video = await uploadMediaFile(file, "video");
        const size = fitNodeSize(video.width || 1280, video.height || 720, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
        const id = `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        setNodes((prev) => [
            ...prev,
            {
                id,
                type: CanvasNodeType.Video,
                title: file.name,
                position: { x: position.x - size.width / 2, y: position.y - size.height / 2 },
                width: size.width,
                height: size.height,
                metadata: videoMetadata(video),
            },
        ]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        setDialogNodeId(id);
    }, []);

    const createAudioFileNode = useCallback(async (file: File, position: Position) => {
        const audio = await uploadMediaFile(file, "audio");
        const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
        const id = `audio-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        setNodes((prev) => [
            ...prev,
            {
                id,
                type: CanvasNodeType.Audio,
                title: file.name,
                position: { x: position.x - spec.width / 2, y: position.y - spec.height / 2 },
                width: spec.width,
                height: spec.height,
                metadata: audioMetadata(audio),
            },
        ]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
    }, []);

    const appendNodesToElementGroup = useCallback(
        (groupId: string, addedNodes: CanvasNodeData[]) => {
            if (!addedNodes.length) return;
            const workflow = workflowByMemberRef.current.get(groupId);
            if (workflow?.locked) {
                message.info(t("canvas.workflow.unlockToAdd"));
                return;
            }
            if (workflow) {
                setWorkflowGroups((current) => current.map((group) => group.id === workflow.id ? { ...group, nodeIds: [...group.nodeIds, ...addedNodes.map((node) => node.id)] } : group));
            }
            setNodes((prev) => {
                const group = prev.find((node) => node.id === groupId && node.type === CanvasNodeType.Group);
                if (!group) return prev;
                const currentOrder = getElementGroupMembers(groupId, prev).map((node) => node.id);
                const withMembers = [...prev, ...addedNodes];
                const withOrder = withMembers.map((node) =>
                    node.id === groupId
                        ? {
                              ...node,
                              metadata: { ...node.metadata, elementOrderIds: [...currentOrder, ...addedNodes.map((item) => item.id)] },
                          }
                        : node,
                );
                const arranged = layoutElementGroupMembers(withOrder, groupId);
                return workflow ? constrainWorkflowNodes(arranged, [{ ...workflow, nodeIds: addedNodes.map((node) => node.id) }]) : arranged;
            });
            setSelectedNodeIds(new Set(addedNodes.map((node) => node.id)));
            setSelectedConnectionId(null);
            setDialogNodeId(groupId);
            message.success(t("canvas.elementGroup.filesAdded", { count: addedNodes.length }));
        },
        [message, t],
    );

    const addFilesToElementGroup = useCallback(
        async (files: File[], groupId: string) => {
            const group = nodesRef.current.find((node) => node.id === groupId && node.type === CanvasNodeType.Group);
            if (!group || !files.length) return;
            const center = { x: group.position.x + group.width / 2, y: group.position.y + group.height / 2 };
            const addedNodes = (
                await Promise.all(
                    files.map(async (file, index): Promise<CanvasNodeData | null> => {
                        try {
                            const suffix = `${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`;
                            if (file.type.startsWith("text/") || file.name.toLowerCase().endsWith(".txt")) {
                                const content = await file.text();
                                const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Text];
                                return {
                                    id: `text-${suffix}`,
                                    type: CanvasNodeType.Text,
                                    title: file.name || content.slice(0, 32) || t("canvas.nodeTypes.text"),
                                    position: { x: center.x - spec.width / 2, y: center.y - spec.height / 2 },
                                    width: spec.width,
                                    height: spec.height,
                                    metadata: { content, status: NODE_STATUS_SUCCESS, groupId },
                                };
                            }
                            if (isAudioFile(file)) {
                                const audio = await uploadMediaFile(file, "audio");
                                const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                                return {
                                    id: `audio-${suffix}`,
                                    type: CanvasNodeType.Audio,
                                    title: file.name,
                                    position: { x: center.x - spec.width / 2, y: center.y - spec.height / 2 },
                                    width: spec.width,
                                    height: spec.height,
                                    metadata: { ...audioMetadata(audio), groupId },
                                };
                            }
                            if (file.type.startsWith("video/")) {
                                const video = await uploadMediaFile(file, "video");
                                const size = fitNodeSize(video.width || 1280, video.height || 720, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                                return {
                                    id: `video-${suffix}`,
                                    type: CanvasNodeType.Video,
                                    title: file.name,
                                    position: { x: center.x - size.width / 2, y: center.y - size.height / 2 },
                                    width: size.width,
                                    height: size.height,
                                    metadata: { ...videoMetadata(video), groupId },
                                };
                            }
                            if (file.type.startsWith("image/")) {
                                const image = await uploadImage(file);
                                const size = fitNodeSize(image.width, image.height);
                                return {
                                    id: `image-${suffix}`,
                                    type: CanvasNodeType.Image,
                                    title: file.name,
                                    position: { x: center.x - size.width / 2, y: center.y - size.height / 2 },
                                    width: size.width,
                                    height: size.height,
                                    metadata: { ...imageMetadata(image), groupId },
                                };
                            }
                        } catch (error) {
                            console.error(error);
                        }
                        return null;
                    }),
                )
            ).filter((node): node is CanvasNodeData => Boolean(node));
            appendNodesToElementGroup(groupId, addedNodes);
            if (addedNodes.length !== files.length) message.error(t("canvas.elementGroup.filesAddFailed"));
        },
        [appendNodesToElementGroup, message, t],
    );

    const replaceNodeFile = useCallback(async (node: CanvasNodeData, file: File) => {
        if (node.type === CanvasNodeType.Text && file.type.startsWith("text/")) {
            const content = await file.text();
            setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, title: file.name || content.slice(0, 32) || item.title, metadata: { ...item.metadata, content, status: NODE_STATUS_SUCCESS, errorDetails: undefined } } : item)));
            return true;
        }
        if (node.type === CanvasNodeType.Image && file.type.startsWith("image/")) {
            const image = await uploadImage(file);
            setNodes((prev) =>
                prev.map((item) =>
                    item.id === node.id
                        ? {
                              ...item,
                              title: file.name,
                              metadata: { ...item.metadata, ...imageMetadata(image), errorDetails: undefined },
                          }
                        : item,
                ),
            );
            return true;
        }
        if (node.type === CanvasNodeType.Video && file.type.startsWith("video/")) {
            const video = await uploadMediaFile(file, "video");
            setNodes((prev) =>
                prev.map((item) =>
                    item.id === node.id
                        ? {
                              ...item,
                              title: file.name,
                              metadata: { ...item.metadata, ...videoMetadata(video), errorDetails: undefined },
                          }
                        : item,
                ),
            );
            return true;
        }
        if (node.type === CanvasNodeType.Audio && isAudioFile(file)) {
            const audio = await uploadMediaFile(file, "audio");
            setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, title: file.name, metadata: { ...item.metadata, ...audioMetadata(audio), errorDetails: undefined } } : item)));
            return true;
        }
        return false;
    }, []);

    const createTextDropNode = useCallback(
        (text: string, position: Position) => {
            const trimmed = text.trim();
            if (!trimmed) return;
            const node = { ...createCanvasNode(CanvasNodeType.Text, position, { content: trimmed, status: NODE_STATUS_SUCCESS }), title: trimmed.slice(0, 32) || t("canvas.nodeTypes.text") };
            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([node.id]));
            setSelectedConnectionId(null);
        },
        [t],
    );

    const createTextNodeFromClipboard = useCallback(
        (text: string) => {
            const trimmed = text.trim();
            if (!trimmed) return false;

            const node = {
                ...createCanvasNode(CanvasNodeType.Text, getCanvasCenter(), { content: trimmed, status: NODE_STATUS_SUCCESS }),
                title: trimmed.slice(0, 32) || t("canvas.projectPage.clipboardText"),
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([node.id]));
            setSelectedConnectionId(null);
            setContextMenu(null);
            setDialogNodeId(node.id);
            return true;
        },
        [getCanvasCenter, t],
    );

    const pasteSystemClipboard = useCallback(async () => {
        if (!navigator.clipboard) return;

        const items = await navigator.clipboard.read();
        const imageItem = items.find((item) => item.types.some((type) => type.startsWith("image/")));
        if (imageItem) {
            const imageType = imageItem.types.find((type) => type.startsWith("image/"));
            if (!imageType) return;
            const blob = await imageItem.getType(imageType);
            const file = new File([blob], "clipboard-image.png", { type: imageType });
            void createImageFileNode(file, getCanvasCenter());
            message.success(t("canvas.projectPage.clipboardImageAdded"));
            return;
        }

        const text = await navigator.clipboard.readText();
        if (createTextNodeFromClipboard(text)) message.success(t("canvas.projectPage.clipboardTextAdded"));
    }, [createImageFileNode, createTextNodeFromClipboard, getCanvasCenter, message, t]);

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            const target = event.target instanceof Element ? event.target : null;
            const deleteFromFocusedMedia = (event.key === "Delete" || event.key === "Backspace") && selectedNodeIdsRef.current.size > 0 && Boolean(target?.closest("video,audio"));
            if (deleteFromFocusedMedia) {
                event.preventDefault();
                deleteNodes(new Set(selectedNodeIdsRef.current));
                return;
            }
            if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement || target?.closest("[contenteditable='true'],[data-canvas-no-zoom],[data-canvas-shortcuts-ignore]"))
                return;

            const key = event.key.toLowerCase();
            const isModifierShortcut = event.metaKey || event.ctrlKey;

            if (isModifierShortcut && key === "c" && window.getSelection()?.toString()) return;

            if (isModifierShortcut && !event.altKey && key === "g") {
                event.preventDefault();
                if (event.shiftKey) ungroupWorkflow();
                else createWorkflowGroup();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "z") {
                event.preventDefault();
                if (event.shiftKey) redoCanvas();
                else undoCanvas();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "y") {
                event.preventDefault();
                redoCanvas();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "a") {
                event.preventDefault();
                setSelectedNodeIds(new Set(nodesRef.current.map((node) => node.id)));
                setSelectedConnectionId(null);
                setContextMenu(null);
                setSelectionBox(null);
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "c") {
                event.preventDefault();
                copySelectedNodes();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "v") {
                event.preventDefault();
                if (!pasteCopiedNodes()) void pasteSystemClipboard();
                return;
            }

            if (event.key === "Delete" || event.key === "Backspace") {
                event.preventDefault();
                if (selectedNodeIdsRef.current.size) {
                    deleteNodes(new Set(selectedNodeIdsRef.current));
                } else if (selectedConnectionId) {
                    deleteConnection(selectedConnectionId);
                }
            }

            if (event.key === "Escape") {
                setSelectedWorkflowId(null);
                setSelectedNodeIds(new Set());
                setSelectedConnectionId(null);
                setContextMenu(null);
                setNodeCreatePosition(null);
                setSelectionBox(null);
                setConnecting(null);
                setHoveredNodeId(null);
                setToolbarNodeId(null);
                setDialogNodeId(null);
                setEditingNodeId(null);
                setInfoNodeId(null);
                setCropNodeId(null);
                setMaskEditNodeId(null);
                setPendingConnectionCreate(null);
            }
        };

        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [copySelectedNodes, createWorkflowGroup, deleteConnection, deleteNodes, pasteCopiedNodes, pasteSystemClipboard, redoCanvas, selectedConnectionId, setConnecting, undoCanvas, ungroupWorkflow]);

    const handleConnectStart = useCallback(
        (event: ReactMouseEvent, nodeId: string, handleType: "source" | "target") => {
            event.stopPropagation();
            if (workflowByMemberRef.current.get(nodeId)?.locked) return;
            setMouseWorld(screenToCanvas(event.clientX, event.clientY));
            setConnecting({ nodeId, handleType });
            connectionTargetNodeIdRef.current = null;
            setConnectionTargetNodeId(null);
            setSelectedConnectionId(null);
        },
        [screenToCanvas, setConnecting],
    );

    const handleNodeResize = useCallback((nodeId: string, width: number, height: number, position?: Position) => {
        if (workflowByMemberRef.current.get(nodeId)?.locked) return;
        setNodes((prev) => {
            const resized = prev.map((node) => (node.id === nodeId ? { ...node, width, height, position: position || node.position } : node));
            return prev.find((node) => node.id === nodeId)?.type === CanvasNodeType.Group ? layoutElementGroupMembers(resized, nodeId) : resized;
        });
    }, []);

    const handleNodeResizeStart = useCallback(() => setIsNodeResizing(true), []);
    const handleNodeResizeEnd = useCallback((nodeId: string) => {
        setIsNodeResizing(false);
        const groupId = nodesRef.current.find((node) => node.id === nodeId)?.metadata?.groupId;
        if (groupId) setNodes((current) => layoutElementGroupMembers(current, groupId));
    }, []);

    const toggleNodeFreeResize = useCallback((nodeId: string) => {
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id !== nodeId) return node;
                const freeResize = !node.metadata?.freeResize;
                if (freeResize || node.type !== CanvasNodeType.Image) return { ...node, metadata: { ...node.metadata, freeResize } };
                const ratio = (node.metadata?.naturalWidth || node.width) / (node.metadata?.naturalHeight || node.height || 1);
                const height = node.width / ratio;
                return { ...node, height, position: { x: node.position.x, y: node.position.y + node.height / 2 - height / 2 }, metadata: { ...node.metadata, freeResize } };
            }),
        );
    }, []);

    const handleNodeContentChange = useCallback((nodeId: string, content: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, content } } : node)));
    }, []);

    const handleNodeTitleChange = useCallback((nodeId: string, title: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, title } : node)));
    }, []);

    const toggleBatchExpanded = useCallback((nodeId: string) => {
        const isExpanded = Boolean(nodesRef.current.find((node) => node.id === nodeId)?.metadata?.imageBatchExpanded);
        if (isExpanded) {
            setCollapsingBatchIds((prev) => new Set(prev).add(nodeId));
            window.setTimeout(() => {
                setCollapsingBatchIds((prev) => {
                    const next = new Set(prev);
                    next.delete(nodeId);
                    return next;
                });
            }, 320);
        } else {
            setOpeningBatchIds((prev) => new Set(prev).add(nodeId));
            window.setTimeout(() => {
                setOpeningBatchIds((prev) => {
                    const next = new Set(prev);
                    next.delete(nodeId);
                    return next;
                });
            }, 260);
        }
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id !== nodeId) return node;
                return { ...node, metadata: { ...node.metadata, imageBatchExpanded: !node.metadata?.imageBatchExpanded } };
            }),
        );
    }, []);

    const setBatchPrimary = useCallback(async (child: CanvasNodeData) => {
        const rootId = child.metadata?.batchRootId;
        if (!rootId || !child.metadata?.content) return;
        const root = nodesRef.current.find((node) => node.id === rootId);
        const childIds = [child.id, ...(root?.metadata?.batchChildIds || []).filter((id) => id !== child.id)];
        setNodes((prev) => prev.map((node) => (node.id === rootId ? { ...node, metadata: { ...node.metadata, batchChildIds: childIds } } : node)));
        const overviewBlob = await createImageOverview(childIds.map((id) => nodesRef.current.find((node) => node.id === id)?.metadata?.content || ""));
        if (!overviewBlob) return;
        const overview = await uploadImage(overviewBlob);
        setNodes((prev) => prev.map((node) => (node.id === rootId ? { ...node, metadata: { ...node.metadata, ...imageMetadata(overview) } } : node)));
    }, []);

    const openTextEditor = useCallback((node: CanvasNodeData) => {
        if (node.type !== CanvasNodeType.Text) return;
        setSelectedNodeIds(new Set([node.id]));
        setSelectedConnectionId(null);
        setDialogNodeId(node.id);
        setEditingNodeId(node.id);
        setEditRequestNonce((value) => value + 1);
    }, []);

    const handleNodePromptChange = useCallback((nodeId: string, prompt: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, prompt } } : node)));
    }, []);

    const handleConfigNodeChange = useCallback((nodeId: string, patch: Partial<CanvasNodeData["metadata"]>) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? applyNodeConfigPatch(node, patch) : node)));
    }, []);

    const downloadNodeImage = useCallback(
        async (node: CanvasNodeData) => {
            if ((node.type !== CanvasNodeType.Image && node.type !== CanvasNodeType.Video && node.type !== CanvasNodeType.Audio) || !node.metadata?.content) return;
            try {
                const storageKey = node.metadata.storageKey;
                const blob = storageKey ? await (storageKey.startsWith("image:") ? getImageBlob(storageKey) : getMediaBlob(storageKey)) : null;
                const extension = node.type === CanvasNodeType.Video ? "mp4" : node.type === CanvasNodeType.Audio ? audioExtension(node.metadata.mimeType) : imageExtension(node.metadata.content);
                const saved = await downloadFile(blob || node.metadata.content, `canvas-${node.type}-${node.id}.${extension}`);
                if (saved) message.success(t("assets.downloaded"));
            } catch (error) {
                console.error(error);
                message.error(t("assets.downloadFailed"));
            }
        },
        [message, t],
    );

    const saveNodeAsset = useCallback(
        async (node: CanvasNodeData) => {
            if (node.type === CanvasNodeType.Text) {
                const content = node.metadata?.content?.trim();
                if (!content) return message.error(t("canvas.projectPage.noTextToSave"));
                addAsset({ kind: "text", title: node.metadata?.prompt?.slice(0, 24) || t("canvas.projectPage.canvasText"), coverUrl: "", tags: [], source: "Canvas", data: { content }, metadata: { source: "canvas", nodeId: node.id } });
                message.success(t("common.addedToAssets"));
                return;
            }
            if (node.type === CanvasNodeType.Video) {
                if (!node.metadata?.content) return message.error(t("canvas.projectPage.noVideoToSave"));
                addAsset({
                    kind: "video",
                    title: node.metadata?.prompt?.slice(0, 24) || t("canvas.projectPage.canvasVideo"),
                    coverUrl: "",
                    tags: [],
                    source: "Canvas",
                    data: { url: node.metadata.content, storageKey: node.metadata.storageKey, width: node.width, height: node.height, bytes: node.metadata.bytes || 0, mimeType: node.metadata.mimeType || "video/mp4" },
                    metadata: { source: "canvas", nodeId: node.id, prompt: node.metadata?.prompt },
                });
                message.success(t("common.addedToAssets"));
                return;
            }
            if (!node.metadata?.content) return message.error(t("canvas.projectPage.noImageToSave"));
            const dataUrl = node.metadata.storageKey ? "" : node.metadata.content;
            addAsset({
                kind: "image",
                title: node.metadata?.prompt?.slice(0, 24) || t("canvas.projectPage.canvasImage"),
                coverUrl: node.metadata.content,
                tags: [],
                source: "Canvas",
                data: {
                    dataUrl,
                    storageKey: node.metadata.storageKey,
                    width: node.metadata.naturalWidth || node.width,
                    height: node.metadata.naturalHeight || node.height,
                    bytes: node.metadata.bytes || getDataUrlByteSize(dataUrl),
                    mimeType: node.metadata.mimeType || "image/png",
                },
                metadata: { source: "canvas", nodeId: node.id, prompt: node.metadata?.prompt },
            });
            message.success(t("common.addedToAssets"));
        },
        [addAsset, message, t],
    );

    const createImageReversePromptNodes = useCallback(
        (node: CanvasNodeData) => {
            if (node.type !== CanvasNodeType.Image || !node.metadata?.content) {
                message.warning(t("canvas.projectPage.emptyReverse"));
                return;
            }

            const gap = 96;
            const textSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Text];
            const configSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Config];
            const centerY = node.position.y + node.height / 2;
            const textNode = {
                ...createCanvasNode(
                    CanvasNodeType.Text,
                    { x: node.position.x + node.width + gap + textSpec.width / 2, y: centerY },
                    { content: t("canvas.projectPage.reversePreset"), prompt: t("canvas.projectPage.reversePreset"), status: NODE_STATUS_SUCCESS, fontSize: 14 },
                ),
                title: t("canvas.projectPage.reverseTitle"),
            };
            const configNode = {
                ...createCanvasNode(
                    CanvasNodeType.Config,
                    { x: textNode.position.x + textNode.width + gap + configSpec.width / 2, y: centerY },
                    {
                        generationMode: "text",
                        model: effectiveConfig.textModel || effectiveConfig.model || defaultConfig.textModel,
                        count: 1,
                        composerContent: t("canvas.reverseComposer", { imageId: node.id, textId: textNode.id }),
                    },
                ),
                title: t("canvas.projectPage.reverseConfigTitle"),
            };

            setNodes((prev) => [...prev, textNode, configNode]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: configNode.id }, { id: nanoid(), fromNodeId: textNode.id, toNodeId: configNode.id }]);
            setSelectedNodeIds(new Set([configNode.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(configNode.id);
            setContextMenu(null);
        },
        [effectiveConfig.model, effectiveConfig.textModel, message, t],
    );

    const cropImageNode = useCallback(async (node: CanvasNodeData, crop: CanvasImageCropRect) => {
        if (!node.metadata?.content) return;
        const cropped = await cropDataUrl(node.metadata.content, crop);
        const image = await uploadImage(cropped);
        const width = Math.min(node.width, Math.max(220, image.width));
        const childId = nanoid();
        const child: CanvasNodeData = {
            id: childId,
            type: CanvasNodeType.Image,
            title: "Cropped Image",
            position: { x: node.position.x + node.width + 96, y: node.position.y },
            width,
            height: width * (image.height / image.width),
            metadata: {
                ...imageMetadata(image),
                prompt: node.metadata?.prompt,
            },
        };
        setNodes((prev) => [...prev, child]);
        setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
        setSelectedNodeIds(new Set([childId]));
        setDialogNodeId(childId);
        setCropNodeId(null);
    }, []);

    const splitImageNode = useCallback(
        async (node: CanvasNodeData, params: CanvasImageSplitParams) => {
            if (!node.metadata?.content) return;
            setSplitNodeId(null);
            const pieces = await splitDataUrl(node.metadata.content, params);
            const gap = 16;
            const cellWidth = node.width / params.columns;
            const cellHeight = node.height / params.rows;
            const startX = node.position.x + node.width + 96;
            const startY = node.position.y;
            const childNodes = await Promise.all(
                pieces.map(async (piece) => {
                    const image = await uploadImage(piece.dataUrl);
                    const id = nanoid();
                    return {
                        id,
                        type: CanvasNodeType.Image,
                        title: t("canvas.projectPage.splitTitle", { name: node.title || t("assets.kinds.image"), row: piece.row + 1, column: piece.column + 1 }),
                        position: { x: startX + piece.column * (cellWidth + gap), y: startY + piece.row * (cellHeight + gap) },
                        width: cellWidth,
                        height: cellHeight,
                        metadata: {
                            ...imageMetadata(image),
                            prompt: node.metadata?.prompt,
                        },
                    } satisfies CanvasNodeData;
                }),
            );
            setNodes((prev) => [...prev, ...childNodes]);
            setConnections((prev) => [...prev, ...childNodes.map((child) => ({ id: nanoid(), fromNodeId: node.id, toNodeId: child.id }))]);
            setSelectedNodeIds(new Set(childNodes.map((child) => child.id)));
            setSelectedConnectionId(null);
            setDialogNodeId(null);
            message.success(t("canvas.projectPage.splitSuccess", { count: childNodes.length }));
        },
        [message, t],
    );

    const maskEditImageNode = useCallback(
        async (node: CanvasNodeData, payload: CanvasImageMaskEditPayload) => {
            if (!node.metadata?.content) return;
            const generationConfig = { ...buildGenerationConfig(effectiveConfig, node, "image"), count: "1", size: node.metadata?.size || "auto" };
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }
            const userPrompt = payload.prompt.trim();
            const prompt = t("canvas.projectPage.maskPrompt", { prompt: userPrompt });
            const childId = nanoid();
            const source = { id: node.id, name: `${node.title || node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: node.metadata.content, storageKey: node.metadata.storageKey };
            const generationMetadata = buildImageGenerationMetadata("edit", generationConfig, 1, [source]);
            setMaskEditNodeId(null);
            setNodes((prev) => [
                ...prev,
                {
                    id: childId,
                    type: CanvasNodeType.Image,
                    title: userPrompt.slice(0, 32) || t("canvas.projectPage.maskResult"),
                    position: { x: node.position.x + node.width + 96, y: node.position.y },
                    width: node.width,
                    height: node.height,
                    metadata: { prompt, status: NODE_STATUS_LOADING, ...generationMetadata },
                },
            ]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
            setSelectedNodeIds(new Set([childId]));
            setSelectedConnectionId(null);
            setDialogNodeId(childId);
            const controller = startGenerationRequest(childId, node.id, childId);
            try {
                const image = await requestEdit(generationConfig, prompt, [source], { id: `${node.id}-mask`, name: "mask.png", type: "image/png", dataUrl: payload.maskDataUrl }, { signal: controller.signal }).then((items) => items[0]);
                const uploaded = await uploadImage(image.dataUrl);
                const size = fitNodeSize(uploaded.width, uploaded.height, node.width, node.height);
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, width: size.width, height: size.height, metadata: { ...item.metadata, ...imageMetadata(uploaded), prompt, ...generationMetadata } } : item)));
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = generationErrorMessage(error, { projectId, nodeId: childId, model: generationConfig.model });
                message.error(errorDetails);
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
            } finally {
                finishGenerationRequest(childId, controller);
            }
        },
        [effectiveConfig, finishGenerationRequest, isAiConfigReady, message, openConfigDialog, projectId, startGenerationRequest, t],
    );

    const upscaleImageNode = useCallback(async (node: CanvasNodeData, params: CanvasImageUpscaleParams, online = false) => {
        if (!node.metadata?.content) return;
        if (online && onlineUpscalePending.current) return void message.info("waifu2x 工具窗口已打开。");
        setUpscaleNodeId(null);
        if (online) onlineUpscalePending.current = true;
        try {
        const prepared = await upscaleDataUrl(node.metadata.content, params);
        const upscaled = online ? await invoke<string | null>("waifu2x_online", { image: prepared }) : prepared;
        if (!upscaled || currentProjectId.current !== projectId) return;
        const image = await uploadImage(upscaled);
        const source = nodesRef.current.find((item) => item.id === node.id);
        if (!source || currentProjectId.current !== projectId) return;
        const size = fitNodeSize(image.width, image.height);
        const childId = nanoid();
        const child: CanvasNodeData = {
            id: childId,
            type: CanvasNodeType.Image,
            title: online ? `waifu2x · ${image.width}×${image.height}` : "Upscaled Image",
            position: { x: source.position.x + source.width + 96, y: source.position.y },
            width: size.width,
            height: size.height,
            metadata: {
                ...imageMetadata(image),
                prompt: node.metadata?.prompt,
            },
        };
        setNodes((prev) => [...prev, child]);
        setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
        setSelectedNodeIds(new Set([childId]));
        setDialogNodeId(childId);
        } catch (error) {
            message.error(String(error));
        } finally {
            if (online) onlineUpscalePending.current = false;
        }
    }, [message, projectId]);

    const generateAngleNode = useCallback(
        async (node: CanvasNodeData, params: CanvasImageAngleParams) => {
            if (!node.metadata?.content) return;
            const generationConfig = { ...buildGenerationConfig(effectiveConfig, node, "image"), count: "1" };
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }
            const childId = nanoid();
            const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
            const title = buildAngleLabel(params);
            const prompt = buildAnglePrompt(params);
            const generationMetadata = buildImageGenerationMetadata("edit", generationConfig, 1, [
                { id: node.id, name: `${node.title || node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: node.metadata.content, storageKey: node.metadata.storageKey },
            ]);
            setAngleNodeId(null);
            setNodes((prev) => [
                ...prev,
                {
                    id: childId,
                    type: CanvasNodeType.Image,
                    title,
                    position: { x: node.position.x + node.width + 96, y: node.position.y },
                    width: imageConfig.width,
                    height: imageConfig.height,
                    metadata: { prompt, status: NODE_STATUS_LOADING, ...generationMetadata },
                },
            ]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
            setSelectedNodeIds(new Set([childId]));
            setDialogNodeId(childId);
            const controller = startGenerationRequest(childId, node.id, childId);
            try {
                const image = await requestEdit(
                    generationConfig,
                    prompt,
                    [{ id: node.id, name: `${node.title || node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: node.metadata.content, storageKey: node.metadata.storageKey }],
                    undefined,
                    { signal: controller.signal },
                ).then((items) => items[0]);
                const uploaded = await uploadImage(image.dataUrl);
                const size = fitNodeSize(uploaded.width, uploaded.height, imageConfig.width, imageConfig.height);
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, width: size.width, height: size.height, metadata: { ...item.metadata, ...imageMetadata(uploaded), prompt, ...generationMetadata } } : item)));
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = generationErrorMessage(error, { projectId, nodeId: childId, model: generationConfig.model });
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
            } finally {
                finishGenerationRequest(childId, controller);
            }
        },
        [effectiveConfig, finishGenerationRequest, openConfigDialog, projectId, startGenerationRequest, t],
    );

    const handleFontSizeChange = useCallback((nodeId: string, fontSize: number) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, fontSize } } : node)));
    }, []);

    const handleUploadRequest = useCallback((nodeId?: string, position?: Position) => {
        const isElementGroup = nodeId && nodesRef.current.some((node) => node.id === nodeId && node.type === CanvasNodeType.Group);
        uploadTargetRef.current = { nodeId: isElementGroup ? undefined : nodeId, groupId: isElementGroup ? nodeId : undefined, position };
        imageInputRef.current?.click();
    }, []);

    const handleImageInputChange = useCallback(
        async (event: ReactChangeEvent<HTMLInputElement>) => {
            const files = Array.from(event.target.files || []).filter((f) => f.type.startsWith("image/") || f.type.startsWith("video/") || f.type.startsWith("text/") || f.name.toLowerCase().endsWith(".txt") || isAudioFile(f));
            if (!files.length) {
                uploadTargetRef.current = null;
                event.target.value = "";
                return;
            }

            const target = uploadTargetRef.current;
            const basePosition = target?.position || screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
            const STAGGER = 40; // Offset between multiple imported files.

            if (target?.groupId) {
                await addFilesToElementGroup(files, target.groupId);
                uploadTargetRef.current = null;
                event.target.value = "";
                return;
            }

            // When replacing a target node, use the first file as the replacement and create the rest nearby.
            if (target?.nodeId) {
                const [first, ...rest] = files;

                // Replace the target node with the first file.
                if (first.type.startsWith("text/") || first.name.toLowerCase().endsWith(".txt")) {
                    const content = await first.text();
                    const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Text];
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === target.nodeId
                                ? {
                                      ...node,
                                      type: CanvasNodeType.Text,
                                      title: first.name || content.slice(0, 32) || t("canvas.nodeTypes.text"),
                                      position: { x: node.position.x + node.width / 2 - spec.width / 2, y: node.position.y + node.height / 2 - spec.height / 2 },
                                      width: spec.width,
                                      height: spec.height,
                                      metadata: { content, status: NODE_STATUS_SUCCESS, groupId: node.metadata?.groupId },
                                  }
                                : node,
                        ),
                    );
                    setSelectedNodeIds(new Set([target.nodeId]));
                    setSelectedConnectionId(null);
                } else if (isAudioFile(first)) {
                    const audio = await uploadMediaFile(first, "audio");
                    const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === target.nodeId
                                ? {
                                      ...node,
                                      type: CanvasNodeType.Audio,
                                      title: first.name,
                                      position: { x: node.position.x + node.width / 2 - spec.width / 2, y: node.position.y + node.height / 2 - spec.height / 2 },
                                      width: spec.width,
                                      height: spec.height,
                                      metadata: { ...node.metadata, ...audioMetadata(audio), errorDetails: undefined },
                                  }
                                : node,
                        ),
                    );
                    setSelectedNodeIds(new Set([target.nodeId]));
                    setSelectedConnectionId(null);
                } else if (first.type.startsWith("video/")) {
                    const video = await uploadMediaFile(first, "video");
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === target.nodeId
                                ? {
                                      ...node,
                                      type: CanvasNodeType.Video,
                                      title: first.name,
                                      metadata: { ...node.metadata, ...videoMetadata(video), errorDetails: undefined },
                                  }
                                : node,
                        ),
                    );
                    setSelectedNodeIds(new Set([target.nodeId]));
                    setSelectedConnectionId(null);
                } else {
                    const image = await uploadImage(first);
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === target.nodeId
                                ? {
                                      ...node,
                                      type: CanvasNodeType.Image,
                                      title: first.name,
                                      metadata: {
                                          ...node.metadata,
                                          ...imageMetadata(image),
                                          errorDetails: undefined,
                                          freeResize: false,
                                          isBatchRoot: undefined,
                                          batchRootId: undefined,
                                          batchChildIds: undefined,
                                          batchUsesReferenceImages: undefined,
                                          generationType: undefined,
                                          model: undefined,
                                          size: undefined,
                                          quality: undefined,
                                          imageResolution: undefined,
                                          count: undefined,
                                          references: undefined,
                                          primaryImageId: undefined,
                                          imageBatchExpanded: undefined,
                                      },
                                  }
                                : node,
                        ),
                    );
                    setSelectedNodeIds(new Set([target.nodeId]));
                    setSelectedConnectionId(null);
                }

                // Create the remaining files near the target node.
                for (let i = 0; i < rest.length; i++) {
                    const offsetPos = { x: basePosition.x + (i + 1) * STAGGER, y: basePosition.y + (i + 1) * STAGGER };
                    const f = rest[i];
                    if (f.type.startsWith("text/") || f.name.toLowerCase().endsWith(".txt")) {
                        void f.text().then((text) => createTextDropNode(text, offsetPos));
                    } else if (isAudioFile(f)) {
                        void createAudioFileNode(f, offsetPos);
                    } else if (f.type.startsWith("video/")) {
                        void createVideoFileNode(f, offsetPos);
                    } else {
                        void createImageFileNode(f, offsetPos);
                    }
                }
            } else {
                // Without a replacement target, create all files near the canvas center.
                for (let i = 0; i < files.length; i++) {
                    const offsetPos = { x: basePosition.x + i * STAGGER, y: basePosition.y + i * STAGGER };
                    const f = files[i];
                    if (f.type.startsWith("text/") || f.name.toLowerCase().endsWith(".txt")) {
                        void f.text().then((text) => createTextDropNode(text, offsetPos));
                    } else if (isAudioFile(f)) {
                        void createAudioFileNode(f, offsetPos);
                    } else if (f.type.startsWith("video/")) {
                        void createVideoFileNode(f, offsetPos);
                    } else {
                        void createImageFileNode(f, offsetPos);
                    }
                }
            }

            uploadTargetRef.current = null;
            event.target.value = "";
        },
        [addFilesToElementGroup, createAudioFileNode, createImageFileNode, createTextDropNode, createVideoFileNode, screenToCanvas, size.height, size.width, t],
    );

    const handleDrop = useCallback(
        (event: ReactDragEvent<HTMLDivElement>) => {
            event.preventDefault();
            event.stopPropagation();
            if (event.dataTransfer.types.includes(ELEMENT_GROUP_REORDER_MIME)) return;
            const targetElement = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-node-id]") : null;
            const targetNode = targetElement ? nodesRef.current.find((node) => node.id === targetElement.dataset.nodeId) : undefined;
            const files = Array.from(event.dataTransfer.files).filter((item) => item.type.startsWith("image/") || item.type.startsWith("video/") || item.type.startsWith("text/") || item.name.toLowerCase().endsWith(".txt") || isAudioFile(item));
            const basePos = screenToCanvas(event.clientX, event.clientY);
            if (files.length && targetNode?.type === CanvasNodeType.Group) {
                void addFilesToElementGroup(files, targetNode.id);
                return;
            }
            if (files.length === 1 && targetNode) {
                void replaceNodeFile(targetNode, files[0]).then((replaced) => {
                    if (replaced) {
                        setSelectedNodeIds(new Set([targetNode.id]));
                        setSelectedConnectionId(null);
                    } else {
                        const file = files[0];
                        if (file.type.startsWith("text/")) void file.text().then((text) => createTextDropNode(text, basePos));
                        else if (isAudioFile(file)) void createAudioFileNode(file, basePos);
                        else if (file.type.startsWith("video/")) void createVideoFileNode(file, basePos);
                        else void createImageFileNode(file, basePos);
                    }
                });
                return;
            }
            if (!files.length) {
                const text = event.dataTransfer.getData("text/plain").trim();
                if (!text) return;
                if (targetNode?.type === CanvasNodeType.Group) {
                    const node = { ...createCanvasNode(CanvasNodeType.Text, basePos, { content: text, status: NODE_STATUS_SUCCESS, groupId: targetNode.id }), title: text.slice(0, 32) || t("canvas.nodeTypes.text") };
                    appendNodesToElementGroup(targetNode.id, [node]);
                } else if (targetNode?.type === CanvasNodeType.Text) {
                    setNodes((prev) => prev.map((node) => (node.id === targetNode.id ? { ...node, title: text.slice(0, 32) || node.title, metadata: { ...node.metadata, content: text, status: NODE_STATUS_SUCCESS, errorDetails: undefined } } : node)));
                    setSelectedNodeIds(new Set([targetNode.id]));
                    setSelectedConnectionId(null);
                } else createTextDropNode(text, basePos);
                return;
            }
            const STAGGER = 40;
            for (let i = 0; i < files.length; i++) {
                const pos = { x: basePos.x + i * STAGGER, y: basePos.y + i * STAGGER };
                const f = files[i];
                if (f.type.startsWith("text/")) {
                    void f.text().then((text) => createTextDropNode(text, pos));
                } else if (isAudioFile(f)) {
                    void createAudioFileNode(f, pos);
                } else if (f.type.startsWith("video/")) {
                    void createVideoFileNode(f, pos);
                } else {
                    void createImageFileNode(f, pos);
                }
            }
        },
        [addFilesToElementGroup, appendNodesToElementGroup, createAudioFileNode, createImageFileNode, createTextDropNode, createVideoFileNode, replaceNodeFile, screenToCanvas, t],
    );

    const startTitleEditing = useCallback(() => {
        setTitleDraft(currentProject?.title || t("canvas.projectPage.untitledCanvas"));
        setTitleEditing(true);
    }, [currentProject?.title, t]);

    const finishTitleEditing = useCallback(() => {
        const nextTitle = titleDraft.trim();
        if (nextTitle) renameProject(projectId, nextTitle);
        setTitleEditing(false);
    }, [projectId, renameProject, titleDraft]);

    const preventCanvasContextMenu = useCallback((event: ReactMouseEvent) => {
        if ((event.target as HTMLElement).closest("[data-node-id]")) return;
        event.preventDefault();
        setContextMenu(null);
    }, []);

    const handleGenerateNode = useCallback(
        async (nodeId: string, mode: CanvasNodeGenerationMode, prompt: string, retryOutputId?: string) => {
            if (generationRequestsRef.current.has(nodeId)) return;
            const sourceNode = nodesRef.current.find((node) => node.id === nodeId);
            const generationConfig = buildGenerationConfig(effectiveConfig, sourceNode, mode);
            if (mode === "image" && sourceNode?.metadata?.imageGenerationProvider === "codex") {
                if (connectionsRef.current.some(edge => edge.fromNodeId === nodeId && nodesRef.current.some(node => node.id === edge.toNodeId && node.metadata?.imageGenerationProvider === "codex" && node.metadata?.status === NODE_STATUS_LOADING))) return;
                const settings = sourceNode.metadata.codexImage;
                let task;
                try {
                    task = buildCodexTask(sourceNode, nodesRef.current, connectionsRef.current, prompt);
                    planCodexImageAttachments(task);
                } catch (error) {
                    message.error(error instanceof Error ? error.message : String(error));
                    return;
                }
                const controller = startGenerationRequest(nodeId, nodeId, nodeId);
                const outputId = retryOutputId || nanoid();
                const size = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
                const position = nextGeneratedRowPosition(sourceNode, nodesRef.current, connectionsRef.current, CanvasNodeType.Image, size.height);
                const metadata = { status: NODE_STATUS_LOADING, imageGenerationProvider: "codex" as const, prompt: task.context.prompt, errorDetails: undefined };
                if (retryOutputId) {
                    setNodes(prev => prev.map(node => node.id === outputId ? { ...node, metadata: { ...node.metadata, ...metadata } } : node));
                } else {
                    setNodes(prev => [...prev, {
                        id: outputId, type: CanvasNodeType.Image, title: sourceNode.title || "Codex 生图",
                        position, width: size.width, height: size.height, metadata,
                    }]);
                    setConnections(prev => [...prev, { id: nanoid(), fromNodeId: nodeId, toNodeId: outputId }]);
                }
                try {
                    const threadId = await sendCanvasImageTask(projectId, outputId, task, settings, controller.signal);
                    setNodes(prev => prev.map(node => {
                        if (node.id !== nodeId) return node;
                        const codexImage = node.metadata?.codexImage;
                        const resetConversation = settings?.conversation === "new" && codexImage?.conversation === "new";
                        return { ...node, metadata: { ...node.metadata, codexImage: { ...codexImage, lastThreadId: threadId, ...(resetConversation ? { conversation: "current" as const } : {}) } } };
                    }));
                    updateGenerationProgress(nodeId, controller, { stage: "wait", completed: 0, total: 1 });
                    await waitCanvasImageTask(threadId, controller.signal);
                } catch (error) {
                    const errorDetails = error instanceof Error ? error.message : "Codex 生图提交失败";
                    setNodes(prev => prev.map(node => node.id === outputId || node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails } } : node));
                    message.error(errorDetails);
                } finally {
                    finishGenerationRequest(nodeId, controller);
                }
                return;
            }
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }

            // useBuiltinPanel.writeBackToSelf reuses built-in generation while writing the result back to the plugin node.
            // Image mode currently supports display-only nodes such as panoramas, with a useBuiltinPanel.promptPrefix.
            const builtinPanel = sourceNode ? getNodeDefinition(sourceNode.type)?.useBuiltinPanel : undefined;
            if (sourceNode && builtinPanel?.writeBackToSelf && builtinPanel.mode === "image") {
                const scene = prompt.trim();
                if (!scene) return;
                const controller = startGenerationRequest(nodeId, nodeId, nodeId);
                setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, prompt: scene, status: NODE_STATUS_LOADING, errorDetails: undefined } } : node)));
                try {
                    const fullPrompt = (builtinPanel.promptPrefix || "") + scene;
                    // Upstream image nodes become references; without them this is text-to-image.
                    const upstreamNodes = connectionsRef.current
                        .filter((conn) => conn.toNodeId === nodeId)
                        .map((conn) => nodesRef.current.find((node) => node.id === conn.fromNodeId))
                        .filter((node): node is CanvasNodeData => Boolean(node));
                    const refs = upstreamNodes.flatMap((up) =>
                        typeof up.metadata?.content === "string" && up.metadata.content && up.type !== sourceNode.type
                            ? [{ id: up.id, name: `${up.title || up.id}.png`, type: up.metadata.mimeType || "image/png", dataUrl: up.metadata.content, storageKey: up.metadata.storageKey }]
                            : [],
                    );
                    updateGenerationProgress(nodeId, controller, { stage: "wait" });
                    const image = refs.length
                        ? await requestEdit({ ...generationConfig, count: "1" }, fullPrompt, refs, undefined, { signal: controller.signal }).then((items) => items[0])
                        : await requestGeneration({ ...generationConfig, count: "1" }, fullPrompt, { signal: controller.signal }).then((items) => items[0]);
                    updateGenerationProgress(nodeId, controller, { stage: "save" });
                    const uploaded = await uploadImage(image.dataUrl);
                    controller.signal.throwIfAborted();
                    setNodes((prev) =>
                        prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, ...imageMetadata(uploaded), prompt: scene, model: generationConfig.model, status: NODE_STATUS_SUCCESS, errorDetails: undefined } } : node)),
                    );
                    setDialogNodeId(null);
                } catch (error) {
                    if (!isGenerationCanceled(error)) {
                        const errorDetails = generationErrorMessage(error, { projectId, nodeId: nodeId, model: generationConfig.model });
                        message.error(errorDetails);
                        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails } } : node)));
                    }
                } finally {
                    finishGenerationRequest(nodeId, controller);
                }
                return;
            }

            const sourceTextContent = sourceNode?.type === CanvasNodeType.Text ? sourceNode.metadata?.content?.trim() || "" : "";
            const editingTextNode = mode === "text" && Boolean(sourceTextContent);
            const requestedPrompt = editingTextNode ? t("canvas.projectPage.editTextPrompt", { source: sourceTextContent, prompt }) : prompt;
            const shouldBatchGroups = sourceNode?.type === CanvasNodeType.Config && Boolean(sourceNode.metadata?.batchEnabled) && (mode === "image" || mode === "video");
            const sequentialBatch = shouldBatchGroups && sourceNode?.metadata?.batchExecutionMode === "sequential";
            const rawGenerationContexts = shouldBatchGroups
                ? buildBatchGenerationContexts(nodeId, nodesRef.current, connectionsRef.current, requestedPrompt)
                : [buildNodeGenerationContext(nodeId, nodesRef.current, connectionsRef.current, requestedPrompt)];
            if (!rawGenerationContexts.length) {
                message.warning(t("canvas.elementGroup.emptyGroup"));
                return;
            }
            if (shouldBatchGroups) {
                const groups = getBatchElementGroups(nodeId, nodesRef.current, connectionsRef.current, requestedPrompt);
                const runs = mode === "image" ? getGenerationCount(generationConfig.count) : 1;
                const total = rawGenerationContexts.length * runs;
                const confirmed = await new Promise<boolean>((resolve) => {
                    modal.confirm({
                        title: t("canvas.batchConfirm.title"),
                        content: (
                            <div className="space-y-3 text-sm">
                                <p>{t("canvas.batchConfirm.summary", { combinations: rawGenerationContexts.length, runs, total, type: t(`canvas.nodeTypes.${mode}`) })}</p>
                                <p>{t("canvas.batchConfirm.loopRule", { groups: groups.length })}</p>
                                <p>{t(sequentialBatch ? "canvas.batchConfirm.sequentialRule" : "canvas.batchConfirm.concurrentRule")}</p>
                                <p className="text-xs opacity-60">{t("canvas.batchConfirm.retryHint")}</p>
                            </div>
                        ),
                        okText: t("common.confirm"),
                        cancelText: t("common.cancel"),
                        centered: true,
                        onOk: () => resolve(true),
                        onCancel: () => resolve(false),
                    });
                });
                if (!confirmed) return;
            }

            if (generationRequestsRef.current.has(nodeId)) return;
            const runController = startGenerationRequest(nodeId, nodeId, nodeId);
            const markSourceStatus = sourceNode?.type !== CanvasNodeType.Image && !editingTextNode;
            let pendingChildIds: string[] = [];

            const saveImageOverview = async (targetId: string, urls: string[], firstError: string) => {
                updateGenerationProgress(targetId, runController, { stage: "save" });
                try {
                    const blob = await createImageOverview(urls);
                    runController.signal.throwIfAborted();
                    if (blob) {
                        const overview = await uploadImage(blob);
                        runController.signal.throwIfAborted();
                        setNodes((prev) => prev.map((node) => (node.id === targetId ? { ...node, metadata: { ...node.metadata, ...imageMetadata(overview) } } : node)));
                        return;
                    }
                } catch (error) {
                    if (runController.signal.aborted) throw error;
                    generationErrorMessage(error, { projectId, nodeId: targetId, model: generationConfig.model });
                }
                const errorDetails = urls.some(Boolean) ? t("canvas.generation.overviewFailed") : firstError || t("canvas.generation.overviewFailed");
                setNodes((prev) => prev.map((node) => (node.id === targetId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails } } : node)));
            };

            try {
                const generationContexts = await Promise.all(rawGenerationContexts.map(hydrateNodeGenerationContext));
                const generationContext = generationContexts[0];
                const effectivePrompt = generationContext.prompt.trim();
                runController.signal.throwIfAborted();
                if (!effectivePrompt && (mode === "text" || mode === "audio")) return;
                if (markSourceStatus)
                    setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, ...(node.type === CanvasNodeType.Config ? {} : { prompt }), status: NODE_STATUS_LOADING, errorDetails: undefined } } : node)));
                if (mode === "image" && shouldBatchGroups) {
                    const repeatCount = getGenerationCount(generationConfig.count);
                    const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
                    const rowGap = 36;
                    const columnGap = 64;
                    const basePosition = nextGeneratedRowPosition(sourceNode!, nodesRef.current, connectionsRef.current, CanvasNodeType.Image, imageConfig.height);
                    const rows = Array.from({ length: repeatCount }, (_, repeatIndex) => {
                        const contexts = generationContexts;
                        const rootId = nanoid();
                        const childIds = Array.from({ length: contexts.length }, () => nanoid());
                        const targetIds = childIds;
                        const position = { x: basePosition.x, y: basePosition.y + repeatIndex * (imageConfig.height + columnGap) };
                        const root: CanvasNodeData = {
                            id: rootId,
                            type: CanvasNodeType.Image,
                            title: t("canvas.node.batchOverview"),
                            position,
                            width: imageConfig.width,
                            height: imageConfig.height,
                            metadata: {
                                prompt: contexts[0]?.prompt.trim() || "",
                                status: NODE_STATUS_LOADING,
                                isBatchRoot: true,
                                batchChildIds: childIds,
                                batchUsesReferenceImages: contexts.some((item) => item.referenceImages.length > 0),
                                imageBatchExpanded: true,
                            },
                        };
                        const children = childIds.map((id, index): CanvasNodeData => {
                            const context = contexts[index];
                            const references = context.referenceImages;
                            const generationType = references.length ? ("edit" as const) : ("generation" as const);
                            const metadata = buildImageGenerationMetadata(generationType, generationConfig, contexts.length, references);
                            return {
                                id,
                                type: CanvasNodeType.Image,
                                title: context.prompt.trim().slice(0, 32) || "Generated Image",
                                position: { x: position.x + (index + 1) * (imageConfig.width + rowGap), y: position.y },
                                width: imageConfig.width,
                                height: imageConfig.height,
                                metadata: {
                                    prompt: context.prompt.trim(),
                                    status: NODE_STATUS_LOADING,
                                    batchRootId: rootId,
                                    ...metadata,
                                },
                            };
                        });
                        return { repeatIndex, rootId, childIds, targetIds, position, contexts, nodes: [root, ...children], overviewUrls: new Array<string>(contexts.length) };
                    });
                    const tasks = rows.flatMap((row) => row.targetIds.map((targetId, index) => ({ targetId, context: row.contexts[index], row, imageIndex: index })));
                    pendingChildIds = rows.flatMap((row) => row.nodes.map((node) => node.id));
                    setNodes((prev) => [...prev, ...rows.flatMap((row) => row.nodes)]);
                    setConnections((prev) => [...prev, ...rows.flatMap((row) => [{ id: nanoid(), fromNodeId: nodeId, toNodeId: row.rootId }, ...row.childIds.map((childId) => ({ id: nanoid(), fromNodeId: row.rootId, toNodeId: childId }))])]);
                    setSelectedNodeIds(new Set([nodeId]));
                    setSelectedConnectionId(null);
                    setDialogNodeId(nodeId);

                    tasks.forEach(({ targetId }) => startGenerationRequest(targetId, nodeId, nodeId, runController));
                    rows.forEach(({ rootId }) => startGenerationRequest(rootId, nodeId, nodeId, runController));
                    let completedTasks = 0;
                    updateGenerationProgress(nodeId, runController, { stage: "wait", total: tasks.length, completed: 0 });
                    let hasSuccess = false;
                    let hasFailure = false;
                    let firstError = "";
                    await runBatchTasks(tasks, sequentialBatch, async ({ targetId, context, row, imageIndex }, taskIndex) => {
                        try {
                            const taskPrompt = context.prompt.trim();
                            updateGenerationProgress(targetId, runController, { stage: "wait" });
                            const image = await runBatchRequestWithRetry(
                                () =>
                                    context.referenceImages.length
                                        ? requestEdit({ ...generationConfig, count: "1" }, taskPrompt, context.referenceImages, undefined, { signal: runController.signal }).then((items) => items[0])
                                        : requestGeneration({ ...generationConfig, count: "1" }, taskPrompt, { signal: runController.signal }).then((items) => items[0]),
                                runController.signal,
                            );
                            updateGenerationProgress(targetId, runController, { stage: "save" });
                            const uploaded = await uploadImage(image.dataUrl);
                            runController.signal.throwIfAborted();
                            row.overviewUrls[imageIndex] = uploaded.url;
                            const imageSize = fitNodeSize(uploaded.width, uploaded.height, imageConfig.width, imageConfig.height);
                            setNodes((prev) =>
                                prev.map((node) =>
                                    node.id === targetId
                                        ? {
                                              ...node,
                                              width: imageSize.width,
                                              height: imageSize.height,
                                              metadata: { ...node.metadata, ...imageMetadata(uploaded), prompt: taskPrompt, references: generationReferenceUrls(context) },
                                          }
                                        : node,
                                ),
                            );
                            hasSuccess = true;
                        } catch (error) {
                            if (isGenerationCanceled(error)) return;
                            const errorDetails = generationErrorMessage(error, { projectId, nodeId: targetId, model: generationConfig.model });
                            if (!firstError) firstError = errorDetails;
                            hasFailure = true;
                            setNodes((prev) => prev.map((node) => (node.id === targetId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails } } : node)));
                        } finally {
                            finishGenerationRequest(targetId, runController);
                            completedTasks += 1;
                            updateGenerationProgress(nodeId, runController, { completed: completedTasks });
                            if (sequentialBatch && taskIndex < tasks.length - 1 && !runController.signal.aborted) await waitForBatchDelay(900, runController.signal);
                        }
                    });
                    updateGenerationProgress(nodeId, runController, { stage: "save" });
                    runController.signal.throwIfAborted();
                    await Promise.all(rows.map((row) => saveImageOverview(row.rootId, row.overviewUrls, firstError)));
                    setNodes((prev) => rows.reduce((current, row) => alignNodeRow(current, [row.rootId, ...row.targetIds], row.position, rowGap), prev));
                    if (runController.signal.aborted) return;
                    if (hasFailure) message.error(hasSuccess ? "部分生成失败，请查看失败节点或诊断日志" : firstError || "生成失败，请查看诊断日志");
                    setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: hasSuccess ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR, errorDetails: hasSuccess ? undefined : firstError } } : node)));
                    return;
                }

                if (mode === "image") {
                    const perTaskCount = getGenerationCount(generationConfig.count);
                    const taskContexts = generationContexts.flatMap((context) => Array.from({ length: perTaskCount }, () => context));
                    const count = taskContexts.length;
                    const isConfigNode = sourceNode?.type === CanvasNodeType.Config;
                    const isImageNode = sourceNode?.type === CanvasNodeType.Image;
                    const isEmptyImageNode = isImageNode && !sourceNode?.metadata?.content;
                    const sourceReference =
                        isImageNode && sourceNode?.metadata?.content
                            ? [{ id: sourceNode.id, name: `${sourceNode.title || sourceNode.id}.png`, type: sourceNode.metadata.mimeType || "image/png", dataUrl: sourceNode.metadata.content, storageKey: sourceNode.metadata.storageKey }]
                            : [];
                    const referenceImages = sourceReference.length ? sourceReference : generationContext.referenceImages;
                    const generationType = referenceImages.length ? ("edit" as const) : ("generation" as const);
                    const generationMetadata = buildImageGenerationMetadata(generationType, generationConfig, count, referenceImages);
                    const parentConfig = NODE_DEFAULT_SIZE[isConfigNode ? CanvasNodeType.Config : isImageNode ? CanvasNodeType.Image : CanvasNodeType.Text];
                    const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
                    const parentPosition = sourceNode?.position || { x: 0, y: 0 };
                    const gap = 96;
                    const rowGap = 36;
                    const outputPosition = sourceNode ? nextGeneratedRowPosition(sourceNode, nodesRef.current, connectionsRef.current, CanvasNodeType.Image, imageConfig.height) : { x: parentPosition.x + parentConfig.width + gap, y: parentPosition.y };
                    const rootId = isEmptyImageNode ? nodeId : nanoid();
                    const childIds = count > 1 ? Array.from({ length: count }, () => nanoid()) : [];
                    const targetIds = count > 1 ? childIds : [rootId];
                    pendingChildIds = isEmptyImageNode ? childIds : [rootId, ...childIds];
                    const rootNode: CanvasNodeData = {
                        id: rootId,
                        type: CanvasNodeType.Image,
                        title: count > 1 ? t("canvas.node.batchOverview") : effectivePrompt.slice(0, 32) || "Generated Image",
                        position: {
                            x: isEmptyImageNode ? parentPosition.x : outputPosition.x,
                            y: isEmptyImageNode ? parentPosition.y : outputPosition.y,
                        },
                        width: isEmptyImageNode ? sourceNode?.width || imageConfig.width : imageConfig.width,
                        height: isEmptyImageNode ? sourceNode?.height || imageConfig.height : imageConfig.height,
                        metadata: {
                            prompt: effectivePrompt,
                            status: NODE_STATUS_LOADING,
                            isBatchRoot: count > 1,
                            batchChildIds: count > 1 ? childIds : undefined,
                            batchUsesReferenceImages: referenceImages.length > 0,
                            ...generationMetadata,
                            imageBatchExpanded: count > 1 ? true : undefined,
                        },
                    };
                    const childNodes: CanvasNodeData[] = childIds.map((id, index) => ({
                        id,
                        type: CanvasNodeType.Image,
                        title: effectivePrompt.slice(0, 32) || "Generated Image",
                        position: {
                            x: rootNode.position.x + rootNode.width + rowGap + index * (imageConfig.width + rowGap),
                            y: rootNode.position.y,
                        },
                        width: imageConfig.width,
                        height: imageConfig.height,
                        metadata: { prompt: effectivePrompt, status: NODE_STATUS_LOADING, batchRootId: rootId, ...generationMetadata },
                    }));
                    const batchConnections = [...(isEmptyImageNode ? [] : [{ id: nanoid(), fromNodeId: nodeId, toNodeId: rootId }]), ...childIds.map((childId) => ({ id: nanoid(), fromNodeId: rootId, toNodeId: childId }))];

                    setNodes((prev) => [
                        ...prev.map((node) =>
                            node.id === nodeId
                                ? isConfigNode
                                    ? {
                                          ...node,
                                          metadata: { ...node.metadata, status: NODE_STATUS_LOADING, errorDetails: undefined },
                                      }
                                    : isEmptyImageNode
                                      ? {
                                            ...node,
                                            position: rootNode.position,
                                            width: rootNode.width,
                                            height: rootNode.height,
                                            title: rootNode.title,
                                            metadata: { ...node.metadata, ...rootNode.metadata, errorDetails: undefined },
                                        }
                                      : isImageNode
                                        ? {
                                              ...node,
                                              metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS, errorDetails: undefined },
                                          }
                                        : {
                                              ...node,
                                              type: CanvasNodeType.Text,
                                              title: prompt.slice(0, 32) || "Prompt",
                                              width: parentConfig.width,
                                              height: parentConfig.height,
                                              metadata: { ...node.metadata, content: prompt, prompt, status: NODE_STATUS_SUCCESS, fontSize: 14, errorDetails: undefined },
                                          }
                                : node,
                        ),
                        ...(isEmptyImageNode ? [] : [rootNode]),
                        ...childNodes,
                    ]);
                    setConnections((prev) => [...prev, ...batchConnections]);
                    setSelectedNodeIds(new Set([nodeId]));
                    setSelectedConnectionId(null);
                    setDialogNodeId(nodeId);

                    const controller = runController;
                    targetIds.forEach((targetId) => startGenerationRequest(targetId, nodeId, nodeId, controller));
                    if (count > 1) startGenerationRequest(rootId, nodeId, nodeId, controller);
                    let completedTasks = 0;
                    updateGenerationProgress(nodeId, controller, { stage: "wait", ...(count > 1 ? { total: count, completed: 0 } : {}) });
                    let hasSuccess = false;
                    let hasFailure = false;
                    let firstError = "";
                    const overviewUrls = new Array<string>(count);
                    await runBatchTasks(
                        targetIds.map((targetId, index) => ({ targetId, context: taskContexts[index] || generationContext })),
                        false,
                        async ({ targetId, context }, taskIndex) => {
                            try {
                                const taskReferences = sourceReference.length ? sourceReference : context.referenceImages;
                                const taskPrompt = context.prompt.trim();
                                updateGenerationProgress(targetId, controller, { stage: "wait" });
                                const image = await runBatchRequestWithRetry(
                                    () =>
                                        taskReferences.length
                                            ? requestEdit({ ...generationConfig, count: "1" }, taskPrompt, taskReferences, undefined, { signal: controller.signal }).then((items) => items[0])
                                            : requestGeneration({ ...generationConfig, count: "1" }, taskPrompt, { signal: controller.signal }).then((items) => items[0]),
                                    controller.signal,
                                );
                                updateGenerationProgress(targetId, controller, { stage: "save" });
                                if (count === 1) updateGenerationProgress(nodeId, controller, { stage: "save" });
                                const uploaded = await uploadImage(image.dataUrl);
                                controller.signal.throwIfAborted();
                                if (count > 1) overviewUrls[taskIndex] = uploaded.url;
                                const imageSize = fitNodeSize(uploaded.width, uploaded.height, imageConfig.width, imageConfig.height);
                                setNodes((prev) => {
                                    return prev.map((node) => {
                                        if (node.id !== targetId) return node;
                                        if (node.id === targetId)
                                            return {
                                                ...node,
                                                width: imageSize.width,
                                                height: imageSize.height,
                                                metadata: { ...node.metadata, ...imageMetadata(uploaded), prompt: taskPrompt, references: generationReferenceUrls(context) },
                                            };
                                        return node;
                                    });
                                });
                                hasSuccess = true;
                                return true;
                            } catch (error) {
                                if (isGenerationCanceled(error)) return false;
                                const errorDetails = generationErrorMessage(error, { projectId, nodeId: targetId, model: generationConfig.model });
                                if (!firstError) firstError = errorDetails;
                                hasFailure = true;
                                setNodes((prev) => prev.map((node) => (node.id === targetId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails } } : node)));
                            } finally {
                                if (targetId !== nodeId) finishGenerationRequest(targetId, controller);
                                completedTasks += 1;
                                updateGenerationProgress(nodeId, controller, { completed: completedTasks });
                                if (sequentialBatch && taskIndex < targetIds.length - 1 && !controller.signal.aborted) await waitForBatchDelay(900, controller.signal);
                            }
                            return false;
                        },
                    );
                    if (count > 1) {
                        controller.signal.throwIfAborted();
                        updateGenerationProgress(nodeId, controller, { stage: "save" });
                        await saveImageOverview(rootId, overviewUrls, firstError);
                        setNodes((prev) => alignNodeRow(prev, [rootId, ...childIds], rootNode.position, rowGap));
                    }
                    if (controller.signal.aborted) {
                        setNodes((prev) => prev.map((node) => (node.id === nodeId && isConfigNode && node.metadata?.status === NODE_STATUS_LOADING ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_IDLE, errorDetails: undefined } } : node)));
                        return;
                    }
                    if (hasFailure) {
                        message.error(hasSuccess ? "部分生成失败，请查看失败节点或诊断日志" : firstError || "生成失败，请查看诊断日志");
                    }
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === nodeId && (isConfigNode || sourceNode?.type === CanvasNodeType.Group)
                                ? { ...node, metadata: { ...node.metadata, status: hasSuccess ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR, errorDetails: hasSuccess ? undefined : firstError || "生成失败，请查看诊断日志" } }
                                : node,
                        ),
                    );
                    return;
                }

                if (mode === "video") {
                    const spec = nodeSizeFromRatio(generationConfig.size, NODE_DEFAULT_SIZE[CanvasNodeType.Video].width, NODE_DEFAULT_SIZE[CanvasNodeType.Video].height) || NODE_DEFAULT_SIZE[CanvasNodeType.Video];
                    const isEmptyVideoNode = generationContexts.length === 1 && sourceNode?.type === CanvasNodeType.Video && !sourceNode.metadata?.content;
                    const parent = sourceNode?.position || { x: 0, y: 0 };
                    const outputPosition = sourceNode ? nextGeneratedRowPosition(sourceNode, nodesRef.current, connectionsRef.current, CanvasNodeType.Video, spec.height) : parent;
                    const videoIds = generationContexts.map((_, index) => (isEmptyVideoNode && index === 0 ? nodeId : nanoid()));
                    const videoNodes: CanvasNodeData[] = videoIds.map((videoId, index) => ({
                        id: videoId,
                        type: CanvasNodeType.Video,
                        title: generationContexts[index].prompt.slice(0, 32) || "Generated Video",
                        position: isEmptyVideoNode ? sourceNode.position : { x: outputPosition.x + index * (spec.width + 36), y: outputPosition.y },
                        width: isEmptyVideoNode ? sourceNode.width : spec.width,
                        height: isEmptyVideoNode ? sourceNode.height : spec.height,
                        metadata: {
                            prompt: generationContexts[index].prompt,
                            status: NODE_STATUS_LOADING,
                            model: generationConfig.model,
                            size: generationConfig.size,
                            seconds: generationConfig.videoSeconds,
                            vquality: generationConfig.vquality,
                            generateAudio: generationConfig.videoGenerateAudio,
                            watermark: generationConfig.videoWatermark,
                            references: generationReferenceUrls(generationContexts[index]),
                        },
                    }));
                    pendingChildIds = videoIds;
                    setNodes((prev) =>
                        isEmptyVideoNode
                            ? prev.map((node) => (node.id === nodeId ? { ...node, ...videoNodes[0] } : node))
                            : [...prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_LOADING } } : node)), ...videoNodes],
                    );
                    if (!isEmptyVideoNode) setConnections((prev) => [...prev, ...videoIds.map((videoId) => ({ id: nanoid(), fromNodeId: nodeId, toNodeId: videoId }))]);
                    let videoSuccesses = 0;
                    await runBatchTasks(
                        videoIds.map((videoId, index) => ({ videoId, context: generationContexts[index] })),
                        sequentialBatch,
                        async ({ videoId, context }, taskIndex) => {
                            const controller = startGenerationRequest(videoId, nodeId, nodeId, runController);
                            try {
                                const video = await storeGeneratedVideo(
                                    await runBatchRequestWithRetry(
                                        () => requestVideoGeneration(generationConfig, context.prompt.trim(), context.referenceImages, context.referenceVideos, context.referenceAudios, { signal: controller.signal }),
                                        controller.signal,
                                    ),
                                );
                                const videoSize = fitNodeSize(video.width || spec.width, video.height || spec.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                                videoSuccesses += 1;
                                setNodes((prev) =>
                                    prev.map((node) =>
                                        node.id === videoId
                                            ? {
                                                  ...node,
                                                  width: isEmptyVideoNode ? node.width : videoSize.width,
                                                  height: isEmptyVideoNode ? node.height : videoSize.height,
                                                  position: isEmptyVideoNode ? node.position : { x: node.position.x + node.width / 2 - videoSize.width / 2, y: node.position.y + node.height / 2 - videoSize.height / 2 },
                                                  metadata: {
                                                      ...node.metadata,
                                                      ...videoMetadata(video),
                                                      prompt: context.prompt.trim(),
                                                      model: generationConfig.model,
                                                      size: generationConfig.size,
                                                      seconds: generationConfig.videoSeconds,
                                                      vquality: generationConfig.vquality,
                                                      generateAudio: generationConfig.videoGenerateAudio,
                                                      watermark: generationConfig.videoWatermark,
                                                      references: generationReferenceUrls(context),
                                                  },
                                              }
                                            : node,
                                    ),
                                );
                            } catch (error) {
                                if (!isGenerationCanceled(error)) {
                                    const errorDetails = generationErrorMessage(error, { projectId, nodeId: videoId, model: generationConfig.model });
                                    setNodes((prev) => prev.map((node) => (node.id === videoId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails } } : node)));
                                }
                            } finally {
                                finishGenerationRequest(videoId, controller);
                                if (sequentialBatch && taskIndex < videoIds.length - 1 && !controller.signal.aborted) await waitForBatchDelay(900, controller.signal);
                            }
                        },
                    );
                    setNodes((prev) => prev.map((node) => (node.id === nodeId && sourceNode?.type === CanvasNodeType.Config ? { ...node, metadata: { ...node.metadata, status: videoSuccesses ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR } } : node)));
                    return;
                }

                if (mode === "audio") {
                    const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                    const isEmptyAudioNode = sourceNode?.type === CanvasNodeType.Audio && !sourceNode.metadata?.content;
                    const audioId = isEmptyAudioNode ? nodeId : nanoid();
                    const parent = sourceNode?.position || { x: 0, y: 0 };
                    const audioNode: CanvasNodeData = {
                        id: audioId,
                        type: CanvasNodeType.Audio,
                        title: effectivePrompt.slice(0, 32) || "Generated Audio",
                        position: isEmptyAudioNode ? sourceNode.position : { x: parent.x + (sourceNode?.width || spec.width) + 96, y: parent.y + ((sourceNode?.height || spec.height) - spec.height) / 2 },
                        width: isEmptyAudioNode ? sourceNode.width : spec.width,
                        height: isEmptyAudioNode ? sourceNode.height : spec.height,
                        metadata: { prompt: effectivePrompt, status: NODE_STATUS_LOADING, ...buildAudioGenerationMetadata(generationConfig) },
                    };
                    pendingChildIds = [audioId];
                    setNodes((prev) =>
                        isEmptyAudioNode
                            ? prev.map((node) => (node.id === nodeId ? { ...node, ...audioNode } : node))
                            : [...prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS } } : node)), audioNode],
                    );
                    if (!isEmptyAudioNode) setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: nodeId, toNodeId: audioId }]);
                    const controller = startGenerationRequest(audioId, nodeId, nodeId, runController);
                    try {
                        const audio = await storeGeneratedAudio(await requestAudioGeneration(generationConfig, effectivePrompt, { signal: controller.signal }), generationConfig.audioFormat);
                        setNodes((prev) => prev.map((node) => (node.id === audioId ? { ...node, metadata: { ...node.metadata, ...audioMetadata(audio), prompt: effectivePrompt, ...buildAudioGenerationMetadata(generationConfig) } } : node)));
                    } finally {
                        finishGenerationRequest(audioId, controller);
                    }
                    return;
                }

                let streamed = "";
                const isConfigNode = sourceNode?.type === CanvasNodeType.Config;
                const textCount = isConfigNode ? getGenerationCount(generationConfig.count) : 1;
                const parentConfig = NODE_DEFAULT_SIZE[isConfigNode ? CanvasNodeType.Config : CanvasNodeType.Text];
                const textConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Text];
                const parentPosition = sourceNode?.position || { x: 0, y: 0 };
                const childIds = isConfigNode || editingTextNode ? Array.from({ length: textCount }, () => nanoid()) : [];
                pendingChildIds = childIds;
                if (isConfigNode || editingTextNode) {
                    const childNodes: CanvasNodeData[] = childIds.map((id, index) => ({
                        id,
                        type: CanvasNodeType.Text,
                        title: effectivePrompt.slice(0, 32) || "Generated Text",
                        position: {
                            x: parentPosition.x + parentConfig.width + 96 + index * (textConfig.width + 36),
                            y: parentPosition.y,
                        },
                        width: textConfig.width,
                        height: textConfig.height,
                        metadata: { prompt: effectivePrompt, status: NODE_STATUS_LOADING, fontSize: 14, model: generationConfig.model, reasoningEffort: generationConfig.reasoningEffort },
                    }));
                    setNodes((prev) => [...prev.map((node) => (node.id === nodeId && isConfigNode ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_LOADING, errorDetails: undefined } } : node)), ...childNodes]);
                    setConnections((prev) => [...prev, ...childIds.map((childId) => ({ id: nanoid(), fromNodeId: nodeId, toNodeId: childId }))]);
                }

                const controller = runController;
                const textTargetIds = childIds.length ? childIds : [nodeId];
                textTargetIds.forEach((targetNodeId) => startGenerationRequest(targetNodeId, nodeId, nodeId, controller));
                const answers = await Promise.all(
                    textTargetIds.map((targetNodeId) => {
                        let localStreamed = "";
                        return requestImageQuestion(
                            generationConfig,
                            buildNodeResponseMessages({ ...generationContext, prompt: effectivePrompt }),
                            (text) => {
                                localStreamed = text;
                                streamed = text;
                                if (isConfigNode) return;
                                setNodes((prev) => prev.map((node) => (node.id === targetNodeId ? { ...node, type: CanvasNodeType.Text, metadata: { ...node.metadata, content: text, status: NODE_STATUS_LOADING } } : node)));
                            },
                            { signal: controller.signal },
                        )
                            .then((answer) => ({ nodeId: targetNodeId, content: answer || localStreamed }))
                            .finally(() => finishGenerationRequest(targetNodeId, controller));
                    }),
                );
                if (controller.signal.aborted) return;
                const answerByNodeId = new Map(answers.map((item) => [item.nodeId, item.content]));
                setNodes((prev) =>
                    prev.map((node) =>
                        childIds.includes(node.id)
                            ? { ...node, metadata: { ...node.metadata, content: answerByNodeId.get(node.id) || streamed, status: NODE_STATUS_SUCCESS } }
                            : node.id === nodeId && isConfigNode
                              ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS } }
                              : node.id === nodeId && !editingTextNode
                                ? {
                                      ...node,
                                      type: CanvasNodeType.Text,
                                      title: prompt.slice(0, 32) || "Generated Text",
                                      metadata: { ...node.metadata, content: answerByNodeId.get(node.id) || streamed, model: generationConfig.model, reasoningEffort: generationConfig.reasoningEffort, status: NODE_STATUS_SUCCESS },
                                  }
                                : node,
                    ),
                );
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = generationErrorMessage(error, { projectId, nodeId: nodeId, model: generationConfig.model });
                message.error(errorDetails);
                setNodes((prev) =>
                    prev.map((node) => (node.id === nodeId || pendingChildIds.includes(node.id) ? (node.id === nodeId && !markSourceStatus ? node : { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails } }) : node)),
                );
            } finally {
                finishGenerationRun(runController);
            }
        },
        [effectiveConfig, finishGenerationRequest, finishGenerationRun, isAiConfigReady, message, modal, openConfigDialog, projectId, startGenerationRequest, t, updateGenerationProgress],
    );
    useEffect(() => {
        generateNodeRef.current = handleGenerateNode;
    }, [handleGenerateNode]);

    const handleRetryNode = useCallback(
        async (node: CanvasNodeData) => {
            const sourceNode = findRetrySourceNode(node.id, nodesRef.current, connectionsRef.current) || node;
            if (node.metadata?.imageGenerationProvider === "codex") {
                if (sourceNode.type !== CanvasNodeType.Config || sourceNode.metadata?.imageGenerationProvider !== "codex") {
                    message.warning("请从上游生成配置重新发起 Codex 生图。");
                    return;
                }
                await handleGenerateNode(sourceNode.id, "image", sourceNode.metadata.composerContent ?? sourceNode.metadata.prompt ?? "", node.id);
                return;
            }
            const batchRoot = node.metadata?.batchRootId ? nodesRef.current.find((item) => item.id === node.metadata?.batchRootId) : null;
            const savedImageMetadata = node.type === CanvasNodeType.Image ? { ...batchRoot?.metadata, ...node.metadata } : undefined;
            const hasSavedImageMetadata = Boolean(savedImageMetadata?.generationType);
            const generationConfig =
                hasSavedImageMetadata && savedImageMetadata
                    ? {
                          ...effectiveConfig,
                          model: savedImageMetadata.model || effectiveConfig.imageModel || effectiveConfig.model,
                          quality: savedImageMetadata.quality || effectiveConfig.quality,
                          imageResolution: savedImageMetadata.imageResolution || effectiveConfig.imageResolution,
                          size: savedImageMetadata.size || effectiveConfig.size,
                          background: savedImageMetadata.background ?? effectiveConfig.background,
                          count: "1",
                      }
                    : { ...buildGenerationConfig(effectiveConfig, sourceNode, node.type === CanvasNodeType.Text ? "text" : node.type === CanvasNodeType.Video ? "video" : node.type === CanvasNodeType.Audio ? "audio" : "image"), count: "1" };
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }

            const context = hasSavedImageMetadata ? null : await hydrateNodeGenerationContext(buildNodeGenerationContext(sourceNode.id, nodesRef.current, connectionsRef.current, sourceNode.metadata?.prompt || node.metadata?.prompt || ""));
            const prompt = (savedImageMetadata?.prompt || context?.prompt || "").trim();
            if (!prompt) {
                message.warning(t("canvas.projectPage.retryPromptMissing"));
                return;
            }
            const generationType = savedImageMetadata?.generationType;
            const useReferenceImages = generationType ? generationType === "edit" : Boolean(context?.referenceImages.length);
            const retryReferenceImages =
                hasSavedImageMetadata && savedImageMetadata ? await resolveMetadataReferences(savedImageMetadata) : useReferenceImages ? (context?.referenceImages.length ? context.referenceImages : sourceNodeReferenceImages(batchRoot || sourceNode)) : [];
            if (useReferenceImages && !retryReferenceImages) {
                const errorDetails = generationErrorMessage(new Error("重试所需的参考图片已缺失，请重新导入参考图片后生成"), { projectId, nodeId: node.id, model: generationConfig.model });
                message.error(errorDetails);
                setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
                return;
            }
            const retryImages = retryReferenceImages || [];

            setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_LOADING, errorDetails: undefined } } : item)));
            const controller = startGenerationRequest(node.id, sourceNode.id, node.id);

            try {
                if (node.type === CanvasNodeType.Text) {
                    if (!context) return;
                    let streamed = "";
                    const answer = await requestImageQuestion(
                        generationConfig,
                        buildNodeResponseMessages({ ...context, prompt }),
                        (text) => {
                            streamed = text;
                            setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, type: CanvasNodeType.Text, metadata: { ...item.metadata, content: text, status: NODE_STATUS_LOADING } } : item)));
                        },
                        { signal: controller.signal },
                    );
                    setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, type: CanvasNodeType.Text, metadata: { ...item.metadata, content: answer || streamed, prompt, status: NODE_STATUS_SUCCESS } } : item)));
                    return;
                }
                if (node.type === CanvasNodeType.Video) {
                    const video = await storeGeneratedVideo(await requestVideoGeneration(generationConfig, prompt, retryImages, context?.referenceVideos || [], context?.referenceAudios || [], { signal: controller.signal }));
                    const videoSize = fitNodeSize(video.width || node.width, video.height || node.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                    setNodes((prev) =>
                        prev.map((item) =>
                            item.id === node.id
                                ? {
                                      ...item,
                                      width: videoSize.width,
                                      height: videoSize.height,
                                      position: { x: item.position.x + item.width / 2 - videoSize.width / 2, y: item.position.y + item.height / 2 - videoSize.height / 2 },
                                      metadata: {
                                          ...item.metadata,
                                          ...videoMetadata(video),
                                          prompt,
                                          model: generationConfig.model,
                                          size: generationConfig.size,
                                          seconds: generationConfig.videoSeconds,
                                          vquality: generationConfig.vquality,
                                          generateAudio: generationConfig.videoGenerateAudio,
                                          watermark: generationConfig.videoWatermark,
                                      },
                                  }
                                : item,
                        ),
                    );
                    return;
                }
                if (node.type === CanvasNodeType.Audio) {
                    const audio = await storeGeneratedAudio(await requestAudioGeneration(generationConfig, prompt, { signal: controller.signal }), generationConfig.audioFormat);
                    setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, ...audioMetadata(audio), prompt, ...buildAudioGenerationMetadata(generationConfig) } } : item)));
                    return;
                }

                updateGenerationProgress(node.id, controller, { stage: "wait" });
                const image = useReferenceImages
                    ? await requestEdit(generationConfig, prompt, retryImages, undefined, { signal: controller.signal }).then((items) => items[0])
                    : await requestGeneration(generationConfig, prompt, { signal: controller.signal }).then((items) => items[0]);
                updateGenerationProgress(node.id, controller, { stage: "save" });
                const uploadedImage = await uploadImage(image.dataUrl);
                controller.signal.throwIfAborted();
                const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
                const imageSize = fitNodeSize(uploadedImage.width, uploadedImage.height, imageConfig.width, imageConfig.height);
                const generationMetadata = savedImageMetadata?.generationType
                    ? {
                          generationType: savedImageMetadata.generationType,
                          model: generationConfig.model,
                          size: generationConfig.size,
                          quality: generationConfig.quality,
                          imageResolution: generationConfig.imageResolution,
                          ...(generationConfig.background ? { background: generationConfig.background } : {}),
                          count: savedImageMetadata.count || 1,
                          references: savedImageMetadata.references,
                      }
                    : buildImageGenerationMetadata(useReferenceImages ? "edit" : "generation", generationConfig, 1, retryImages);
                setNodes((prev) =>
                    prev.map((item) =>
                        item.id === node.id
                            ? {
                                  ...item,
                                  type: CanvasNodeType.Image,
                                  width: imageSize.width,
                                  height: imageSize.height,
                                  metadata: { ...item.metadata, ...imageMetadata(uploadedImage), prompt, ...generationMetadata },
                              }
                            : item,
                    ),
                );
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = generationErrorMessage(error, { projectId, nodeId: node.id, model: generationConfig.model });
                message.error(errorDetails);
                setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
            } finally {
                finishGenerationRequest(node.id, controller);
            }
        },
        [effectiveConfig, finishGenerationRequest, handleGenerateNode, isAiConfigReady, message, openConfigDialog, projectId, startGenerationRequest, t],
    );

    const generateImageFromTextNode = useCallback(
        (node: CanvasNodeData) => {
            const prompt = (node.metadata?.content || node.metadata?.prompt || "").trim();
            if (!prompt) {
                message.warning(t("canvas.projectPage.emptyTextImage"));
                return;
            }
            const sourceNode = nodesRef.current.find((item) => item.id === node.id);
            if (!sourceNode) return;
            const nodeSize = getNodeSpec(CanvasNodeType.Config);
            const configNode = createCanvasNode(
                CanvasNodeType.Config,
                {
                    x: sourceNode.position.x + sourceNode.width + 96 + nodeSize.width / 2,
                    y: sourceNode.position.y + sourceNode.height / 2,
                },
                { ...rememberedConfigMetadata(nodesRef.current, effectiveConfig), generationMode: "image", prompt: "" },
            );
            const connection = { id: nanoid(), fromNodeId: sourceNode.id, toNodeId: configNode.id };
            const nextNodes = nodesRef.current.map((item) => (item.id === sourceNode.id ? { ...item, metadata: { ...item.metadata, content: prompt, prompt, status: NODE_STATUS_SUCCESS } } : item)).concat(configNode);
            const nextConnections = [...connectionsRef.current, connection];
            nodesRef.current = nextNodes;
            connectionsRef.current = nextConnections;
            setNodes(() => nextNodes);
            setConnections(nextConnections);
            setSelectedNodeIds(new Set([configNode.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(configNode.id);
        },
        [effectiveConfig, message, t],
    );

    const insertAssistantImage = useCallback(
        async (image: CanvasAssistantImage) => {
            const storedImage = image.storageKey ? { url: image.dataUrl, storageKey: image.storageKey, width: 1, height: 1, bytes: 0, mimeType: "image/png" } : await uploadImage(image.dataUrl);
            const meta = storedImage.width === 1 && storedImage.height === 1 ? await readImageMeta(storedImage.url) : storedImage;
            const config = fitNodeSize(meta.width, meta.height);
            const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
            const id = `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const node: CanvasNodeData = {
                id,
                type: CanvasNodeType.Image,
                title: image.prompt.slice(0, 32) || "Generated Image",
                position: { x: center.x - config.width / 2, y: center.y - config.height / 2 },
                width: config.width,
                height: config.height,
                metadata: { ...imageMetadata({ ...storedImage, width: meta.width, height: meta.height }), prompt: image.prompt },
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([id]));
            setSelectedConnectionId(null);
            setDialogNodeId(id);
        },
        [screenToCanvas, size.height, size.width],
    );

    const insertAssistantText = useCallback(
        (text: string, title?: string) => {
            const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
            const node = {
                ...createCanvasNode(CanvasNodeType.Text, center, { content: text, status: NODE_STATUS_SUCCESS }),
                title: title || text.slice(0, 32) || "Assistant Text",
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([node.id]));
            setSelectedConnectionId(null);
        },
        [screenToCanvas, size.height, size.width],
    );

    const handleAssetInsert = useCallback(
        (payload: InsertAssetPayload) => {
            if (payload.kind === "text") {
                insertAssistantText(payload.content, payload.title);
            } else if (payload.kind === "video") {
                const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Video];
                const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
                const id = `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                const nextSize = fitNodeSize(payload.width || spec.width, payload.height || spec.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                setNodes((prev) => [
                    ...prev,
                    {
                        id,
                        type: CanvasNodeType.Video,
                        title: payload.title,
                        position: { x: center.x - nextSize.width / 2, y: center.y - nextSize.height / 2 },
                        width: nextSize.width,
                        height: nextSize.height,
                        metadata: { content: payload.url, storageKey: payload.storageKey, status: NODE_STATUS_SUCCESS, naturalWidth: payload.width, naturalHeight: payload.height },
                    },
                ]);
                setSelectedNodeIds(new Set([id]));
            } else {
                insertAssistantImage({ id: `asset-${Date.now()}`, prompt: payload.title, dataUrl: payload.dataUrl, storageKey: payload.storageKey });
            }
            setAssetPickerOpen(false);
        },
        [insertAssistantImage, insertAssistantText, screenToCanvas, size.height, size.width],
    );

    // Memoize every callback and render function passed to CanvasNode.
    // CanvasNode uses React.memo, but new prop references would invalidate it on every render and rerender every node
    // during click, hover, or viewport changes, which is especially expensive for Markdown. These useCallback values
    // and their memoized map/handler dependencies remain stable during interaction, so unchanged nodes do not rerender.
    const handleNodeHoverStart = useCallback((nodeId: string) => {
        if (nodeDraggingRef.current) return;
        setHoveredNodeId(nodeId);
    }, []);
    const handleNodeHoverEnd = useCallback((nodeId: string) => {
        setHoveredNodeId((current) => (current === nodeId ? null : current));
    }, []);
    const handleNodeViewImage = useCallback((node: CanvasNodeData) => setPreviewNodeId(node.id), []);
    const handleNodeRetry = useCallback((node: CanvasNodeData) => void handleRetryNode(node), [handleRetryNode]);
    const handleNodeContextMenu = useCallback((event: ReactMouseEvent, nodeId: string) => {
        event.preventDefault();
        event.stopPropagation();
        setContextMenu({ type: "node", x: event.clientX, y: event.clientY, nodeId });
    }, []);

    const renderNodePanel = useCallback(
        (panelNode: CanvasNodeData) =>
            getNodeDefinition(panelNode.type)?.Panel ? (
                renderPluginPanel(panelNode)
            ) : panelNode.type === CanvasNodeType.Config ? (
                <CanvasConfigComposer
                    value={panelNode.metadata?.composerContent ?? panelNode.metadata?.prompt ?? ""}
                    inputs={[...(panelNode.metadata?.batchEnabled ? buildElementGroupMentionInputs(generationGroupsById.get(panelNode.id) || []) : []), ...(configInputsById.get(panelNode.id) || [])]}
                    groups={generationGroupsById.get(panelNode.id) || []}
                    onChange={(composerContent) => handleConfigNodeChange(panelNode.id, { composerContent })}
                    onClose={() => setDialogNodeId(null)}
                />
            ) : panelNode.type === CanvasNodeType.Group ? (
                <CanvasConfigComposer
                    value={panelNode.metadata?.composerContent ?? panelNode.metadata?.prompt ?? ""}
                    inputs={configInputsById.get(panelNode.id) || []}
                    reorderable
                    onReorder={(ids) => setNodes((current) => reorderElementGroup(current, panelNode.id, ids))}
                    onChange={(composerContent) => handleConfigNodeChange(panelNode.id, { composerContent, prompt: composerContent })}
                    onClose={() => setDialogNodeId(null)}
                    footer={
                        <CanvasElementGroupControls
                            node={panelNode}
                            isRunning={runningNodeIds.has(panelNode.id)}
                            canGenerate={Boolean((panelNode.metadata?.composerContent ?? panelNode.metadata?.prompt ?? "").trim())}
                            onConfigChange={handleConfigNodeChange}
                            onGenerate={handleGenerateNode}
                            onStop={confirmStopGeneration}
                        />
                    }
                />
            ) : (
                <CanvasNodePromptPanel
                    node={panelNode}
                    isRunning={runningNodeIds.has(panelNode.id)}
                    mentionReferences={mentionReferencesByNodeId.get(panelNode.id) || EMPTY_REFERENCES}
                    onPromptChange={handleNodePromptChange}
                    onConfigChange={handleConfigNodeChange}
                    onGenerate={handleGenerateNode}
                    onStop={confirmStopGeneration}
                    modeOverride={getNodeDefinition(panelNode.type)?.useBuiltinPanel?.mode}
                    onImageSettingsOpenChange={(open) => {
                        setNodeImageSettingsOpen(open);
                        if (open) setToolbarNodeId(null);
                    }}
                />
            ),
        [configInputsById, confirmStopGeneration, generationGroupsById, handleConfigNodeChange, handleGenerateNode, handleNodePromptChange, mentionReferencesByNodeId, renderPluginPanel, runningNodeIds],
    );

    const renderNodeContentPanel = useCallback(
        (contentNode: CanvasNodeData) => {
            const groups = generationGroupsById.get(contentNode.id) || [];
            const mode = contentNode.metadata?.generationMode || "image";
            const combinationCount = cartesianGroupMembers(getBatchElementGroups(contentNode.id, nodesRef.current, connectionsRef.current, contentNode.metadata?.composerContent ?? contentNode.metadata?.prompt ?? "")).length;
            const batchTaskCount = combinationCount * (mode === "image" ? getGenerationCount(buildGenerationConfig(effectiveConfig, contentNode, mode).count) : 1);
            return (
                <CanvasConfigNodePanel
                    node={contentNode}
                    isRunning={runningNodeIds.has(contentNode.id)}
                    inputSummary={getInputSummary(configInputsById.get(contentNode.id) || [])}
                    groupCount={groups.length}
                    batchTaskCount={batchTaskCount}
                    onConfigChange={handleConfigNodeChange}
                    onComposerToggle={() => setDialogNodeId((current) => (current === contentNode.id ? null : contentNode.id))}
                    onStop={confirmStopGeneration}
                    onGenerate={(nodeId) => {
                        const target = nodesRef.current.find((item) => item.id === nodeId);
                        void handleGenerateNode(nodeId, target?.metadata?.generationMode || "image", target?.metadata?.composerContent ?? target?.metadata?.prompt ?? "");
                    }}
                />
            );
        },
        [configInputsById, confirmStopGeneration, effectiveConfig, generationGroupsById, handleConfigNodeChange, handleGenerateNode, runningNodeIds],
    );

    if (!projectLoaded) return <CanvasRefreshShell />;

    return (
        <main className="flex h-full min-h-0 overflow-hidden" style={{ background: theme.canvas.background, color: theme.node.text }}>
            <CanvasSidePanel nodes={nodes} selectedNodeIds={selectedNodeIds} onFocusNode={focusNode} onPreviewNode={setPreviewNodeId} onInsertAsset={handleAssetInsert} />
            <section className="relative min-w-0 flex-1 overflow-hidden">
                <CanvasTopBar
                    title={currentProject?.title || t("canvas.projectPage.untitledCanvas")}
                    titleDraft={titleDraft}
                    isTitleEditing={titleEditing}
                    onTitleDraftChange={setTitleDraft}
                    onStartTitleEditing={startTitleEditing}
                    onFinishTitleEditing={finishTitleEditing}
                    onCancelTitleEditing={() => setTitleEditing(false)}
                    canUndo={historyState.canUndo}
                    canRedo={historyState.canRedo}
                    onProjects={() => navigate(currentProject?.folderId ? `/canvas?folder=${encodeURIComponent(currentProject.folderId)}` : "/canvas")}
                    onCreateProject={createAndOpenProject}
                    onDeleteProject={deleteCurrentProject}
                    onExportProject={exportCurrentProject}
                    onImportImage={() => handleUploadRequest()}
                    onOpenPlugins={() => setPluginManagerOpen(true)}
                    onUndo={undoCanvas}
                    onRedo={redoCanvas}
                    agentOpen={agentPanelOpen}
                    compactAgentStatus={{ connected: localAgentConnected, enabled: localAgentEnabled, activity: localAgentActivity }}
                    onToggleAgent={toggleAgentPanel}
                />

                <InfiniteCanvas
                    containerRef={containerRef}
                    viewport={viewport}
                    tool={canvasTool}
                    backgroundMode={backgroundMode}
                    onViewportChange={(next) => {
                        setViewport(next);
                        setContextMenu(null);
                    }}
                    onCanvasMouseDown={handleCanvasMouseDown}
                    onCanvasDeselect={deselectCanvas}
                    onCanvasDoubleClick={(event) => {
                        setContextMenu(null);
                        setNodeCreatePosition(screenToCanvas(event.clientX, event.clientY));
                    }}
                    onContextMenu={preventCanvasContextMenu}
                    onDrop={handleDrop}
                >
                    {workflowGroups.map((group) => <CanvasWorkflowGroup key={group.id} group={group} selected={group.id === selectedWorkflowId} scale={viewport.k} onUpdate={(patch) => updateWorkflowGroup(group.id, patch)} onResize={setIsNodeResizing} />)}
                    <svg className="absolute left-0 top-0 h-[10000px] w-[10000px] overflow-visible" style={{ pointerEvents: "none", transform: "translateZ(0)", zIndex: 0 }}>
                        {visibleConnections.map((connection) => {
                                const from = nodeById.get(connection.fromNodeId);
                                const to = nodeById.get(connection.toNodeId);
                                if (!from || !to) return null;

                                return (
                                    <ConnectionPath
                                        key={connection.id}
                                        connection={connection}
                                        from={from}
                                        to={to}
                                        active={selectedConnectionId === connection.id || relatedHighlight.connectionIds.has(connection.id)}
                                        onSelect={() => {
                                            setSelectedConnectionId(connection.id);
                                            setSelectedNodeIds(new Set());
                                            setContextMenu(null);
                                        }}
                                        onContextMenu={(event) => {
                                            setSelectedConnectionId(connection.id);
                                            setSelectedNodeIds(new Set());
                                            setContextMenu({ type: "connection", x: event.clientX, y: event.clientY, connectionId: connection.id });
                                        }}
                                    />
                                );
                            })}
                        {connectingParams ? <ActiveConnectionPath node={nodeById.get(connectingParams.nodeId)} handle={connectingParams} mouseWorld={mouseWorld} target={connectionTargetNodeId ? nodeById.get(connectionTargetNodeId) : undefined} /> : null}
                    </svg>

                    {visibleNodes.map((node) => (
                        <CanvasNode
                            key={node.id}
                            data={node}
                            workflowLocked={workflowByMember.get(node.id)?.locked}
                            scale={viewport.k}
                            isSelected={selectedNodeIds.has(node.id)}
                            isRelated={relatedHighlight.nodeIds.has(node.id)}
                            isFocusRelated={activeNodeId === node.id}
                            isConnectionTarget={connectionTargetNodeId === node.id}
                            isConnecting={Boolean(connectingParams)}
                            editRequestNonce={editingNodeId === node.id ? editRequestNonce : 0}
                            showPanel={dialogNodeId === node.id && !selectionBox && !getNodeDefinition(node.type)?.hidePanel}
                            batchCount={batchChildCountById.get(node.id) || 0}
                            groupChildCount={groupChildCountById.get(node.id) || 0}
                            isGroupDropTarget={dropTargetGroupId === node.id}
                            batchExpanded={Boolean(node.metadata?.imageBatchExpanded)}
                            batchClosing={Boolean(node.metadata?.batchRootId && collapsingBatchIds.has(node.metadata.batchRootId))}
                            batchOpening={openingBatchIds.has(node.id)}
                            batchRecovering={collapsingBatchIds.has(node.id)}
                            batchMotion={batchMotionById.get(node.id)}
                            showImageInfo={showImageInfo}
                            mentionReferences={mentionReferencesByNodeId.get(node.id) || EMPTY_REFERENCES}
                            pluginHost={pluginHost}
                            registryVersion={nodeRegistryVersion}
                            renderPanel={renderNodePanel}
                            renderNodeContent={renderNodeContentPanel}
                            onMouseDown={handleNodeMouseDown}
                            onSelectCapture={handleNodeSelectCapture}
                            onHoverStart={handleNodeHoverStart}
                            onHoverEnd={handleNodeHoverEnd}
                            onConnectStart={handleConnectStart}
                            onResizeStart={handleNodeResizeStart}
                            onResize={handleNodeResize}
                            onResizeEnd={handleNodeResizeEnd}
                            onContentChange={handleNodeContentChange}
                            onTitleChange={handleNodeTitleChange}
                            onToggleBatch={toggleBatchExpanded}
                            onSetBatchPrimary={setBatchPrimary}
                            onRetry={handleNodeRetry}
                            onGenerateImage={generateImageFromTextNode}
                            onViewImage={handleNodeViewImage}
                            onContextMenu={handleNodeContextMenu}
                        />
                    ))}

                    {selectionBox ? (
                        <div
                            className="pointer-events-none absolute z-[100] border"
                            style={{
                                left: Math.min(selectionBox.startWorldX, selectionBox.currentWorldX),
                                top: Math.min(selectionBox.startWorldY, selectionBox.currentWorldY),
                                width: Math.abs(selectionBox.currentWorldX - selectionBox.startWorldX),
                                height: Math.abs(selectionBox.currentWorldY - selectionBox.startWorldY),
                                borderColor: theme.canvas.selectionStroke,
                                background: theme.canvas.selectionFill,
                            }}
                        />
                    ) : null}
                    {pendingConnectionCreate ? <ConnectionCreateMenu pending={pendingConnectionCreate} onCreate={(type) => createConnectedNode(type, pendingConnectionCreate)} onClose={cancelPendingConnectionCreate} /> : null}
                    {nodeCreatePosition ? (
                        <NodeCreateMenu
                            position={nodeCreatePosition}
                            onCreate={(type) => {
                                createNode(type, nodeCreatePosition);
                                setNodeCreatePosition(null);
                            }}
                            onClose={() => setNodeCreatePosition(null)}
                        />
                    ) : null}
                </InfiniteCanvas>

                <CanvasNodeHoverToolbar
                    node={isNodeDragging || isNodeResizing || nodeImageSettingsOpen ? null : toolbarNode}
                    viewport={viewport}
                    extraTools={toolbarNode ? buildNodeToolbarItems(toolbarNode) : undefined}
                    onKeep={keepNodeToolbar}
                    onLeave={hideNodeToolbar}
                    onInfo={(node) => setInfoNodeId(node.id)}
                    onEditText={openTextEditor}
                    onDecreaseFont={(node) => handleFontSizeChange(node.id, Math.max(10, (node.metadata?.fontSize || 14) - 2))}
                    onIncreaseFont={(node) => handleFontSizeChange(node.id, Math.min(32, (node.metadata?.fontSize || 14) + 2))}
                    onToggleDialog={(node) => setDialogNodeId((current) => (current === node.id ? null : node.id))}
                    onGenerateImage={generateImageFromTextNode}
                    onUpload={(node) => handleUploadRequest(node.id)}
                    onDownload={(node) => void downloadNodeImage(node)}
                    onSaveAsset={(node) => void saveNodeAsset(node)}
                    onMaskEdit={(node) => setMaskEditNodeId(node.id)}
                    onCrop={(node) => setCropNodeId(node.id)}
                    onSplit={(node) => setSplitNodeId(node.id)}
                    onUpscale={(node) => setUpscaleNodeId(node.id)}
                    onSuperResolve={(node) => setSuperResolveNodeId(node.id)}
                    onAngle={(node) => setAngleNodeId(node.id)}
                    onViewImage={(node) => setPreviewNodeId(node.id)}
                    onReversePrompt={createImageReversePromptNodes}
                    onRetry={(node) => void handleRetryNode(node)}
                    onToggleFreeResize={(node) => toggleNodeFreeResize(node.id)}
                    onDelete={(node) => deleteNodes(new Set([node.id]))}
                />

                <CanvasMultiSelectionToolbar
                    nodes={isNodeDragging || isNodeResizing || selectionBox || nodeImageSettingsOpen || selectedWorkflow ? [] : nodes.filter((node) => selectedNodeIds.has(node.id))}
                    hasMedia={selectedMediaNodes.length >= 2}
                    onGroup={createWorkflowGroup}
                    viewport={viewport}
                    downloading={selectedMediaDownloading}
                    onDownload={() => void downloadSelectedMedia()}
                    onDuplicate={duplicateSelectedMedia}
                />
                {selectedWorkflow && !isNodeDragging && !isNodeResizing ? <CanvasWorkflowGroupToolbar group={selectedWorkflow} viewport={viewport} onUpdate={(patch) => updateWorkflowGroup(selectedWorkflow.id, patch)} onCopy={() => duplicateWorkflowGroup(selectedWorkflow)} onUngroup={ungroupWorkflow} /> : null}

                <CanvasToolbar
                    selectedCount={selectedNodeIds.size}
                    canvasTool={canvasTool}
                    canUndo={historyState.canUndo}
                    canRedo={historyState.canRedo}
                    backgroundMode={backgroundMode}
                    showImageInfo={showImageInfo}
                    onAddImage={() => createNode(CanvasNodeType.Image)}
                    onAddVideo={() => createNode(CanvasNodeType.Video)}
                    onAddAudio={() => createNode(CanvasNodeType.Audio)}
                    onAddText={() => createNode(CanvasNodeType.Text)}
                    onAddConfig={() => createNode(CanvasNodeType.Config)}
                    onAddGroup={() => createNode(CanvasNodeType.Group)}
                    onAddExtensionNode={(type) => createNode(type)}
                    onUndo={undoCanvas}
                    onRedo={redoCanvas}
                    onUpload={() => handleUploadRequest()}
                    onDelete={() => deleteNodes(new Set(selectedNodeIds))}
                    onClear={() => setClearConfirmOpen(true)}
                    onCanvasToolChange={setCanvasTool}
                    onBackgroundModeChange={setBackgroundMode}
                    onShowImageInfoChange={setShowImageInfo}
                />

                {isMiniMapOpen ? <Minimap nodes={nodes} viewport={viewport} viewportSize={size} onViewportChange={setViewport} /> : null}

                <CanvasZoomControls scale={viewport.k} onScaleChange={setZoomScale} onReset={resetViewport} isMiniMapOpen={isMiniMapOpen} onToggleMiniMap={() => setIsMiniMapOpen((value) => !value)} onAutoArrange={autoArrangeCanvas} />

                {contextMenu ? (
                    <CanvasNodeContextMenu
                        menu={contextMenu}
                        onClose={() => setContextMenu(null)}
                        onDuplicate={() => {
                            if (contextMenu.type !== "node") return;
                            duplicateNode(contextMenu.nodeId);
                            setContextMenu(null);
                        }}
                        onDelete={() => {
                            if (contextMenu.type === "node") {
                                deleteNodes(new Set([contextMenu.nodeId]));
                            } else {
                                deleteConnection(contextMenu.connectionId);
                            }
                            setContextMenu(null);
                        }}
                    />
                ) : null}

                <input ref={imageInputRef} type="file" multiple accept="image/*,video/*,text/plain,.txt,audio/mpeg,audio/wav,audio/x-wav,.mp3,.wav" className="hidden" onChange={handleImageInputChange} />

                <CanvasNodeInfoModal node={infoNode} open={Boolean(infoNode)} onClose={() => setInfoNodeId(null)} />
                <CanvasPluginManagerModal open={pluginManagerOpen} onClose={() => setPluginManagerOpen(false)} />

                {cropNode?.metadata?.content ? <CanvasNodeCropDialog dataUrl={cropNode.metadata.content} open={Boolean(cropNode)} onClose={() => setCropNodeId(null)} onConfirm={(crop) => void cropImageNode(cropNode!, crop)} /> : null}

                {maskEditNode?.metadata?.content ? (
                    <CanvasNodeMaskEditDialog dataUrl={maskEditNode.metadata.content} open={Boolean(maskEditNode)} onClose={() => setMaskEditNodeId(null)} onConfirm={(payload) => void maskEditImageNode(maskEditNode!, payload)} />
                ) : null}

                {splitNode?.metadata?.content ? <CanvasNodeSplitDialog dataUrl={splitNode.metadata.content} open={Boolean(splitNode)} onClose={() => setSplitNodeId(null)} onConfirm={(params) => void splitImageNode(splitNode!, params)} /> : null}

                {upscaleNode?.metadata?.content ? (
                    <CanvasNodeUpscaleDialog dataUrl={upscaleNode.metadata.content} open={Boolean(upscaleNode)} onClose={() => setUpscaleNodeId(null)} onConfirm={(params) => void upscaleImageNode(upscaleNode, params)} onOnline={(sourceLongEdge) => void upscaleImageNode(upscaleNode, { targetLongEdge: Math.min(1500, sourceLongEdge), algorithm: "high" }, true)} />
                ) : null}

                <Modal title={t("canvas.projectPage.superResolve")} open={Boolean(superResolveNode?.metadata?.content)} centered footer={null} onCancel={() => setSuperResolveNodeId(null)}>
                    <div className="py-8 text-center text-base font-medium">{t("canvas.projectPage.notImplemented")}</div>
                </Modal>

                {angleNode?.metadata?.content ? <CanvasNodeAngleDialog dataUrl={angleNode.metadata.content} open={Boolean(angleNode)} onClose={() => setAngleNodeId(null)} onConfirm={(params) => void generateAngleNode(angleNode!, params)} /> : null}

                <CanvasImagePreviewModal
                    dataUrl={previewNode?.type === CanvasNodeType.Image ? previewNode.metadata?.content || "" : ""}
                    title={previewNode?.title || t("assets.kinds.image")}
                    open={previewNode?.type === CanvasNodeType.Image && Boolean(previewNode.metadata?.content)}
                    onClose={() => setPreviewNodeId(null)}
                />

                <Modal
                    title={t("canvas.projectPage.clearTitle")}
                    open={clearConfirmOpen}
                    centered
                    onCancel={() => setClearConfirmOpen(false)}
                    footer={
                        <>
                            <Button onClick={() => setClearConfirmOpen(false)}>{t("common.cancel")}</Button>
                            <Button danger type="primary" onClick={clearCanvas}>
                                {t("canvas.projectPage.clear")}
                            </Button>
                        </>
                    }
                >
                    <p className="text-sm opacity-60">{t("canvas.projectPage.clearDescription")}</p>
                </Modal>

                <AssetPickerModal open={assetPickerOpen} onInsert={handleAssetInsert} onClose={() => setAssetPickerOpen(false)} />
            </section>
        </main>
    );
}
