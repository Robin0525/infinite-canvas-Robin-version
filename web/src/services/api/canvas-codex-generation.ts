import { imageToDataUrl } from "@/services/image-storage";
import localforage from "localforage";
import { useAgentStore } from "@/stores/use-agent-store";
import { fetchAgentJson } from "./canvas-agent";
import { describeCodexImageAttachments, planCodexImageAttachments, type CodexImageTask } from "@/lib/canvas/canvas-codex-task";
import { drawReferenceSheet } from "@/lib/canvas/canvas-reference-sheet";
import type { CanvasNodeMetadata } from "@/types/canvas";
import type { AgentConversationState } from "@/stores/use-agent-store";

export function codexThreadId(link: string) {
    return /^codex:\/\/threads\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.exec(link.trim())?.[1]?.toLowerCase();
}

export type CodexSessionModel = { model: string; displayName?: string; isDefault?: boolean };

const independentSessions = localforage.createInstance({ name: "infinite-canvas", storeName: "codex_image_sessions" });
type SavedCodexSession = { id: string; title: string; createdAt: number };
export const DESKTOP_AGENT_URL_KEY = "canvas-desktop-agent-url";

function sessionScope(url: string) {
    return typeof localStorage !== "undefined" && localStorage.getItem(DESKTOP_AGENT_URL_KEY) === url ? "desktop/" : `${url}/`;
}

export async function migrateDesktopImageSessions(previousUrl: string) {
    const sessions: SavedCodexSession[] = [];
    await independentSessions.iterate<SavedCodexSession, void>((item, key) => {
        if (key.startsWith(`${previousUrl}/`)) sessions.push(item);
    });
    await Promise.all(sessions.map(async (item) => {
        if (!await independentSessions.getItem(`desktop/${item.id}`)) await independentSessions.setItem(`desktop/${item.id}`, item);
    }));
}

export async function rememberCodexImageSession(url: string, id: string, title: string) {
    await independentSessions.setItem<SavedCodexSession>(`${sessionScope(url)}${id}`, { id, title, createdAt: Date.now() });
}

export async function listCodexImageSessions(url: string, token: string, signal: AbortSignal) {
    const sessions: SavedCodexSession[] = [];
    await independentSessions.iterate<SavedCodexSession, void>((item, key) => {
        if (key.startsWith(sessionScope(url))) sessions.push(item);
    });
    const checked = await Promise.allSettled(sessions.map(async (item) => {
        const { thread } = await fetchAgentJson<{ thread: { id: string; name?: string } }>(url, token, `/agent/codex/threads/${encodeURIComponent(item.id)}/inspect`, { signal });
        return { ...item, title: thread.name || item.title };
    }));
    return checked.flatMap((item) => item.status === "fulfilled" ? [item.value] : []).sort((left, right) => right.createdAt - left.createdAt);
}

const isReady = (state: AgentConversationState) => Boolean(state.threadId && ["ready", "warning"].includes(state.status));

export async function sendCanvasImageTask(projectId: string, outputNodeId: string, task: CodexImageTask, settings: CanvasNodeMetadata["codexImage"], signal?: AbortSignal) {
    const agent = useAgentStore.getState();
    if (!agent.connected) throw new Error("请先连接画布 Agent。");
    const savedId = settings?.conversation === "existing" ? settings.existingThreadId : undefined;
    if (settings?.conversation === "existing" && !savedId) throw new Error("请在 Codex 设置中选择已有会话。");
    if (task.context.videoCount || task.context.audioCount) throw new Error("Codex 生图支持文本和参考图片。");
    const plan = planCodexImageAttachments(task);
    const brief = describeCodexImageAttachments(task, plan);
    const attachments = [];
    for (const { id, name, entries } of plan) {
        signal?.throwIfAborted();
        const panels = await Promise.all(entries.map(async ({ image, resource }) => {
            const dataUrl = await imageToDataUrl(image);
            if (!dataUrl?.startsWith("data:image/")) throw new Error("无法读取参考图：" + image.name);
            return { label: resource.resourceId, dataUrl };
        }));
        const dataUrl = panels.length > 1 ? await drawReferenceSheet(panels) : panels[0].dataUrl;
        attachments.push({ id, name, type: dataUrl.slice(5, dataUrl.indexOf(";")), dataUrl });
    }
    if (attachments.reduce((bytes, attachment) => bytes + attachment.dataUrl.length, 0) > 28 * 1024 * 1024) {
        throw new Error("参考图附件超过 Canvas Agent 的请求大小限制，请缩小素材后重试。");
    }
    const model = settings?.model || undefined;
    if (model) {
        const models = await fetchAgentJson<{ data: CodexSessionModel[] }>(agent.url, agent.token, "/agent/codex/models");
        if (!models.data.some((item) => item.model === model)) throw new Error("所选模型当前不可用，请刷新模型列表。");
    }
    let health = await fetchAgentJson<{ codexBusy: boolean; conversation: AgentConversationState }>(agent.url, agent.token, "/health", { signal });
    for (let attempt = 0; health.conversation.status === "preparing" && !health.codexBusy && attempt < 20; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 500));
        signal?.throwIfAborted();
        health = await fetchAgentJson<typeof health>(agent.url, agent.token, "/health", { signal });
    }
    if (health.codexBusy) throw new Error("Codex 正在处理任务，请稍后生成。");
    if (health.conversation.status === "preparing") throw new Error("Codex 正在初始化，请等侧栏会话就绪后重试。");
    let conversation = health.conversation;
    let targetId = savedId;
    if (!targetId && settings?.conversation !== "new" && !isReady(conversation)) {
        const result = await fetchAgentJson<{ workspace: { activeThreadId?: string } }>(agent.url, agent.token, "/agent/codex/workspace", { signal });
        targetId = result.workspace.activeThreadId;
    }
    const threadEndpoint = targetId && (conversation.threadId !== targetId || !isReady(conversation))
        ? `/agent/codex/threads/${encodeURIComponent(targetId)}/resume`
        : settings?.conversation === "new" || (!targetId && !isReady(conversation)) ? "/agent/codex/threads/new" : undefined;
    if (threadEndpoint) {
        const result = await fetchAgentJson<{ conversation: AgentConversationState }>(agent.url, agent.token, threadEndpoint, {
            method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ clientId: sessionStorage.getItem("canvas-agent-client-id"), permissionMode: agent.permissionMode, explicitLink: Boolean(targetId) }),
        }).catch((error: unknown) => {
            if (targetId && error instanceof Error && /already has an active writer/i.test(error.message)) {
                throw new Error("这个会话正由另一个 Codex 窗口或 Agent 持有。请释放后重试，或选择「新建独立会话」。");
            }
            throw error;
        });
        conversation = result.conversation;
    }
    if (!isReady(conversation) || (targetId && conversation.threadId !== targetId)) {
        throw new Error(conversation.error || "Codex 会话未就绪，请检查 Agent 侧栏后重试。");
    }
    const body = JSON.stringify({
        threadId: conversation.threadId, conversationId: conversation.conversationId, expectedRevision: conversation.revision,
        clientId: sessionStorage.getItem("canvas-agent-client-id"), messageId: JSON.stringify(["canvas-image-output", projectId, outputNodeId, crypto.randomUUID()]),
        permissionMode: agent.permissionMode, model, attachments, requireThread: true,
        messageText: brief.title + "\n" + JSON.stringify(brief, null, 2),
        prompt: "使用 Codex 内置生图工具，根据下面的结构化任务生成一张图片。按清单顺序传入全部文件，每个不同的 attachmentName 只传一次。promptImageLabel 对应原提示词中的图片编号。拼图附件中，每个 panelLabel 对应该格顶部的编号；同一附件里的各格用途彼此独立。仅参考指定格内的图片内容，不要把拼图的编号栏、留白或格子布局画进成图。工具若无法接收全部附件，报告原因并停止，禁止挑选子集继续。完整保留产品约束，不随意简化或改写。不要创建附件节点、使用电脑操作、外部 API 或后处理放大。targetPixels 是期望原生尺寸，工具不支持时不得伪造参数或宣称达到。成图由画布自动导入。\n" + JSON.stringify(brief),
    });
    signal?.throwIfAborted();
    await fetchAgentJson(agent.url, agent.token, "/agent/codex/turn", { method: "POST", headers: { "content-type": "application/json" }, body });
    if (settings?.conversation === "new") {
        await rememberCodexImageSession(agent.url, conversation.threadId, brief.title || "独立会话").catch(() => undefined);
    }
    return conversation.threadId;
}

export async function waitCanvasImageTask(threadId: string, signal: AbortSignal) {
    const agent = useAgentStore.getState();
    try {
    while (!signal.aborted) {
        const health = await fetchAgentJson<{ codexBusy: boolean; conversation: AgentConversationState }>(agent.url, agent.token, "/health", { signal });
        if (health.conversation.threadId !== threadId) throw new Error("Codex 对话已切换，请检查输出结果。");
        if (!health.codexBusy) return;
        await new Promise<void>((resolve, reject) => {
            const abort = () => { clearTimeout(timer); reject(new DOMException("已停止", "AbortError")); };
            const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, 1000);
            signal.addEventListener("abort", abort, { once: true });
        });
    }
    throw new DOMException("已停止", "AbortError");
    } catch (error) {
        if (signal.aborted) await fetchAgentJson(agent.url, agent.token, "/agent/codex/interrupt", {
            method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ threadId }),
        }).catch(() => undefined);
        throw error;
    }
}
