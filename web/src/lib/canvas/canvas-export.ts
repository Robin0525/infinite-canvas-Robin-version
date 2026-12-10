import i18n from "@/i18n";
import { downloadFile, downloadZipStream } from "@/lib/download-file";
import { createZip, createZipStream } from "@/lib/zip";
import { getMediaBlob } from "@/services/file-storage";
import { getImageBlob } from "@/services/image-storage";
import type { CanvasExportAsset, CanvasExportFile } from "@/types/canvas-export";
import type { CanvasProject } from "@/stores/canvas/use-canvas-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

export type CanvasExportProgress = { stage: "media" | "archive" | "save"; completed: number; total: number; percent: number };

export async function exportCanvasProjects(
    projects: CanvasProject[],
    fileName = projects.length === 1 ? projects[0].title : i18n.t("canvas.export.defaultProjectName"),
    onProgress?: (progress: CanvasExportProgress) => void,
) {
    const zip = await createCanvasProjectArchive(projects, onProgress);
    const saved = await downloadZipStream(
        zip.stream,
        `${safeFileName(fileName) || i18n.t("canvas.export.defaultProjectName")}.zip`,
        zip.total,
        ({ phase, completed, total }) => onProgress?.({
            stage: phase === "stream" ? "archive" : "save",
            completed,
            total,
            percent: phase === "stream" ? Math.min(90, Math.round(25 + (completed / Math.max(total, 1)) * 65)) : 95,
        }),
    );
    if (saved) onProgress?.({ stage: "save", completed: zip.total, total: zip.total, percent: 100 });
    return saved;
}

export async function createCanvasProjectArchive(projects: CanvasProject[], onProgress?: (progress: CanvasExportProgress) => void, requireMedia = false) {
    const zipFiles: { name: string; data?: BlobPart; size?: number; load?: () => Promise<BlobPart> }[] = [];
    const usedNames = new Set<string>();
    const directories = projects.map((project) => {
        const title = safeFileName(project.title) || i18n.t("canvas.export.item");
        let directory = title;
        for (let index = 2; usedNames.has(directory.toLowerCase()); index += 1) directory = `${title} (${index})`;
        usedNames.add(directory.toLowerCase());
        return directory;
    });
    const keysByProject = projects.map((project) => collectStorageKeys(project));
    const totalMedia = keysByProject.reduce((count, keys) => count + keys.length, 0);
    const exportedProjects: CanvasExportFile["projects"] = [];
    let readMedia = 0;
    for (const [index, project] of projects.entries()) {
        const files: CanvasExportAsset[] = [];
        for (const storageKey of keysByProject[index]) {
            const blob = storageKey.startsWith("image:") ? await getImageBlob(storageKey) : await getMediaBlob(storageKey);
            readMedia += 1;
            onProgress?.({ stage: "media", completed: readMedia, total: totalMedia, percent: totalMedia ? Math.round(5 + (readMedia / totalMedia) * 20) : 25 });
            if (!blob) {
                if (requireMedia) throw new Error(i18n.t("config.localStorage.exportMissing"));
                continue;
            }
            const path = `${directories[index]}/files/${safeFileName(storageKey)}.${fileExtension(blob.type, storageKey)}`;
            files.push({ storageKey, path, mimeType: blob.type || "application/octet-stream", bytes: blob.size });
            zipFiles.push({
                name: path,
                size: blob.size,
                load: async () => {
                    const media = storageKey.startsWith("image:") ? await getImageBlob(storageKey) : await getMediaBlob(storageKey);
                    if (!media) throw new Error(`Export media is missing: ${storageKey}`);
                    return media;
                },
            });
        }
        const standalone: CanvasExportFile = {
            app: "infinite-canvas", version: 3, exportedAt: new Date().toISOString(),
            projects: [{ project, files: files.map((file) => ({ ...file, path: file.path.slice(directories[index].length + 1) })) }],
        };
        zipFiles.push({ name: `${directories[index]}/projects.json`, data: JSON.stringify(standalone, null, 2) });
        exportedProjects.push({ project, files });
    }

    const data: CanvasExportFile = { app: "infinite-canvas", version: 3, exportedAt: new Date().toISOString(), projects: exportedProjects };
    return createZipStream([{ name: "projects.json", data: JSON.stringify(data, null, 2) }, ...zipFiles]);
}

export async function exportCanvasNodes(nodes: CanvasNodeData[], fileName = i18n.t("canvas.export.defaultNodesName")) {
    const zipFiles: { name: string; data: BlobPart }[] = [];
    const used = new Set<string>();
    const uniqueName = (base: string, ext: string) => {
        const safe = safeFileName(base) || i18n.t("canvas.export.item");
        let name = `${safe}.${ext}`;
        for (let i = 1; used.has(name); i += 1) name = `${safe}-${i}.${ext}`;
        used.add(name);
        return name;
    };

    await Promise.all(
        nodes.map(async (node) => {
            const title = node.title || node.type;
            const storageKey = node.metadata?.storageKey || "";
            if (storageKey) {
                const blob = storageKey.startsWith("image:") ? await getImageBlob(storageKey) : await getMediaBlob(storageKey);
                if (blob) return void zipFiles.push({ name: uniqueName(title, fileExtension(blob.type, storageKey)), data: blob });
            }
            if (node.type === CanvasNodeType.Text) return void zipFiles.push({ name: uniqueName(title, "txt"), data: node.metadata?.content || node.metadata?.prompt || "" });
            const content = node.metadata?.content;
            if (content && content.startsWith("data:")) {
                const blob = await (await fetch(content)).blob();
                return void zipFiles.push({ name: uniqueName(title, fileExtension(blob.type, storageKey)), data: blob });
            }
            zipFiles.push({ name: uniqueName(title, "json"), data: JSON.stringify(node, null, 2) });
        }),
    );

    const zip = await createZip(zipFiles);
    return downloadFile(zip, `${safeFileName(fileName)}.zip`);
}

function collectStorageKeys(value: unknown, keys = new Set<string>()) {
    if (!value || typeof value !== "object") return [...keys];
    if ("storageKey" in value && typeof value.storageKey === "string" && value.storageKey.includes(":")) keys.add(value.storageKey);
    Object.values(value).forEach((item) => (Array.isArray(item) ? item.forEach((child) => collectStorageKeys(child, keys)) : collectStorageKeys(item, keys)));
    return [...keys];
}

function safeFileName(value: string) {
    const name = value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/[. ]+$/g, "").trim();
    return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) ? `_${name}` : name;
}

function fileExtension(mimeType: string, storageKey: string) {
    if (mimeType.includes("png")) return "png";
    if (mimeType.includes("jpeg")) return "jpg";
    if (mimeType.includes("webp")) return "webp";
    if (mimeType.includes("gif")) return "gif";
    if (mimeType.includes("mp4")) return "mp4";
    if (mimeType.includes("webm")) return "webm";
    if (mimeType.includes("mpeg") || mimeType.includes("mp3")) return "mp3";
    if (mimeType.includes("wav")) return "wav";
    if (mimeType.includes("ogg")) return "ogg";
    return storageKey.startsWith("image:") ? "png" : "bin";
}
