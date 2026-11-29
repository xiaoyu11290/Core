/** Lets legacy ChatGPT widgets use the same sandboxed MCP bridge as standard components. */
export function injectChatGptWidgetBridge(html: string): string {
  const bridge = `<script>
(() => {
  if (window.openai) return;
  const globals = { theme: 'light', displayMode: 'inline', toolInput: null, toolOutput: null, toolResponseMetadata: null, widgetState: null };
  const pending = new Map();
  let nextId = 0;
  const post = (message) => parent.postMessage({ jsonrpc: '2.0', ...message }, '*');
  const notify = (method, params = {}) => post({ method, params });
  const request = (method, params) => new Promise((resolve, reject) => {
    if (pending.size >= 16) return reject(new Error('Too many widget requests.'));
    const id = ++nextId;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('Widget request timed out.'));
    }, 30000);
    pending.set(id, { resolve, reject, timer });
    post({ id, method, params });
  });
  const update = (changes) => {
    Object.assign(globals, changes);
    window.dispatchEvent(new CustomEvent('openai:set_globals', { detail: { globals: changes } }));
  };
  const hostContext = ({ theme, displayMode, containerDimensions, locale } = {}) => {
    const changes = {};
    if (theme) changes.theme = theme;
    if (displayMode) changes.displayMode = displayMode;
    if (locale) changes.locale = locale;
    if (containerDimensions) changes.maxHeight = containerDimensions.maxHeight ?? containerDimensions.height;
    update(changes);
  };
  const reportSize = (height) => notify('ui/notifications/size-changed', { height });
  window.openai = Object.assign(globals, {
    callTool: (name, args = {}) => request('tools/call', { name, arguments: args }),
    sendFollowUpMessage: ({ prompt }) => request('ui/message', { role: 'user', content: [{ type: 'text', text: prompt }] }),
    openExternal: ({ href }) => request('ui/open-link', { url: href }),
    requestDisplayMode: ({ mode }) => request('ui/request-display-mode', { mode }),
    notifyIntrinsicHeight: (height) => reportSize(height),
    setWidgetState: (widgetState) => update({ widgetState }),
  });
  window.addEventListener('message', (event) => {
    if (event.source !== parent || event.data?.jsonrpc !== '2.0') return;
    const { id, method, params, result, error } = event.data;
    if (method === 'ui/resource-teardown') {
      post({ id, result: {} });
    } else if (method === 'ui/notifications/tool-input') {
      update({ toolInput: params?.arguments ?? {} });
    } else if (method === 'ui/notifications/tool-result') {
      update({ toolOutput: params?.structuredContent ?? params?.content ?? null, toolResponseMetadata: params?._meta ?? null });
    } else if (method === 'ui/notifications/host-context-changed') {
      hostContext(params);
    } else if (method === undefined && pending.has(id)) {
      const item = pending.get(id);
      pending.delete(id);
      clearTimeout(item.timer);
      if (error) item.reject(new Error(error.message));
      else item.resolve(result);
    }
  });
  document.addEventListener('DOMContentLoaded', () => {
    void request('ui/initialize', {
      protocolVersion: '2026-01-26',
      appInfo: { name: 'ChatGPT widget', version: '1' },
      appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] },
    }).then((result) => {
      hostContext(result.hostContext);
      notify('ui/notifications/initialized');
      let height = 0;
      new ResizeObserver(() => {
        const measured = Math.ceil(document.body.getBoundingClientRect().height);
        if (measured > 0 && measured !== height) {
          height = measured;
          reportSize(height);
        }
      }).observe(document.body);
    }).catch(() => {});
  });
})();
</script>`;
  const doctype = /^\uFEFF?\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? "";
  return `${doctype || "<!doctype html>"}${bridge}${html.slice(doctype.length)}`;
}
