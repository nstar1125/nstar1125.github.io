// Gallery: picking a thumbnail under the video swaps the scene. BibTeX: the Copy button puts the entry on the clipboard.
(() => {
  document.querySelectorAll("[data-gallery]").forEach((root) => {
    const tabs = [...root.querySelectorAll('[role="tab"]')];
    const video = root.querySelector("video");
    const show = (tab) => {
      tabs.forEach((t) => t.setAttribute("aria-selected", String(t === tab)));
      // fade the old scene out, and back in once the new one can play
      video.style.opacity = "0";
      video.src = tab.dataset.src;
      video.addEventListener("loadeddata", () => {
        video.style.opacity = "1";
        video.play().catch(() => {});
      }, { once: true });
    };
    tabs.forEach((tab) => tab.addEventListener("click", () => show(tab)));
  });

  document.querySelectorAll("button[data-copy]").forEach((button) => {
    const label = button.textContent;
    button.addEventListener("click", async () => {
      const text = document.querySelector(button.dataset.copy).textContent;
      let ok = false;
      try {
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch {
        // no clipboard API (page not served over https): copy through a selection instead
        const area = document.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.append(area);
        area.select();
        ok = document.execCommand("copy");
        area.remove();
      }
      button.textContent = ok ? "Copied" : "Press Ctrl+C";
      setTimeout(() => (button.textContent = label), 1600);
    });
  });
})();
