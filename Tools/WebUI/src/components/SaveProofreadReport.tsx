import { useEffect, useRef, useState } from 'react';
import { Download, LoaderCircle } from 'lucide-react';
import { ApiClient, errorMessage } from '../api/client';
import { t } from '../i18n';
import { downloadRules } from './glossaryFields';
import { useNotify } from './Notifications';

interface Props {
  api: ApiClient;
  projectPath: string;
  reportFile?: string;
  disabled?: boolean;
  active?: boolean;
}

export function SaveProofreadReport(props: Props) {
  return <ReportDownload key={JSON.stringify([props.projectPath, props.reportFile])} {...props} />;
}

function ReportDownload({ api, projectPath, reportFile, disabled = false, active = true }: Props) {
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | undefined>(undefined);
  const notify = useNotify();
  useEffect(() => {
    if (!active) { request.current?.abort(); request.current = undefined; setBusy(false); }
    return () => { request.current?.abort(); request.current = undefined; };
  }, [active]);
  const save = async () => {
    if (!active || disabled || request.current || !projectPath) return;
    const controller = new AbortController(); request.current = controller; setBusy(true);
    try {
      const query = new URLSearchParams({ project_path: projectPath, ...(reportFile ? { report_file: reportFile } : {}) });
      const result = await api.request<{ filename: string; content: string }>(`/proofread/report/download?${query}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      const filename = result.filename.split(/[\\/]/).pop() || 'AIProofreadSuggestionReport.json';
      downloadRules(filename, result.content);
      notify(t('gui.cacheEditor.proofread.savedReport'));
    } catch (failure) { if (!controller.signal.aborted) notify(errorMessage(failure), true); }
    finally { if (request.current === controller) { request.current = undefined; setBusy(false); } }
  };
  return <button type="button" className="secondary-button" disabled={!active || disabled || busy || !projectPath} onClick={() => void save()}>
    {busy ? <LoaderCircle size={15} className="spin" /> : <Download size={15} />}{t('gui.cacheEditor.proofread.saveReport')}
  </button>;
}
