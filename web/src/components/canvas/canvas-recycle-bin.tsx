import { useState } from "react";
import { App, Button, Empty, Modal } from "antd";
import { RotateCcw, Trash2 } from "lucide-react";

import { CanvasFolderSelect } from "@/components/canvas/canvas-folder-select";
import { useCanvasStore, type RecycledCanvasProject } from "@/stores/canvas/use-canvas-store";
import { useAssetStore } from "@/stores/use-asset-store";

export function CanvasRecycleBin({ open, onClose }: { open: boolean; onClose: () => void }) {
    const { modal, message } = App.useApp();
    const projects = useCanvasStore((state) => state.recycleBin);
    const folders = useCanvasStore((state) => state.folders);
    const restoreProject = useCanvasStore((state) => state.restoreProject);
    const purgeProjects = useCanvasStore((state) => state.purgeProjects);
    const cleanupImages = useAssetStore((state) => state.cleanupImages);
    const [restoring, setRestoring] = useState<RecycledCanvasProject | null>(null);
    const [folderId, setFolderId] = useState<string | undefined>();

    const permanentlyDelete = (project: RecycledCanvasProject) => modal.confirm({
        title: `彻底删除「${project.title}」？`,
        content: "彻底删除后无法从回收站恢复。已导出的 ZIP 或其他设备上的备份不受影响。",
        okText: "彻底删除",
        cancelText: "取消",
        okButtonProps: { danger: true },
        onOk: () => {
            purgeProjects([project.id]);
            cleanupImages();
            message.success("画布已彻底删除，无法从回收站恢复");
        },
    });

    return <>
        <Modal title={`回收站（${projects.length}）`} open={open} onCancel={onClose} footer={null} width={720}>
            <p className="mb-4 text-sm opacity-60">仅保存在当前设备，不自动清空。恢复时可选择目标文件夹。</p>
            <div className="max-h-[60vh] space-y-4 overflow-y-auto">
                {!projects.length ? <Empty description="回收站为空" /> : projects.map((project) => <div key={project.id} className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                        <div className="truncate font-medium">{project.title}</div>
                        <div className="mt-1 text-xs opacity-60">原路径：{project.originalPath} · 删除于 {new Date(project.deletedAt).toLocaleString()}</div>
                        <div className="mt-1 text-xs opacity-60">{project.nodes.length} 个节点 · {project.connections.length} 条连线</div>
                    </div>
                    <div className="flex shrink-0 gap-1">
                        <Button type="text" icon={<RotateCcw className="size-4" />} onClick={() => {
                            setRestoring(project);
                            setFolderId(folders.some((folder) => folder.id === project.folderId) ? project.folderId : undefined);
                        }}>恢复</Button>
                        <Button type="text" danger icon={<Trash2 className="size-4" />} onClick={() => permanentlyDelete(project)}>彻底删除</Button>
                    </div>
                </div>)}
            </div>
        </Modal>
        <Modal title={`恢复「${restoring?.title || ""}」到`} open={Boolean(restoring)} onCancel={() => setRestoring(null)} okText="确认恢复" cancelText="取消" onOk={() => {
            if (!restoring) return;
            restoreProject(restoring.id, folderId);
            setRestoring(null);
            message.success("画布已恢复到所选路径");
        }}>
            <CanvasFolderSelect className="w-full" value={folderId} onChange={setFolderId} />
        </Modal>
    </>;
}
