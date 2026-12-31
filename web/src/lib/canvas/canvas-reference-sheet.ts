export async function drawReferenceSheet(panels: { label: string; dataUrl: string }[]) {
    const columns = Math.ceil(Math.sqrt(panels.length));
    const rows = Math.ceil(panels.length / columns);
    const cellWidth = Math.floor(2048 / columns);
    const cellHeight = Math.floor(1744 / Math.max(rows, columns));
    const gutter = 8;
    const header = Math.min(48, Math.floor(cellHeight / 5));
    const canvas = document.createElement("canvas");
    canvas.width = columns * cellWidth;
    canvas.height = rows * cellHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法创建参考图拼图。");
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = "high";
    for (const [index, panel] of panels.entries()) {
        const image = new Image();
        image.src = panel.dataUrl;
        await image.decode();
        const x = (index % columns) * cellWidth + gutter;
        const y = Math.floor(index / columns) * cellHeight + gutter;
        const width = cellWidth - 2 * gutter;
        const height = cellHeight - header - 2 * gutter;
        context.fillStyle = "#202020";
        context.fillRect(x, y, width, header);
        context.fillStyle = "white";
        context.font = `bold ${Math.floor(header * 0.65)}px sans-serif`;
        context.textBaseline = "middle";
        context.fillText(panel.label, x + gutter, y + header / 2, width - 2 * gutter);
        const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight, 1);
        const drawnWidth = Math.max(1, Math.round(image.naturalWidth * scale));
        const drawnHeight = Math.max(1, Math.round(image.naturalHeight * scale));
        context.drawImage(image, x + Math.floor((width - drawnWidth) / 2), y + header + Math.floor((height - drawnHeight) / 2), drawnWidth, drawnHeight);
    }
    return canvas.toDataURL("image/png");
}
