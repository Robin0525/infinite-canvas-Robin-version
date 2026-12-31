import { useEffect, useState } from "react";
import { Button, Modal, Select } from "antd";
import { useAgentStore } from "@/stores/use-agent-store";
import { fetchAgentJson } from "@/services/api/canvas-agent";
import { codexThreadId, listCodexImageSessions, type CodexSessionModel } from "@/services/api/canvas-codex-generation";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { CanvasCodexResourcePreview } from "./canvas-codex-resource-preview";
import type { CanvasNodeData, CanvasNodeMetadata } from "@/types/canvas";

export function CanvasCodexSettings({ node, onChange }: { node: CanvasNodeData; onChange: (patch: Partial<CanvasNodeMetadata>) => void }) {
    const connected = useAgentStore((state) => state.connected);
    const url = useAgentStore((state) => state.url);
    const token = useAgentStore((state) => state.token);
    const [models, setModels] = useState<CodexSessionModel[]>([]);
    const [refresh, setRefresh] = useState(0);
    const [loading, setLoading] = useState(false);
    const [savedSessions, setSavedSessions] = useState<Awaited<ReturnType<typeof listCodexImageSessions>>>([]);
    const [sessionsLoading, setSessionsLoading] = useState(false);
    const [sessionsError, setSessionsError] = useState("");
    const [linkFeedback, setLinkFeedback] = useState("");
    const [error, setError] = useState("");
    const [view, setView] = useState<"settings" | "preview" | null>(null);
    const settings = node.metadata?.codexImage || {};
    const currentId = useAgentStore((state) => ["ready", "warning", "running"].includes(state.conversation.status) ? state.conversation.threadId : state.activeThreadId);
    const currentTitle = useAgentStore((state) => state.threads.find((thread) => thread.id === currentId)?.name);
    const conversationMode = settings.conversation === "new" || settings.conversation === "existing" ? settings.conversation : "current";
    const link = currentId ? `codex://threads/${currentId}` : "";
    const openLink = (url: string) => {
        if (!codexThreadId(url)) return;
        if (isTauri()) void invoke("open_system_browser", { url }).catch((reason) => setLinkFeedback(String(reason)));
        else window.open(url, "_blank", "noopener,noreferrer");
    };
    const snapshot = useAgentStore((state) => (view === "preview" ? state.canvasContext?.snapshot : undefined));
    const patch = (value: CanvasNodeMetadata["codexImage"]) => onChange({ codexImage: { ...settings, ...value } });
    useEffect(() => {
        if (view !== "settings" || !connected) return;
        const controller = new AbortController();
        setError("");
        setLoading(true);
        setModels([]);
        fetchAgentJson<{ data: CodexSessionModel[] }>(url, token, "/agent/codex/models", { signal: controller.signal })
            .then((result) => {
                if (!controller.signal.aborted) setModels(result.data);
            })
            .catch((reason) => {
                if (!controller.signal.aborted) setError(String(reason));
            }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
        return () => controller.abort();
    }, [view, connected, url, token, refresh]);

    useEffect(() => {
        if (view !== "settings" || conversationMode !== "existing" || !connected) return;
        const controller = new AbortController();
        setSavedSessions([]);
        setSessionsError("");
        setSessionsLoading(true);
        listCodexImageSessions(url, token, controller.signal)
            .then(sessions => { if (!controller.signal.aborted) setSavedSessions(sessions); })
            .catch(() => { if (!controller.signal.aborted) setSessionsError("无法读取独立会话列表。"); })
            .finally(() => { if (!controller.signal.aborted) setSessionsLoading(false); });
        return () => controller.abort();
    }, [view, conversationMode, connected, url, token]);
    return (
        <>
            <Button className="mb-2" size="small" onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()} onClick={() => setView("settings")}>
                Codex 设置 · {settings.ratio || "4:3"} · {settings.targetPixels === "2k" ? "2K 目标" : "默认像素"}
            </Button>
            <Modal
                title={view === "preview" ? "本次资源分工与任务内容" : "Codex 生成设置"}
                open={view !== null}
                onCancel={() => setView(null)}
                width={view === "preview" ? 800 : undefined}
                footer={view === "preview" ? <Button onClick={() => setView("settings")}>返回设置</Button> : <Button onClick={() => setView(null)}>关闭</Button>}
            >
                {view === "settings" && (
                    <div className="flex cursor-default flex-col gap-2 text-xs" onMouseDown={(event) => event.stopPropagation()}>
                        <label>
                            会话模型
                            <Select
                                aria-label="会话模型"
                                className="mt-1 w-full"
                                size="small"
                                value={settings.model || ""}
                                disabled={!connected || loading}
                                loading={loading}
                                options={[{ value: "", label: "由 Codex 决定（沿用会话设置）" }, ...models.map(({ model, displayName, isDefault }) => ({ value: model, label: (displayName || model) + (isDefault ? "（新会话默认）" : "") }))]}
                                onChange={(model) => patch({ model })}
                            />
                        </label>
                        <div className="flex items-center justify-between">
                            <span>{connected ? `Canvas Agent 返回 ${models.length} 个模型` : "连接 Canvas Agent 后读取模型"}</span>
                            <Button size="small" disabled={!connected || loading} onClick={() => setRefresh(value => value + 1)}>刷新模型列表</Button>
                        </div>
                        {connected && !loading && !error && settings.model && !models.some(({ model }) => model === settings.model) && <div role="alert">此模型当前不可用，请重新选择。</div>}
                        {error && <div role="alert">{error}</div>}
                        <div className="grid grid-cols-2 gap-2">
                            <label>
                                比例
                                <Select
                                    aria-label="比例"
                                    className="mt-1 w-full"
                                    size="small"
                                    value={settings.ratio || "4:3"}
                                    options={["1:1", "4:3", "3:4", "16:9", "9:16"].map((value) => ({ value, label: value }))}
                                    onChange={(ratio) => patch({ ratio })}
                                />
                            </label>
                            <label>
                                原生尺寸请求
                                <Select
                                    aria-label="原生尺寸请求"
                                    className="mt-1 w-full"
                                    size="small"
                                    value={settings.targetPixels || "auto"}
                                    options={[
                                        { value: "auto", label: "工具默认" },
                                        { value: "2k", label: "2K 目标（不保证）" },
                                    ]}
                                    onChange={(targetPixels) => patch({ targetPixels })}
                                />
                            </label>
                        </div>
                        <label>
                            细节要求
                            <Select
                                aria-label="细节要求"
                                className="mt-1 w-full"
                                size="small"
                                value={settings.detail || "detailed"}
                                options={[
                                    { value: "standard", label: "标准" },
                                    { value: "detailed", label: "精细材质、文字与结构" },
                                ]}
                                onChange={(detail) => patch({ detail })}
                            />
                        </label>
                        <label>
                            对话方式
                            <Select<"current" | "new" | "existing">
                                aria-label="对话方式"
                                className="mt-1 w-full"
                                size="small"
                                value={conversationMode}
                                options={[
                                    { value: "current", label: "当前对话" },
                                    { value: "new", label: "新建独立会话" },
                                    { value: "existing", label: "选择已有会话" },
                                ]}
                                onChange={(conversation) => patch({ conversation })}
                            />
                        </label>
                        {conversationMode === "existing" ? (
                            <label>
                                已有独立会话
                                <Select aria-label="已有独立会话" className="mt-1 w-full" size="small" loading={sessionsLoading} disabled={!connected || sessionsLoading}
                                    value={savedSessions.some(item => item.id === settings.existingThreadId) ? settings.existingThreadId : undefined}
                                    placeholder={!connected ? "请先连接 Canvas Agent" : "请选择独立会话"}
                                    notFoundContent="还没有可读取的独立会话"
                                    options={savedSessions.map(item => ({ value: item.id, label: `${item.title} · ${new Date(item.createdAt).toLocaleString()}` }))}
                                    onChange={(existingThreadId) => patch({ existingThreadId })}
                                />
                                {sessionsError && <span role="alert">{sessionsError}</span>}
                            </label>
                        ) : conversationMode === "current" && link ? (
                            <div className="space-y-1">
                                {currentTitle && <div className="truncate">{currentTitle}</div>}
                                <div className="break-all select-text">{link}</div>
                                <Button size="small" onClick={() => openLink(link)}>打开当前对话</Button>
                                <Button size="small" onClick={() => void navigator.clipboard.writeText(link).then(() => setLinkFeedback("已复制链接"), () => setLinkFeedback("无法访问剪贴板，请手动复制链接。"))}>复制链接</Button>
                                <span role="status">{linkFeedback}</span>
                            </div>
                        ) : null}
                        {settings.lastThreadId && <Button size="small" onClick={() => openLink(`codex://threads/${settings.lastThreadId}`)}>打开上次投递的会话</Button>}
                        <span className="opacity-65">原生尺寸与生图模型由工具决定；细节和尺寸作为任务要求发送。成图显示实际像素。</span>
                        <Button size="small" onClick={() => setView("preview")}>
                            输入分工与发送预览
                        </Button>
                    </div>
                )}
                {view === "preview" && <CanvasCodexResourcePreview node={node} snapshot={snapshot} onChange={patch} />}
            </Modal>
        </>
    );
}
