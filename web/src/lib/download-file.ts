import axios from "axios";
import { saveAs } from "file-saver";

type DownloadSource = Blob | string;

function isDesktopApp() {
    return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export type StreamDownloadProgress = { phase: "stream" | "finalize"; completed: number; total: number };

export async function downloadZipStream(stream: ReadableStream<Uint8Array>, filename: string, estimatedTotal: number, onProgress?: (progress: StreamDownloadProgress) => void, library?: { root: string; path: string[] }) {
    const desktop = isDesktopApp();
    const reader = stream.getReader();
    const browserChunks: Uint8Array[] = [];
    let sessionId: string | null = null;
    let completed = 0;
    try {
        if (desktop) {
            const { invoke } = await import("@tauri-apps/api/core");
            sessionId = library
                ? await invoke<string>("begin_canvas_library_export", library)
                : await invoke<string | null>("begin_export_download", { filename });
            if (!sessionId) {
                await reader.cancel();
                return false;
            }
        }
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            completed += value.byteLength;
            if (!desktop) {
                browserChunks.push(value);
            } else {
                const { invoke } = await import("@tauri-apps/api/core");
                for (let offset = 0; offset < value.length; offset += 48 * 1024) {
                    const part = value.subarray(offset, Math.min(offset + 48 * 1024, value.length));
                    let binary = "";
                    for (let index = 0; index < part.length; index += 1) binary += String.fromCharCode(part[index]);
                    await invoke("append_export_download", { id: sessionId, chunk: btoa(binary) });
                }
            }
            onProgress?.({ phase: "stream", completed, total: estimatedTotal });
        }
        onProgress?.({ phase: "finalize", completed: estimatedTotal, total: estimatedTotal });
        if (desktop) {
            const { invoke } = await import("@tauri-apps/api/core");
            await invoke("finish_export_download", { id: sessionId });
        } else {
            saveAs(new Blob(browserChunks.map((chunk) => chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength) as ArrayBuffer), { type: "application/zip" }), filename);
        }
        return true;
    } catch (error) {
        if (sessionId) {
            const { invoke } = await import("@tauri-apps/api/core");
            await invoke("cancel_export_download", { id: sessionId }).catch(() => undefined);
        }
        await reader.cancel().catch(() => undefined);
        throw error;
    } finally {
        reader.releaseLock();
    }
}

async function sourceToBlob(source: DownloadSource) {
    if (source instanceof Blob) return source;
    if (source.startsWith("data:")) return fetch(source).then((response) => response.blob());
    const response = await axios.get<Blob>(source, { responseType: "blob" });
    return response.data;
}

/**
 * Saves a generated or locally stored file. Desktop builds use a native save
 * dialog because WebView download handling is inconsistent on Windows.
 */
export async function downloadFile(source: DownloadSource, filename: string) {
    if (!isDesktopApp()) {
        saveAs(source, filename);
        return true;
    }

    const blob = await sourceToBlob(source);
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<boolean>("save_download", { filename, bytes: Array.from(new Uint8Array(await blob.arrayBuffer())) });
}
