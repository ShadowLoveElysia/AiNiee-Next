import { Component, type ErrorInfo, type ReactNode } from 'react';
import { t } from '../i18n';
import { useDiagnostics } from '../diagnostics/DiagnosticsProvider';
import type { DiagnosticInput } from '../diagnostics/contracts';
export { DiagnosticRootBoundary } from './DiagnosticRootBoundary';

class RuntimeBoundary extends Component<{ children: ReactNode; scope: string; resetKey?: string; report: (input: DiagnosticInput) => string; open: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error, _info: ErrorInfo) {
    if (this.props.scope === 'diagnostic-panel') return;
    this.props.report({ code: error.name || 'FrontendError', source: 'frontend', message: error.stack || error.message,
      stage: this.props.scope, blocking: !this.props.resetKey || this.props.scope === this.props.resetKey });
  }
  componentDidUpdate(previous: Readonly<typeof this.props>) {
    if (previous.resetKey !== this.props.resetKey && this.state.failed) this.setState({ failed: false });
  }
  render() {
    return this.state.failed ? <section className="diagnostic-boundary" role="alert">
      <h2>{t('gui.diagnostics.boundaryTitle')}</h2><p>{t('gui.diagnostics.boundaryHint')}</p>
      <div className="diagnostic-actions"><button className="secondary-button" type="button" onClick={() => this.setState({ failed: false })}>{t('gui.common.retry')}</button>
        {this.props.scope !== 'diagnostic-panel' && <button className="primary-button" type="button" onClick={this.props.open}>{t('gui.diagnostics.open')}</button>}</div>
    </section> : this.props.children;
  }
}
export function DiagnosticBoundary({ children, scope = 'page', resetKey }: { children: ReactNode; scope?: string; resetKey?: string }) {
  const diagnostics = useDiagnostics();
  return <RuntimeBoundary scope={scope} resetKey={resetKey} report={diagnostics.report} open={diagnostics.openRecent}>{children}</RuntimeBoundary>;
}

