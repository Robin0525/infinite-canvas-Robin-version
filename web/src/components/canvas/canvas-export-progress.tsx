import { Progress, Space, Typography, notification } from "antd";

import { useTranslation } from "react-i18next";
import type { CanvasExportProgress } from "@/lib/canvas/canvas-export";

const notificationKey = "canvas-export-progress";

export function showCanvasExportProgress(progress: CanvasExportProgress) {
    const stageText = progress.stage === "media"
        ? "canvas.exportProgressMedia"
        : progress.stage === "archive"
          ? "canvas.exportProgressArchive"
          : "canvas.exportProgressSave";
    const amount = progress.stage === "media"
        ? `${progress.completed} / ${progress.total}`
        : `${formatBytes(progress.completed)} / ${formatBytes(progress.total)}`;
    const content = <ExportProgressContent progress={progress} stageText={stageText} amount={amount} />;
    notification.open({
        key: notificationKey,
        message: "",
        description: content,
        duration: 0,
        placement: "bottomRight",
        closeIcon: null,
    });
}

export function closeCanvasExportProgress() {
    notification.destroy(notificationKey);
}

function ExportProgressContent({ progress, stageText, amount }: { progress: CanvasExportProgress; stageText: string; amount: string }) {
    const { t } = useTranslation();
    return (
        <Space direction="vertical" size={8} className="w-full">
            <Typography.Text strong>{t("canvas.exportProgressTitle")}</Typography.Text>
            <Progress percent={progress.percent} status={progress.percent >= 100 ? "success" : "active"} />
            <Typography.Text type="secondary">{t(stageText)} · {amount}</Typography.Text>
        </Space>
    );
}

function formatBytes(bytes: number) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    const unit = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return `${(bytes / 1024 ** unit).toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}
