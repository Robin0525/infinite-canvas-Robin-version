import { useState } from "react";
import { App, Button, Empty, Modal } from "antd";
import { downloadFile } from "@/lib/download-file";
import { readGenerationErrorLogs, type GenerationErrorLog } from "@/services/api/generation-errors";

export function GenerationErrorLogPanel() {
    const { message } = App.useApp();
    const [logs, setLogs] = useState<GenerationErrorLog[]>([]);
    const [open, setOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const load = async (exporting = false) => {
        setLoading(true);
        try {
            const records = await readGenerationErrorLogs();
            setLogs(records);
            if (exporting) {
                if (!records.length) { message.info("暂无生成错误日志"); return; }
                await downloadFile(new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), logs: records }, null, 2)], { type: "application/json" }), `生成错误日志-${Date.now()}.json`);
            } else setOpen(true);
        } catch {
            message.error("读取或导出错误日志失败，请检查本地存储及保存权限");
        } finally { setLoading(false); }
    };
    return <section className="space-y-3 p-4">
        <div className="text-sm font-semibold">生成错误诊断日志</div>
        <p className="text-xs opacity-60">仅在本地保留最近 30 天、最多 500 条。记录中文说明、原始错误、模型、请求编号及时间，不主动记录请求正文、提示词和媒体。常见密钥与链接查询参数会脱敏；上游可能在错误中回显内容，分享前请检查导出文件。</p>
        <div className="flex gap-2">
            <Button loading={loading} onClick={() => void load()}>查看 / 刷新日志</Button>
            <Button disabled={loading} onClick={() => void load(true)}>导出诊断日志</Button>
        </div>
        <Modal title={`生成错误日志（${logs.length}）`} open={open} onCancel={() => setOpen(false)} footer={<Button onClick={() => setOpen(false)}>关闭</Button>} width={760}>
            <div className="max-h-[60vh] space-y-4 overflow-y-auto">
                {!logs.length ? <Empty description="暂无错误日志；新增失败会自动记录，历史错误不会补录" /> : logs.map((log) => <article key={log.id} className="space-y-1 break-words text-sm">
                    <div className="font-medium">{log.message}</div>
                    <div className="text-xs opacity-60">{new Date(log.time).toLocaleString()} · 日志编号：{log.id} · {log.kind || "生成"} · 模型：{log.model || "未知"}</div>
                    <div className="text-xs opacity-60">HTTP：{log.status || "未知"} · 上游请求编号：{log.requestId || "未返回"}</div>
                    <details className="text-xs"><summary className="cursor-pointer">原始诊断详情（可能含英文）</summary><pre className="mt-2 whitespace-pre-wrap">{JSON.stringify(log, null, 2)}</pre></details>
                </article>)}
            </div>
        </Modal>
    </section>;
}
