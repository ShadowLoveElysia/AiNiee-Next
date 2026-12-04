import { Component, type ReactNode } from 'react';

export class DiagnosticRootBoundary extends Component<{ children: ReactNode }, { failed: boolean; code: string; copyFailed: boolean }> {
  state = { failed: false, code: '', copyFailed: false };
  static getDerivedStateFromError(error: unknown) {
    const name = error instanceof Error ? error.name : 'UnexpectedError';
    return { failed: true, code: name.replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 80) };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return <main role="alert" style={{ maxWidth: 640, margin: '12vh auto', padding: 28, lineHeight: 1.7, fontFamily: 'system-ui, sans-serif' }}>
      <h1>界面遇到异常 / Interface error</h1>
      <p>可以重新加载界面。未保存的输入可能丢失；页面重载不会自动重跑任务。</p>
      <p>You can reload this page. Unsaved input may be lost; reloading will not restart tasks.</p>
      <p><code>{this.state.code}</code></p>
      <button type="button" onClick={() => window.location.reload()} style={{ padding: '10px 18px', marginRight: 12 }}>重新加载 / Reload</button>
      <button type="button" onClick={() => {
        const text = 'AiNiee WebUI interface error: ' + this.state.code;
        if (!navigator.clipboard) { this.setState({ copyFailed: true }); return; }
        void navigator.clipboard.writeText(text).catch(() => this.setState({ copyFailed: true }));
      }} style={{ padding: '10px 18px' }}>复制错误代码 / Copy error code</button>
      {this.state.copyFailed && <p>请手动复制上方错误代码 / Copy the error code shown above.</p>}
    </main>;
  }
}

