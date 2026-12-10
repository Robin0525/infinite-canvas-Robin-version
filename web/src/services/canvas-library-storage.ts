import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { createCanvasProjectArchive } from "@/lib/canvas/canvas-export";
import { folderPath } from "@/lib/canvas/canvas-folders";
import { downloadZipStream } from "@/lib/download-file";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";

type Path = string[];
type LibraryFile = { path: Path; stamp: string };
type Manifest = { folders: Path[]; files: LibraryFile[] };

const STORAGE_KEY = "infinite-canvas:library-directory";
export const supportsCanvasLibraryDirectory = "__TAURI_INTERNALS__" in window;
export const useCanvasLibraryStorage = create<{ root: string; status: "idle" | "saving" | "saved" | "error"; error: string }>(() => ({
    root: supportsCanvasLibraryDirectory ? localStorage.getItem(STORAGE_KEY) ?? "" : "",
    status: "idle",
    error: "",
}));

let timer: ReturnType<typeof setTimeout>;
let saving = false;
let pending = false;

function entryName(title: string, id: string) {
    const name = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim().replace(/[. ]+$/, "").slice(0, 60);
    return `${name || "Canvas"} [${id.replace(/[^\w-]/g, "_")}]`;
}

export async function chooseCanvasLibraryDirectory() {
    const root = await invoke<string | null>("choose_canvas_library_directory");
    if (!root) return;
    localStorage.setItem(STORAGE_KEY, root);
    useCanvasLibraryStorage.setState({ root, status: "idle", error: "" });
    void syncCanvasLibrary();
}

export async function resetCanvasLibraryDirectory() {
    await invoke("reset_canvas_library_directory");
    localStorage.removeItem(STORAGE_KEY);
    useCanvasLibraryStorage.setState({ root: "", status: "idle", error: "" });
}

export async function syncCanvasLibrary() {
    clearTimeout(timer);
    const { root } = useCanvasLibraryStorage.getState();
    const { hydrated, projects, folders, recycleBin } = useCanvasStore.getState();
    if (!root || !hydrated) return;
    if (saving) {
        pending = true;
        return;
    }
    saving = true;
    useCanvasLibraryStorage.setState({ status: "saving", error: "" });
    try {
        const previous = await invoke<Manifest>("read_canvas_library_manifest", { root });
        const previousFiles = new Map(previous.files.map((file) => [JSON.stringify(file.path), file.stamp]));
        const pathFor = (id?: string) => folderPath(id, folders).map((folder) => entryName(folder.title, folder.id));
        const manifest: Manifest = { folders: folders.map((folder) => pathFor(folder.id)), files: [] };
        const active = projects.map((project) => ({ project, directory: pathFor(project.folderId) }));
        const deleted = recycleBin.map((project) => ({ project, directory: ["_Recycle Bin"] }));
        if (deleted.length) manifest.folders.push(["_Recycle Bin"]);
        for (const { project, directory } of [...active, ...deleted]) {
            const path = [...directory, `${entryName(project.title, project.id)}.zip`];
            const stamp = project.updatedAt;
            manifest.files.push({ path, stamp });
            if (previousFiles.get(JSON.stringify(path)) === stamp) continue;
            const zip = await createCanvasProjectArchive([project], undefined, true);
            await downloadZipStream(zip.stream, path[path.length - 1], zip.total, undefined, { root, path });
        }
        await invoke("commit_canvas_library_manifest", { root, manifest });
        if (useCanvasLibraryStorage.getState().root === root) useCanvasLibraryStorage.setState({ status: "saved" });
    } catch (error) {
        if (useCanvasLibraryStorage.getState().root === root) useCanvasLibraryStorage.setState({ status: "error", error: String(error) });
    } finally {
        saving = false;
        if (pending) {
            pending = false;
            void syncCanvasLibrary();
        }
    }
}

if (supportsCanvasLibraryDirectory) {
    useCanvasStore.subscribe((state, previous) => {
        if (!useCanvasLibraryStorage.getState().root || !state.hydrated) return;
        if (state.projects === previous.projects && state.folders === previous.folders && state.recycleBin === previous.recycleBin && previous.hydrated) return;
        clearTimeout(timer);
        timer = setTimeout(() => void syncCanvasLibrary(), 1800);
    });
    if (useCanvasStore.getState().hydrated) void syncCanvasLibrary();
}
