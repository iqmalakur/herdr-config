import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { appHome, exec, openOverlay, setShared, shared, watchFolder } from "herdr";


export function updateUsage(tabs, python, cx) {
  if (JSON.stringify(python) !== JSON.stringify(tabs.usagePython)) {
    for (const watch of tabs.usageWatches?.values() ?? []) watch.cancel();
    tabs.usageWatches = new Map();
    tabs.usagePython = python;
    tabs.usageHome = null;
  }
  if (!python || tabs.usagePending || tabs.usageWatches.has(appHome() + "/data")) return;
  if (!tabs.usageHome || tabs.usageWatches.size < 2) syncUsage(tabs, cx);
}

function watchUsage(tabs, folder, cx, inactive = false) {
  const watches = tabs.usageWatches;
  if (watches.has(folder)) return;
  cx.spawn(async context => {
    try {
      while (watches === tabs.usageWatches) {
        const watch = watchFolder(folder);
        watches.set(folder, watch);
        const changes = await watch;
        if (!changes.length || watches !== tabs.usageWatches) break;
        const pattern = inactive ? /usage\.sqlite3$/ : /rollout-.*\.jsonl$/;
        if (changes.some(path => path === folder || pattern.test(path))) {
          syncUsage(tabs, context);
          if (inactive) break;
        }
      }
    } catch {
      // Retry missing or unavailable folders on the next setup refresh.
    } finally {
      watches.delete(folder);
    }
  });
}

function syncUsage(tabs, cx) {
  if (tabs.usagePending) {
    tabs.usageDirty = true;
    return;
  }
  tabs.usagePending = true;
  cx.timer.after(250, context => context.spawn(async task => {
    const python = tabs.usagePython;
    try {
      if (!python) return;
      const [command, ...args] = python;
      const script = appHome() + "/mods/usage/usage.py";
      const call = async action => {
        const result = await exec(command, [...args, script, action]);
        if (result.code !== 0) throw new Error();
        return JSON.parse(result.stdout);
      };
      const starting = !tabs.usageHome;
      if (starting) {
        watchUsage(tabs, appHome() + "/data", task, true);
        const status = await call("status");
        if (python !== tabs.usagePython || !status.active) return;
        tabs.usageWatches.get(appHome() + "/data")?.cancel();
        tabs.usageHome = status.home;
      }
      for (const folder of ["sessions", "archived_sessions"]) {
        watchUsage(tabs, tabs.usageHome + "/" + folder, task);
      }
      const result = await call("sync");
      if (starting || result.added || result.warnings.length || shared("usage.sync") === "error") {
        setShared("usage.sync", result.last_sync);
      }
    } catch {
      if (shared("usage.sync") !== "error") setShared("usage.sync", "error");
      tabs.usageHome = null;
    } finally {
      tabs.usagePending = false;
      if (tabs.usageDirty && tabs.usagePython) {
        tabs.usageDirty = false;
        syncUsage(tabs, task);
      }
    }
  }));
}

export function usageButton(colors, showLabel, width, stop) {
  return h_flex().id("usage").h(28).w(width).flex_none().items_center()
    .justify_center().gap(6).rounded(7).text_size(12.5).text_color(colors.muted)
    .accessibility_label("Usage").tooltip("Usage").cursor_pointer()
    .hover(style => style.bg(colors.hover)).on_mouse_down("left", stop)
    .on_click(() => openOverlay({ mod: "usage", kind: "dialog", modal: false, width: 0.88, height: 0.88 }))
    .child(h_flex().gap(2).h(14).items_end().children([5, 10, 7, 14].map(height =>
      div().w(2).h(height).rounded(1).bg(colors.muted))))
    .when(showLabel, el => el.child("Usage"));
}
