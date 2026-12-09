import { Check, RotateCw, X } from 'lucide-react';
import type { PieceStatus, TeamPiece } from '@vibeforge/shared';

const WEIGHT_LABEL = { leve: 'leve', media: 'média', forte: 'forte' } as const;

const STATUS_TEXT: Record<PieceStatus, string> = {
  waiting: 'na fila',
  running: 'trabalhando',
  retry: 'passando para outra IA',
  done: 'pronto',
  failed: 'não saiu: o orquestrador faz',
};

function StatusMark({ status }: { status: PieceStatus }) {
  switch (status) {
    case 'done':
      return <Check size={14} className="text-emerald-400" aria-hidden="true" />;
    case 'failed':
      return <X size={14} className="text-red-300" aria-hidden="true" />;
    case 'retry':
      return <RotateCw size={13} className="text-amber-300" aria-hidden="true" />;
    case 'running':
      return (
        <span
          className="h-2 w-2 rounded-full bg-forge-400 shadow-[0_0_8px_var(--color-forge-500)] animate-pulse motion-reduce:animate-none"
          aria-hidden="true"
        />
      );
    default:
      return <span className="h-2 w-2 rounded-full border border-steel-600" aria-hidden="true" />;
  }
}

/** Os pedaços em que o orquestrador dividiu o pedido, e quem está fazendo cada um. */
export function TeamPieces({ pieces }: { pieces: TeamPiece[] }) {
  if (pieces.length === 0) return null;
  const done = pieces.filter((p) => p.status === 'done' || p.status === 'failed').length;
  return (
    <section aria-label="Trabalho dividido pela equipe" className="mb-3 rounded-xl border border-ink-800 bg-ink-900/70 p-3">
      <p className="mb-2 text-xs text-ink-400">
        A equipe dividiu o trabalho em {pieces.length} pedaços: {done} de {pieces.length} prontos
      </p>
      <ul className="space-y-1.5">
        {pieces.map((piece) => (
          <li key={piece.id} className="flex items-start gap-2.5 text-sm">
            <span className="flex h-5 w-4 shrink-0 items-center justify-center">
              <StatusMark status={piece.status} />
            </span>
            {/* No celular, quem está fazendo vai para a linha de baixo: o título não pode sumir. */}
            <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-3">
              <p className={`truncate sm:min-w-0 sm:flex-1 ${piece.status === 'waiting' ? 'text-ink-400' : 'text-ink-100'}`}>
                {piece.title}
                <span className="ml-1.5 text-xs text-ink-400">({WEIGHT_LABEL[piece.weight]})</span>
              </p>
              <p className="truncate text-xs text-ink-400 sm:shrink-0 sm:text-right" title={piece.error ?? undefined}>
                {piece.label ? (
                  <>
                    <span className="text-ink-300">{piece.label}</span>
                    {piece.model && <code className="ml-1 font-mono text-[11px] text-steel-400">{piece.model}</code>}
                    <span className="sr-only">: {STATUS_TEXT[piece.status]}</span>
                    {piece.status === 'retry' && <span className="ml-1.5 text-amber-300/90">passando adiante</span>}
                    {piece.status === 'done' && piece.files !== null && (
                      <span className="ml-1.5 text-emerald-300/90">
                        {piece.files} {piece.files === 1 ? 'arquivo' : 'arquivos'}
                      </span>
                    )}
                  </>
                ) : (
                  STATUS_TEXT[piece.status]
                )}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
