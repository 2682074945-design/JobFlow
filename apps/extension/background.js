// JobFlow 岗位助手 — 让工具栏点击直接打开右侧常驻侧边栏
function enableActionClickSidePanel() {
  try {
    if (chrome.sidePanel && typeof chrome.sidePanel.setPanelBehavior === 'function') {
      const result = chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
      if (result && typeof result.catch === 'function') result.catch(() => {});
    }
  } catch {
    // 旧版 Chrome 不支持 setPanelBehavior 时由 action.onClicked 兜底
  }
}

if (chrome.runtime && chrome.runtime.onInstalled) {
  chrome.runtime.onInstalled.addListener(enableActionClickSidePanel);
}
if (chrome.runtime && chrome.runtime.onStartup) {
  chrome.runtime.onStartup.addListener(enableActionClickSidePanel);
}
enableActionClickSidePanel();

// 兜底：某些版本上 setPanelBehavior 未生效时，工具栏按钮点击仍打开侧边栏
try {
  if (chrome.action && chrome.action.onClicked && typeof chrome.action.onClicked.addListener === 'function') {
    chrome.action.onClicked.addListener(async (tab) => {
      if (!tab || !tab.windowId) return;
      try {
        if (chrome.sidePanel && typeof chrome.sidePanel.open === 'function') {
          await chrome.sidePanel.open({ windowId: tab.windowId });
        }
      } catch {
        // 忽略：用户可再次点击工具栏图标或通过扩展菜单打开侧边栏
      }
    });
  }
} catch {
  // ignore
}
