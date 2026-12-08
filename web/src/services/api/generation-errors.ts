import axios from "axios";
import localforage from "localforage";
import { nanoid } from "nanoid";

type ErrorContext = { kind?: string; projectId?: string; nodeId?: string; model?: string; status?: number; endpoint?: string; requestId?: string };
export type GenerationErrorLog = ErrorContext & {
    id: string; time: string; message: string; rawMessage: string; status?: number; code?: string; endpoint?: string; requestId?: string;
};
const store = localforage.createInstance({ name: "infinite-canvas", storeName: "generation_error_logs" });
const retentionMs = 30 * 24 * 60 * 60 * 1000;
let queue: Promise<unknown> = Promise.resolve();
const knownErrors = new WeakMap<object, string>();

export function redactDiagnostic(value: string) {
    return value
        .replace(/data:[^\s"']+;base64,[A-Za-z0-9+/=]+/gi, "[图片/媒体已省略]")
        .replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [已隐藏]")
        .replace(/\b(?:sk-|ghp_|gho_|AIza)[A-Za-z0-9_-]{12,}/g, "[密钥已隐藏]")
        .replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|authorization)["']?\s*[:=]\s*["']?)[^\s"',;}]+/gi, "$1[已隐藏]")
        .replace(/https?:\/\/[^\s<>"']+/gi, (url) => {
            try { const parsed = new URL(url); return `${parsed.origin}${parsed.pathname}`; } catch { return "[链接已省略]"; }
        })
        .slice(0, 4000);
}

function apiMessage(value: unknown): string {
    if (typeof value === "string") {
        try { return apiMessage(JSON.parse(value)) || value; } catch { return value; }
    }
    if (!value || typeof value !== "object") return "";
    const data = value as Record<string, unknown>;
    return apiMessage(data.error) || apiMessage(data.message) || apiMessage(data.msg) || apiMessage(data.detail);
}

function chineseMessage(raw: string, status?: number) {
    if (/content[_ -]?policy|safety|moderation|sensitive|responsible.?ai|政策|安全策略/i.test(raw)) return "上游返回安全策略相关错误，可能涉及提示词或参考素材限制；具体原因请结合原始日志核对，不一定是画布程序故障。";
    if (status === 401 || /invalid.api.key|incorrect.api.key|unauthorized/i.test(raw)) return "接口鉴权失败（401），请检查渠道 API Key 是否有效。";
    if (status === 403) return "接口拒绝访问（403），请检查模型权限、渠道限制或账号状态。";
    if (/quota|insufficient|billing|balance|余额|额度/i.test(raw)) return "接口额度或余额不足，请检查渠道账号。";
    if (status === 429 || /rate.limit|too many requests/i.test(raw)) return "请求过于频繁或并发超限（429），请降低并发并稍后重试。";
    if (status === 502 || /\b502\b|bad gateway/i.test(raw)) return "中转站或上游服务返回网关错误（502），无法仅凭此错误确定上游原因；请稍后重试并联系渠道核对请求日志。";
    if (status === 503 || /\b503\b|service unavailable/i.test(raw)) return "上游服务暂时不可用（503），请稍后重试。";
    if ([408, 504, 524].includes(status || 0) || /timeout|timed out|\b(?:408|504|524)\b|超时/i.test(raw)) return `生成请求超时（${status || raw.match(/\b(?:408|504|524)\b/)?.[0] || "超时"}），上游可能仍在处理，请先确认任务状态，避免重复计费。`;
    if (status === 404 || /model.*not found|model_not_found/i.test(raw)) return "模型或接口不存在（404），请检查模型名称、接口地址和调用格式。";
    if (/network|failed to fetch|load failed|connection|cors|ERR_NETWORK/i.test(raw)) return "网络连接失败，请检查网络、代理和渠道可访问性；网页版还可能受跨域策略限制。";
    if (status === 400 || status === 422) return `接口参数被拒绝（${status}），请检查模型支持的比例、尺寸、参考图和生成参数。`;
    if (/[\u4e00-\u9fff]/.test(raw) && !/[A-Za-z]{3,}\s+[A-Za-z]{3,}|<html|<!doctype/i.test(raw)) return raw;
    return status ? `生成失败（HTTP ${status}），上游未提供可识别的中文原因，请导出错误日志排查。` : "生成失败，接口或插件返回了未识别的异常，请导出错误日志排查。";
}

export function generationErrorMessage(error: unknown, context: ErrorContext = {}) {
    const text = error instanceof Error ? error.message : apiMessage(error) || String(error || "");
    if (axios.isCancel(error) || (error instanceof Error && (error.name === "AbortError" || ["生成请求已取消", "请求已取消", "Request canceled"].includes(error.message)))) return "生成请求已取消";
    const existingId = text.match(/日志编号：([A-Za-z0-9_-]+)/)?.[1] || (error && typeof error === "object" ? knownErrors.get(error) : undefined);
    if (existingId) {
        queue = queue.then(async () => {
            const record = await store.getItem<GenerationErrorLog>(existingId);
            if (record) await store.setItem(existingId, { ...record, ...Object.fromEntries(Object.entries(context).filter(([, value]) => value !== undefined)) });
        }).catch(() => console.warn("生成诊断日志写入失败"));
        return text.includes("日志编号：") ? text : `生成失败（日志编号：${existingId}），请导出错误日志排查。`;
    }
    const id = nanoid(10);
    const response = axios.isAxiosError(error) ? error.response : undefined;
    const rawMessage = redactDiagnostic(apiMessage(response?.data) || text || "未提供错误内容");
    const status = response?.status ?? context.status;
    const message = error instanceof Error && error.name === "QuotaExceededError" ? "本地存储空间不足，生成结果或日志无法保存，请先备份并释放空间。" : chineseMessage(rawMessage, status);
    let endpoint = context.endpoint ? redactDiagnostic(context.endpoint) : undefined;
    let model = context.model;
    if (axios.isAxiosError(error)) {
        try { const url = new URL(error.config?.url || "", error.config?.baseURL); endpoint = `${url.origin}${url.pathname}`; } catch { /* 不记录无效地址 */ }
        try {
            const data = error.config?.data;
            const payload = typeof data === "string" ? JSON.parse(data) : data;
            model ||= payload instanceof FormData ? String(payload.get("model") || "") : payload?.model;
        } catch { /* 不记录提示词或媒体请求体 */ }
    }
    const record: GenerationErrorLog = { ...context, id, time: new Date().toISOString(), message, rawMessage, status, model, endpoint,
        code: axios.isAxiosError(error) ? String(response?.data?.error?.code || response?.data?.code || error.code || "") : error instanceof Error ? error.name : undefined,
        requestId: redactDiagnostic(String(response?.headers?.["x-request-id"] || response?.headers?.["request-id"] || response?.headers?.["cf-ray"] || context.requestId || "")) };
    if (error && typeof error === "object") knownErrors.set(error, id);
    queue = queue.then(async () => {
        await store.setItem(id, record);
        await pruneLogs();
    }).catch(() => console.warn("生成诊断日志写入失败"));
    return `${message}（日志编号：${id}）`;
}

async function pruneLogs() {
    const records: GenerationErrorLog[] = [];
    await store.iterate<GenerationErrorLog, void>((record) => { records.push(record); });
    const expired = records.sort((a, b) => b.time.localeCompare(a.time)).filter((record, index) => index >= 500 || Date.now() - Date.parse(record.time) > retentionMs);
    await Promise.all(expired.map((record) => store.removeItem(record.id)));
}

export async function readGenerationErrorLogs() {
    await queue;
    await pruneLogs();
    const records: GenerationErrorLog[] = [];
    await store.iterate<GenerationErrorLog, void>((record) => { records.push(record); });
    return records.sort((a, b) => b.time.localeCompare(a.time));
}
