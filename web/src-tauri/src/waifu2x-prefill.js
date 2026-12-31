(() => {
    if (location.origin !== "https://www.waifu2x.net") return;
    window.addEventListener("load", () => {
        const input = document.querySelector('input[type="file"][name="file"]');
        if (!input) return;
        const bytes = Uint8Array.from(atob(__CANVAS_IMAGE_BASE64__), (character) => character.charCodeAt(0));
        const transfer = new DataTransfer();
        transfer.items.add(new File([bytes], "canvas-source.png", { type: "image/png" }));
        input.files = transfer.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
    }, { once: true });
})();
