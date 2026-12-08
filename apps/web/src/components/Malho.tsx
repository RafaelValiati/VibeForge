/**
 * Malho, o ferreiro do VibeForge. Desenho original em SVG.
 * - <MalhoAtAnvil>: corpo inteiro na bigorna; com `working`, martela e solta faíscas.
 * - <MalhoHead>: cabeça, usada como avatar das respostas.
 */

const SKIN = '#e9b48a';
const SKIN_SHADE = '#d4966b';
const BEARD = '#c0612f';
const BEARD_DARK = '#9a4422';
const BANDANA = '#7d2f1a';
const STEEL = '#4f5b66';
const STEEL_LIGHT = '#c5ced7';
const SOOT = '#15110e';

/** Cabeça no sistema de coordenadas do corpo inteiro (centro em 80,70). */
function HeadArt() {
  return (
    <g>
      <circle cx="60" cy="73" r="5" fill={SKIN_SHADE} />
      <circle cx="100" cy="73" r="5" fill={SKIN_SHADE} />
      <circle cx="80" cy="71" r="20" fill={SKIN} />
      {/* bandana */}
      <path d="M60.5 66 Q61 48 80 48 Q99 48 99.5 66 Q90 60 80 60 Q70 60 60.5 66Z" fill={BANDANA} />
      {/* óculos de proteção na testa */}
      <path d="M61 60 Q80 54 99 60" fill="none" stroke={STEEL} strokeWidth="3" />
      <circle cx="72" cy="57.5" r="6" fill={STEEL} stroke={STEEL_LIGHT} strokeWidth="1.8" />
      <circle cx="88" cy="57.5" r="6" fill={STEEL} stroke={STEEL_LIGHT} strokeWidth="1.8" />
      <circle cx="70" cy="55.5" r="1.6" fill="#fff" opacity="0.75" />
      <circle cx="86" cy="55.5" r="1.6" fill="#fff" opacity="0.75" />
      {/* sobrancelhas e olhos */}
      <path d="M69.5 67 L77 66" stroke={BEARD_DARK} strokeWidth="2.6" strokeLinecap="round" />
      <path d="M83 66 L90.5 67" stroke={BEARD_DARK} strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="74" cy="71.5" r="2.1" fill={SOOT} />
      <circle cx="86" cy="71.5" r="2.1" fill={SOOT} />
      <ellipse cx="80" cy="77" rx="3.4" ry="2.8" fill={SKIN_SHADE} />
      {/* barba e bigode */}
      <path d="M60.5 74 Q59 99 80 105 Q101 99 99.5 74 Q93 87 80 87 Q67 87 60.5 74Z" fill={BEARD} />
      <path d="M69 82.5 Q80 76.5 91 82.5 Q86.5 86.5 80 84.5 Q73.5 86.5 69 82.5Z" fill={BEARD_DARK} />
      <path d="M76.5 89.5 Q80 92 83.5 89.5" fill="none" stroke={SOOT} strokeWidth="1.6" strokeLinecap="round" opacity="0.7" />
    </g>
  );
}

export function MalhoHead({ size = 32, working = false }: { size?: number; working?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="shrink-0">
      <circle cx="32" cy="32" r="32" fill="#2a231d" />
      <g className={working ? 'malho-head-working' : undefined}>
        <g transform="translate(32 33) scale(0.92) translate(-80 -74)">
          <HeadArt />
        </g>
      </g>
    </svg>
  );
}

export function MalhoAtAnvil({ working = false, className = '' }: { working?: boolean; className?: string }) {
  return (
    <svg
      viewBox="0 0 240 200"
      role="img"
      aria-label={working ? 'Malho, o ferreiro, martelando na bigorna' : 'Malho, o ferreiro, ao lado da bigorna'}
      className={`${working ? 'malho-working' : ''} ${className}`}
    >
      <ellipse cx="128" cy="190" rx="96" ry="7" fill="#000" opacity="0.35" />

      {/* pernas e botas */}
      <rect x="63" y="148" width="14" height="38" rx="5" fill="#3a3028" />
      <rect x="84" y="148" width="14" height="38" rx="5" fill="#3a3028" />
      <ellipse cx="69" cy="187" rx="11" ry="5" fill={SOOT} />
      <ellipse cx="92" cy="187" rx="11" ry="5" fill={SOOT} />

      {/* camisa e avental de couro */}
      <path d="M52 112 Q52 94 70 92 H90 Q108 94 108 112 V152 Q108 158 102 158 H58 Q52 158 52 152Z" fill="#5f6c78" />
      <path d="M60 104 H100 V162 Q100 166 96 166 H64 Q60 166 60 162Z" fill="#7a4a2a" />
      <path d="M60 104 L66 92 M100 104 L94 92" stroke="#5b3720" strokeWidth="3" />
      <rect x="71" y="128" width="18" height="12" rx="2.5" fill="#5b3720" />

      {/* bigorna */}
      <path
        d="M112 150 H192 Q206 150 216 143 Q205 163 184 163 H176 V172 H192 V184 H112 V172 H128 V163 H122 Q112 161 112 150Z"
        fill={STEEL}
      />
      <path d="M114 150.5 H191" stroke="#8e9ba8" strokeWidth="2" strokeLinecap="round" />

      {/* ferro em brasa sobre a bigorna */}
      <rect className="malho-bar" x="134" y="143.5" width="38" height="7" rx="3.5" fill="#e2552b" />

      {/* braço da frente segurando a tenaz */}
      <path d="M58 108 Q74 136 112 141" fill="none" stroke="#5f6c78" strokeWidth="13" strokeLinecap="round" />
      <circle cx="113" cy="141" r="6" fill={SKIN} />
      <path d="M116 139 L140 145 M116 143 L140 147" stroke={STEEL_LIGHT} strokeWidth="2.4" strokeLinecap="round" />

      <HeadArt />

      {/* braço do martelo: gira a partir do ombro */}
      <g className="malho-arm" style={working ? undefined : { transform: 'rotate(-38deg)' }}>
        <path d="M102 100 Q122 104 136 118" fill="none" stroke="#5f6c78" strokeWidth="12" strokeLinecap="round" />
        <circle cx="138" cy="120" r="6.5" fill={SKIN} />
        <path d="M138 120 L154 135" stroke="#7a4a2a" strokeWidth="4.5" strokeLinecap="round" />
        <rect x="143" y="129" width="24" height="13" rx="2.5" fill={STEEL} transform="rotate(43 155 135.5)" />
        <rect x="143" y="129" width="24" height="3" rx="1.5" fill="#8e9ba8" transform="rotate(43 155 135.5)" />
      </g>

      {/* faíscas no momento da batida */}
      <g className="malho-sparks" fill="#ffd36b">
        <circle cx="134" cy="132" r="2" />
        <circle cx="176" cy="130" r="2.4" />
        <circle cx="186" cy="138" r="1.6" fill="#f7b04f" />
        <circle cx="126" cy="138" r="1.5" fill="#f7b04f" />
        <path d="M142 128 l-6 -9 M168 126 l6 -10 M180 134 l10 -5 M128 134 l-10 -4" stroke="#ffd36b" strokeWidth="2" strokeLinecap="round" />
      </g>
    </svg>
  );
}
