import { errorText } from "./api";
import { store } from "./store";
import { h, toast } from "./ui";
import { importView } from "./views/importer";
import { readerView } from "./views/reader";
import { settingsView } from "./views/settings";
import { shelfView } from "./views/shelf";

const app = document.getElementById("app")!;
let cleanup: (() => void) | null = null;

function nav(hash: string) {
  if (location.hash === hash) return route();
  // 阅读页 → 书架用返回，保持安卓返回键的行为一致
  if (hash === "#/" && history.length > 1 && location.hash !== "" && location.hash !== "#/") {
    history.back();
    return;
  }
  location.hash = hash;
}

function route() {
  cleanup?.();
  cleanup = null;
  document.querySelectorAll(".overlay").forEach((o) => o.remove());
  const hash = location.hash || "#/";
  const read = /^#\/read\/(.+)$/.exec(hash);
  if (read) {
    cleanup = readerView(app, decodeURIComponent(read[1]), () => nav("#/"));
  } else if (hash === "#/import") {
    cleanup = importView(app, nav);
  } else if (hash === "#/settings") {
    cleanup = settingsView(app, nav);
  } else {
    cleanup = shelfView(app, nav);
  }
}

async function boot() {
  try {
    const warning = await store.load();
    if (warning) toast(warning, "error", 8000);
  } catch (e) {
    app.replaceChildren(h("div", { class: "fatal" }, h("h1", {}, "拾页无法启动"), h("p", {}, errorText(e))));
    return;
  }
  window.addEventListener("hashchange", route);
  route();
}

void boot();
