import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { App, Breadcrumb, Button, Input, Modal, Tree } from "antd";
import type { TreeDataNode } from "antd";
import { Download, File, FileUp, Folder, FolderInput, FolderPlus, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { readZip } from "@/lib/zip";
import { setMediaBlob } from "@/services/file-storage";
import { setImageBlob } from "@/services/image-storage";
import { CanvasDeleteProjectsDialog } from "@/components/canvas/canvas-delete-projects-dialog";
import { CanvasProjectCard } from "@/components/canvas/canvas-project-card";
import { CanvasFolderCard } from "@/components/canvas/canvas-folder-card";
import { CanvasFolderSelect } from "@/components/canvas/canvas-folder-select";
import type { CanvasExportFile } from "@/types/canvas-export";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useCanvasUiStore } from "@/stores/canvas/use-canvas-ui-store";
import { exportCanvasProjects } from "@/lib/canvas/canvas-export";
import { closeCanvasExportProgress, showCanvasExportProgress } from "@/components/canvas/canvas-export-progress";
import { folderDescendantIds, folderPath } from "@/lib/canvas/canvas-folders";

export default function CanvasPage() {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const inputRef = useRef<HTMLInputElement>(null);
    const autoOpenRef = useRef(false);
    const sidebarDrag = useRef<{ x: number; width: number } | null>(null);
    const [sidebarWidth, setSidebarWidth] = useState<number>();
    const [exporting, setExporting] = useState(false);
    const hydrated = useCanvasStore((state) => state.hydrated);
    const projects = useCanvasStore((state) => state.projects);
    const folders = useCanvasStore((state) => state.folders);
    const createProject = useCanvasStore((state) => state.createProject);
    const importProject = useCanvasStore((state) => state.importProject);
    const createFolder = useCanvasStore((state) => state.createFolder);
    const moveProjects = useCanvasStore((state) => state.moveProjects);
    const selectedIds = useCanvasUiStore((state) => state.selectedProjectIds);
    const selectedFolderIds = useCanvasUiStore((state) => state.selectedFolderIds);
    const selectLibraryItems = useCanvasUiStore((state) => state.selectLibraryItems);
    const setDeleteIds = useCanvasUiStore((state) => state.setDeleteProjectIds);
    const clearSelectedIds = useCanvasUiStore((state) => state.clearSelectedProjectIds);
    const [createFolderOpen, setCreateFolderOpen] = useState(false);
    const [folderTitle, setFolderTitle] = useState("");
    const [moveOpen, setMoveOpen] = useState(false);
    const [moveFolderId, setMoveFolderId] = useState<string | undefined>();

    const mode = searchParams.get("mode");
    const agentMode = mode === "new" || mode === "recent" || mode === "choose";
    const agentQuery = agentMode ? `?${searchParams.toString()}` : "";
    const requestedFolderId = searchParams.get("folder") || undefined;
    const currentFolderId = requestedFolderId && folders.some((folder) => folder.id === requestedFolderId) ? requestedFolderId : undefined;
    const currentFolders = folders.filter((folder) => folder.parentId === currentFolderId).sort((a, b) => a.title.localeCompare(b.title));
    const currentProjects = projects.filter((project) => project.folderId === currentFolderId);
    const breadcrumbs = useMemo(() => folderPath(currentFolderId, folders), [currentFolderId, folders]);
    const folderTree = useMemo(() => {
        const byParent = new Map<string, typeof folders>();
        for (const folder of folders) {
            const parent = folder.parentId || "";
            const siblings = byParent.get(parent) ?? [];
            siblings.push(folder);
            byParent.set(parent, siblings);
        }
        const projectCounts = new Map<string, number>();
        for (const { folderId } of projects) {
            if (folderId) projectCounts.set(folderId, (projectCounts.get(folderId) ?? 0) + 1);
        }
        const children = (parent: string): TreeDataNode[] => (byParent.get(parent) ?? [])
            .sort((a, b) => a.title.localeCompare(b.title))
            .map((folder) => {
                const childFolders = children(folder.id);
                const folderCount = childFolders.length;
                const projectCount = projectCounts.get(folder.id) ?? 0;
                const stats = t("canvas.folder.stats", { folders: folderCount, projects: projectCount });
                return {
                    key: folder.id, children: childFolders,
                    title: (
                        <span className="flex items-center gap-1.5">
                            <Folder className="size-4 shrink-0" aria-hidden="true" />
                            <span className="min-w-0 truncate" title={folder.title}>{folder.title}</span>
                            <span title={stats} className="inline-flex shrink-0 items-center gap-0.5 text-xs tabular-nums text-stone-500 dark:text-stone-400">
                                <span className="sr-only">{stats}</span>
                                <span aria-hidden="true" className="inline-flex items-center gap-0.5">
                                    ({folderCount}<Folder className="size-3" />, {projectCount}<File className="size-3" />)
                                </span>
                            </span>
                        </span>
                    ),
                };
            });
        return [{
            key: "",
            title: <span className="flex items-center gap-1.5"><Folder className="size-4 shrink-0" aria-hidden="true" /><span className="truncate">{t("canvas.folder.root")}</span></span>,
            children: children(""),
        }];
    }, [folders, projects, t]);
    const [expandedFolders, setExpandedFolders] = useState<React.Key[]>([""]);
    useEffect(() => {
        if (breadcrumbs.length) setExpandedFolders((current) => [...new Set([...current, "", ...breadcrumbs.slice(0, -1).map((folder) => folder.id)])]);
    }, [breadcrumbs]);
    const enterProject = (id: string) => {
        navigate(`/canvas/${id}${agentQuery}`);
    };
    const createAndEnter = () => enterProject(createProject(t("canvas.defaultTitle", { count: projects.length + 1 }), currentFolderId));
    const openFolder = (folderId?: string) => {
        const params = new URLSearchParams(searchParams);
        if (folderId) params.set("folder", folderId);
        else params.delete("folder");
        clearSelectedIds();
        navigate(`/canvas${params.size ? `?${params.toString()}` : ""}`);
    };
    const importCanvas = async (file?: File) => {
        if (!file) return;
        try {
            const zip = await readZip(file);
            const projectFile = zip.get("projects.json");
            if (!projectFile) throw new Error("missing projects.json");
            const data = JSON.parse(await projectFile.text()) as CanvasExportFile;
            await Promise.all(
                data.projects.flatMap((project) =>
                    project.files.map(async (item) => {
                        const blob = zip.get(item.path);
                        if (!blob) return;
                        const typedBlob = blob.type ? blob : blob.slice(0, blob.size, item.mimeType);
                        await (item.storageKey.startsWith("image:") ? setImageBlob(item.storageKey, typedBlob) : setMediaBlob(item.storageKey, typedBlob));
                    }),
                ),
            );
            data.projects.forEach((item) => importProject(item.project, currentFolderId));
            message.success(t("canvas.imported", { count: data.projects.length }));
        } catch {
            message.error(t("canvas.importFailed"));
        } finally {
            if (inputRef.current) inputRef.current.value = "";
        }
    };

    const exportSelectedProjects = async () => {
        const folderIds = new Set(selectedFolderIds.flatMap((id) => [...folderDescendantIds(id, folders)]));
        const targets = projects.filter((project) => selectedIds.includes(project.id) || (project.folderId && folderIds.has(project.folderId)));
        if (!targets.length) return void message.info(t("canvas.folder.exportEmpty"));
        if (exporting) return;
        setExporting(true);
        showCanvasExportProgress({ stage: "media", completed: 0, total: 0, percent: 0 });
        try {
            const fileName = selectedFolderIds.length === 1 && !selectedIds.length ? folders.find((folder) => folder.id === selectedFolderIds[0])?.title : undefined;
            const saved = await exportCanvasProjects(targets, fileName, showCanvasExportProgress);
            if (saved) message.success(t("canvas.libraryExported", { count: targets.length }));
        } catch (error) {
            console.error(error);
            message.error(t("canvas.libraryExportFailed"));
        } finally {
            closeCanvasExportProgress();
            setExporting(false);
        }
    };

    const confirmCreateFolder = () => {
        if (!folderTitle.trim()) return;
        createFolder(folderTitle, currentFolderId);
        setFolderTitle("");
        setCreateFolderOpen(false);
    };

    const confirmMoveSelected = () => {
        moveProjects(selectedIds, moveFolderId);
        clearSelectedIds();
        setMoveOpen(false);
        message.success(t("canvas.project.moved"));
    };

    useEffect(() => {
        if (!hydrated || autoOpenRef.current || (mode !== "new" && mode !== "recent")) return;
        autoOpenRef.current = true;
        enterProject(mode === "new" ? createProject(t("canvas.defaultTitle", { count: projects.length + 1 }), currentFolderId) : projects[0]?.id || createProject(t("canvas.defaultTitle", { count: projects.length + 1 }), currentFolderId));
    }, [createProject, currentFolderId, hydrated, mode, projects, t]);

    if (hydrated && (mode === "new" || mode === "recent")) return <main className="flex h-full items-center justify-center bg-background text-sm text-stone-500">{t("canvas.opening")}</main>;

    return (
        <main className="h-full overflow-auto bg-background text-stone-950 dark:text-stone-100">
            <div className="mx-auto flex min-h-full max-w-[1600px] gap-6 px-6 py-8">
                <aside className="sticky top-0 flex h-fit max-h-[calc(100vh-7rem)] w-48 max-w-[55%] shrink-0 flex-col self-start border-r border-stone-200 pr-3 dark:border-stone-800 lg:w-56"
                    style={{ width: sidebarWidth }} aria-label={t("canvas.folder.root")}>
                    <div className="min-h-0 overflow-x-hidden overflow-y-auto">
                        <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1 px-2 py-1 text-xs text-stone-600 dark:text-stone-300">
                            <button type="button" className="rounded px-1 py-1 hover:bg-black/5 dark:hover:bg-white/10" onClick={() => setExpandedFolders([])}>{t("canvas.folder.collapseAll")}</button>
                            <button type="button" className="rounded px-1 py-1 hover:bg-black/5 dark:hover:bg-white/10" onClick={() => setExpandedFolders(["", ...folders.map((folder) => folder.id)])}>{t("canvas.folder.expandAll")}</button>
                        </div>
                        <Tree blockNode autoExpandParent={false} treeData={folderTree} selectedKeys={[currentFolderId ?? ""]}
                            className="[&_.ant-tree-node-content-wrapper]:min-w-0"
                            classNames={{ itemTitle: "block overflow-hidden" }}
                            expandedKeys={expandedFolders}
                            onExpand={setExpandedFolders}
                            onSelect={(_, { node }) => openFolder(String(node.key) || undefined)} />
                    </div>
                    <button type="button" aria-label={t("canvas.folder.resizeTree")} title={t("canvas.folder.resizeTree")}
                        className="absolute inset-y-0 -right-px z-10 w-3 translate-x-1/2 touch-none cursor-col-resize hover:bg-black/5 dark:hover:bg-white/10"
                        onPointerDown={(event) => {
                            if (event.button !== 0) return;
                            event.preventDefault();
                            const { currentTarget } = event;
                            sidebarDrag.current = { x: event.clientX, width: currentTarget.parentElement!.offsetWidth };
                            currentTarget.setPointerCapture(event.pointerId);
                        }}
                        onPointerMove={(event) => {
                            const start = sidebarDrag.current;
                            if (start) setSidebarWidth(Math.max(180, start.width + event.clientX - start.x));
                        }}
                        onLostPointerCapture={() => { sidebarDrag.current = null; }}
                        onKeyDown={(event) => {
                            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                            event.preventDefault();
                            const width = event.currentTarget.parentElement!.offsetWidth;
                            setSidebarWidth(Math.max(180, width + (event.key === "ArrowLeft" ? -24 : 24)));
                        }} />
                </aside>
                <div className="flex min-w-0 flex-1 flex-col gap-8">
                <header className="flex flex-wrap items-end justify-between gap-4 border-b border-stone-200 pb-6 dark:border-stone-800">
                    <div>
                        <p className="text-xs text-stone-500">{t("canvas.library")}</p>
                        <h1 className="mt-3 text-3xl font-semibold">{t("canvas.title")}</h1>
                        <Breadcrumb
                            className="mt-3"
                            items={[{ title: <button onClick={() => openFolder()}>{t("canvas.folder.root")}</button> }, ...breadcrumbs.map((folder) => ({ title: <button onClick={() => openFolder(folder.id)}>{folder.title}</button> }))]}
                        />
                    </div>
                    <div className="flex items-center gap-2">
                        {selectedIds.length || selectedFolderIds.length ? (
                            <>
                                <Button onClick={() => selectLibraryItems(currentProjects.map((project) => project.id), currentFolders.map((folder) => folder.id))}>{t("canvas.librarySelectAll")}</Button>
                                <Button onClick={clearSelectedIds}>{t("canvas.libraryClearSelection")}</Button>
                                <Button disabled={!hydrated || exporting} loading={exporting} icon={<Download className="size-4" />} onClick={() => void exportSelectedProjects()}>
                                    {t("canvas.exportSelected")}
                                </Button>
                                <Button
                                    disabled={!hydrated || !selectedIds.length}
                                    icon={<FolderInput className="size-4" />}
                                    onClick={() => {
                                        setMoveFolderId(currentFolderId);
                                        setMoveOpen(true);
                                    }}
                                >
                                    {t("canvas.project.move")}
                                </Button>
                                <Button disabled={!hydrated || !selectedIds.length} onClick={() => setDeleteIds(selectedIds)}>
                                    {t("canvas.deleteSelected")}
                                </Button>
                            </>
                        ) : null}
                        <Button disabled={!hydrated} icon={<FolderPlus className="size-4" />} onClick={() => setCreateFolderOpen(true)}>
                            {t("canvas.folder.create")}
                        </Button>
                        <Button disabled={!hydrated} icon={<FileUp className="size-4" />} onClick={() => inputRef.current?.click()}>
                            {t("canvas.import")}
                        </Button>
                        <Button disabled={!hydrated} type="primary" icon={<Plus className="size-4" />} onClick={createAndEnter}>
                            {t("canvas.create")}
                        </Button>
                    </div>
                </header>

                {!hydrated ? (
                    <section className="flex min-h-[360px] items-center justify-center border-y border-stone-200 text-sm text-stone-500 dark:border-stone-800">{t("canvas.loading")}</section>
                ) : currentFolders.length || currentProjects.length ? (
                    <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
                        {currentFolders.map((folder) => (
                            <CanvasFolderCard key={folder.id} folder={folder} onOpen={() => openFolder(folder.id)} />
                        ))}
                        {currentProjects.map((project) => (
                            <CanvasProjectCard key={project.id} project={project} />
                        ))}
                    </div>
                ) : (
                    <section className="flex min-h-[360px] flex-col items-center justify-center border-y border-stone-200 text-center dark:border-stone-800">
                        <h2 className="text-xl font-medium">{t("canvas.empty")}</h2>
                        <p className="mt-3 text-sm text-stone-500">{t("canvas.emptyDescription")}</p>
                        <Button type="primary" className="mt-6" icon={<Plus className="size-4" />} onClick={createAndEnter}>
                            {t("canvas.create")}
                        </Button>
                    </section>
                )}
                </div>
            </div>

            <input ref={inputRef} type="file" accept="application/zip,.zip" className="hidden" onChange={(event) => void importCanvas(event.target.files?.[0])} />
            <CanvasDeleteProjectsDialog />
            <Modal
                title={t("canvas.folder.createTitle")}
                open={createFolderOpen}
                onCancel={() => setCreateFolderOpen(false)}
                onOk={confirmCreateFolder}
                okButtonProps={{ disabled: !folderTitle.trim() }}
                okText={t("common.confirm")}
                cancelText={t("common.cancel")}
            >
                <Input value={folderTitle} onChange={(event) => setFolderTitle(event.target.value)} onPressEnter={confirmCreateFolder} autoFocus />
            </Modal>
            <Modal title={t("canvas.project.moveTitle")} open={moveOpen} onCancel={() => setMoveOpen(false)} onOk={confirmMoveSelected} okText={t("common.confirm")} cancelText={t("common.cancel")}>
                <CanvasFolderSelect value={moveFolderId} onChange={setMoveFolderId} className="w-full" />
            </Modal>
        </main>
    );
}
