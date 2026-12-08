import { unzipSync, zipSync, Zip, ZipPassThrough } from "fflate";

type ZipFile = {
    name: string;
    data?: BlobPart;
    size?: number;
    load?: () => Promise<BlobPart>;
};

export async function createZip(files: ZipFile[]) {
    const entries = await Promise.all(
        files.map(async (file) => {
            const source = file.load ? await file.load() : file.data ?? "";
            const data = new Uint8Array(await new Blob([source]).arrayBuffer());
            return [file.name, data] as const;
        }),
    );
    return new Blob([zipSync(Object.fromEntries(entries), { level: 0 })], { type: "application/zip" });
}

export function createZipStream(files: ZipFile[], onProgress?: (written: number, total: number) => void) {
    const total = files.reduce((size, file) => size + (file.size ?? new Blob([file.data ?? ""]).size) + 108 + new TextEncoder().encode(file.name).length * 2, 22);
    let archive: Zip | undefined;
    let resumeProducer: (() => void) | undefined;
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
        start(controller) {
            let written = 0;
            archive = new Zip((error, chunk, final) => {
                if (error) return void controller.error(error);
                if (chunk?.length) {
                    written += chunk.length;
                    controller.enqueue(chunk);
                    onProgress?.(written, total);
                }
                if (final) controller.close();
            });
            void (async () => {
                for (const file of files) {
                    if (cancelled) return;
                    const entry = new ZipPassThrough(file.name);
                    archive?.add(entry);
                    const source = file.load ? await file.load() : file.data ?? "";
                    const reader = new Blob([source]).stream().getReader();
                    while (true) {
                        if (cancelled) {
                            await reader.cancel();
                            return;
                        }
                        const { done, value } = await reader.read();
                        if (done) {
                            entry.push(new Uint8Array(), true);
                            break;
                        }
                        entry.push(value, false);
                        if (controller.desiredSize !== null && controller.desiredSize <= 0) await new Promise<void>((resolve) => { resumeProducer = resolve; });
                    }
                }
                archive?.end();
            })().catch((error) => controller.error(error));
        },
        pull() {
            resumeProducer?.();
            resumeProducer = undefined;
        },
        cancel() {
            cancelled = true;
            archive?.terminate();
            resumeProducer?.();
        },
    });
    return { stream, total };
}

export async function readZip(file: Blob) {
    const entries = unzipSync(new Uint8Array(await file.arrayBuffer()));
    return new Map(Object.entries(entries).map(([name, data]) => [name, new Blob([data])]));
}
