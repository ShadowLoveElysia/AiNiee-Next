import { useState } from 'react';
import { Boxes } from 'lucide-react';

export function ProviderLogo({ id, url, name, className = '' }: { id: string; url?: string; name: string; className?: string }) {
  const source = url || `/api/providers/logos/${encodeURIComponent(id || 'custom')}`;
  const [failedSource, setFailedSource] = useState('');
  return <span className={`provider-logo ${className}`}>
    {failedSource === source ? <Boxes size={22} aria-hidden="true" /> : <img src={source} alt={name} loading="lazy" onError={() => setFailedSource(source)} />}
  </span>;
}
