import { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { api } from '../api';

/** Mostra um anexo de imagem buscando-o com o token, sem expor o token na URL. */
export function AttachmentImage({ id, name, className, link = false }: { id: string; name: string; className: string; link?: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    let created: string | null = null;
    api
      .uploadBlobUrl(id)
      .then((u) => {
        created = u;
        if (alive) setUrl(u);
        else URL.revokeObjectURL(u);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [id]);

  if (failed) {
    return (
      <span className={`flex items-center justify-center bg-ink-850 text-ink-400 ${className}`} title={`${name}: não foi possível abrir`}>
        <ImageOff size={16} aria-hidden="true" />
        <span className="sr-only">{name}: não foi possível abrir</span>
      </span>
    );
  }
  if (!url) return <span className={`block animate-pulse bg-ink-850 motion-reduce:animate-none ${className}`} aria-label={`Carregando ${name}`} />;
  const img = <img src={url} alt={name} className={className} />;
  return link ? (
    <a href={url} target="_blank" rel="noreferrer noopener" title={name}>
      {img}
    </a>
  ) : (
    img
  );
}
