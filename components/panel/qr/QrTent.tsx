/**
 * Display de mesa com o QR do Jurandir — implementação do design
 * "Cardapio QR Jurandir" (Claude Design), com o fundo no creme original da
 * marca (#EDD8A3). O design tem 400 × 600 px; aqui cada px vira 0,2465 mm
 * (98,6 × 147,9 mm), então cabem 4 por folha A4 (encostados) e a tela mostra igual ao
 * impresso. Estilos inline: não depende do Tailwind.
 *
 * O QR vem pronto (SVG do `lib/qr/encode` com nível H — o mascote no centro
 * cobre bem menos que os 30% que o nível H recupera).
 */

const CREAM = "#EDD8A3"; // fundo original do Jurandir
const BUBBLE = "#f7edd3";
const INK = "#1d1a16";
const FOOTER = "#1b1a18";
const GOLD = "#b8893a";
const PIN = "#d9363e";
const FOOTER_TEXT = "#f3e6c4";

/** px do design → mm. */
const u = (px: number) => `${(px * 0.2465).toFixed(3)}mm`;

export type QrTentProps = {
  /** Mesa/guarda-sol (pequeno no canto, pra equipe saber qual é qual). */
  label: string;
  /** SVG do QR (string gerada no servidor por `qrSvg(..., { ecl: "H" })`). */
  qrSvg: string;
  estName: string;
  logoImg?: string | null;
  /** Fundo do círculo da logo ("transparent" = sem fundo e sem borda). */
  logoBg?: string;
  /** Endereço e horário do rodapé — `\n` quebra a linha. */
  address?: string | null;
  hours?: string | null;
  texts: { headline1: string; headline2: string; bubble: string };
  /** Fonte do design (Fredoka) — a página passa a família carregada. */
  fontFamily?: string;
  showLabel?: boolean;
  showLogo?: boolean;
};

export function QrTent({
  label,
  qrSvg,
  estName,
  logoImg,
  logoBg = "#ffffff",
  address,
  hours,
  texts,
  fontFamily = "'Fredoka', system-ui, sans-serif",
  showLabel = true,
  showLogo = true,
}: QrTentProps) {
  return (
    <div
      className="qr-tent"
      style={{
        width: u(400),
        height: u(600),
        background: CREAM,
        boxSizing: "border-box",
        fontFamily,
        color: INK,
        breakInside: "avoid",
        pageBreakInside: "avoid",
        WebkitPrintColorAdjust: "exact",
        printColorAdjust: "exact",
      }}
    >
      <div
        style={{
          position: "relative",
          width: "100%",
          height: "100%",
          // A borda escura é a própria beirada do display (linha de corte):
          // sem margem creme por fora nem moldura interna.
          border: `${u(1.5)} solid ${FOOTER}`,
          boxSizing: "border-box",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          overflow: "hidden",
        }}
      >
        {showLabel && (
          <span
            style={{
              position: "absolute",
              top: u(8),
              right: u(10),
              fontSize: u(11),
              fontWeight: 600,
              color: "rgba(29,26,22,.55)",
            }}
          >
            {label}
          </span>
        )}

        <div style={{ marginTop: u(18), fontSize: u(54), fontWeight: 700, lineHeight: 0.95, letterSpacing: u(-1) }}>
          Jurandir
        </div>
        <div style={{ fontSize: u(13), fontWeight: 600, letterSpacing: u(2.4), marginTop: u(2) }}>
          SEU GARÇOM DIGITAL
        </div>

        <div
          aria-hidden
          style={{
            width: u(84),
            height: u(74),
            marginTop: u(6),
            background: "url('/qr-jurandir.png') center/contain no-repeat",
          }}
        />

        {/* QR com os riscos dourados dos dois lados e o mascote no centro. */}
        <div style={{ position: "relative", width: u(176), height: u(176), marginTop: u(6) }}>
          <Tick left={-30} top={30} w={18} rot={30} />
          <Tick left={-36} top={86} w={22} rot={0} />
          <Tick left={-30} top={142} w={18} rot={-30} />
          <Tick right={-30} top={30} w={18} rot={-30} />
          <Tick right={-36} top={86} w={22} rot={0} />
          <Tick right={-30} top={142} w={18} rot={30} />
          <div
            style={{
              position: "absolute",
              inset: 0,
              background: "#ffffff",
              border: `${u(4)} solid ${INK}`,
              borderRadius: u(16),
              boxSizing: "border-box",
              padding: u(9),
            }}
          >
            {/* SVG gerado por lib/qr/encode (só números e atributos fixos). */}
            <div style={{ width: "100%", height: "100%" }} dangerouslySetInnerHTML={{ __html: qrSvg }} />
          </div>
          <div
            style={{
              position: "absolute",
              left: "50%",
              top: "50%",
              width: u(40),
              height: u(40),
              transform: "translate(-50%,-50%)",
              background: "#ffffff",
              borderRadius: u(6),
              padding: u(3),
              boxSizing: "border-box",
            }}
          >
            <div
              aria-hidden
              style={{ width: "100%", height: "100%", background: "url('/qr-jurandir.png') center/contain no-repeat" }}
            />
          </div>
        </div>

        <div
          style={{
            marginTop: u(8),
            fontSize: u(21),
            fontWeight: 700,
            lineHeight: 1.1,
            textAlign: "center",
            textTransform: "uppercase",
            letterSpacing: u(0.3),
          }}
        >
          {texts.headline1}
          <br />
          {texts.headline2}
        </div>

        {/* Balão com a mão do Jurandir apontando. */}
        <div style={{ position: "relative", marginTop: u(8), marginLeft: u(30) }}>
          <div
            aria-hidden
            style={{
              position: "absolute",
              left: u(-46),
              top: "50%",
              transform: "translateY(-50%)",
              width: u(62),
              height: u(44),
              zIndex: 1,
              background: "url('/qr-mao-jurandir.png') center/contain no-repeat",
            }}
          />
          <div
            style={{
              border: `${u(2)} solid ${INK}`,
              borderRadius: u(22),
              padding: `${u(7)} ${u(20)} ${u(7)} ${u(26)}`,
              fontSize: u(16),
              fontWeight: 500,
              lineHeight: 1.2,
              textAlign: "center",
              background: BUBBLE,
              maxWidth: u(250),
              textWrap: "balance",
              boxSizing: "border-box",
            }}
          >
            {texts.bubble}
          </div>
        </div>

        {/* Rodapé: endereço · (logo) · horário. */}
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            height: u(72),
            background: FOOTER,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: `0 ${u(14)}`,
            boxSizing: "border-box",
            color: FOOTER_TEXT,
          }}
        >
          <FooterInfo text={address} icon="pin" />
          <FooterInfo text={hours} icon="clock" />
        </div>

        {showLogo && (
          <div
            style={{
              position: "absolute",
              left: "50%",
              bottom: u(14),
              transform: "translateX(-50%)",
              width: u(92),
              height: u(92),
              borderRadius: "50%",
              background: logoBg === "transparent" ? "transparent" : logoBg,
              border: logoBg === "transparent" ? "none" : `${u(3)} solid ${FOOTER_TEXT}`,
              boxSizing: "border-box",
              overflow: "hidden",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {logoImg ? (
              <div
                role="img"
                aria-label={estName}
                style={{
                  width: "100%",
                  height: "100%",
                  backgroundImage: `url("${encodeURI(logoImg)}")`,
                  backgroundPosition: "center",
                  backgroundSize: "contain",
                  backgroundRepeat: "no-repeat",
                  backgroundOrigin: "content-box",
                  padding: logoBg === "transparent" ? u(4) : `${u(16)} ${u(10)}`,
                  boxSizing: "border-box",
                }}
              />
            ) : (
              <span
                style={{
                  fontWeight: 700,
                  fontSize: estName.length > 22 ? u(9) : estName.length > 12 ? u(11.5) : u(15),
                  lineHeight: 1.05,
                  textAlign: "center",
                  textTransform: "uppercase",
                  padding: `0 ${u(9)}`,
                  overflowWrap: "break-word",
                  color: logoBg === "transparent" || isDark(logoBg) ? "#ffffff" : INK,
                }}
              >
                {estName}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Tick({ left, right, top, w, rot }: { left?: number; right?: number; top: number; w: number; rot: number }) {
  return (
    <div
      aria-hidden
      style={{
        position: "absolute",
        ...(left != null ? { left: u(left) } : { right: u(right!) }),
        top: u(top),
        width: u(w),
        height: u(3),
        background: GOLD,
        borderRadius: u(2),
        transform: rot ? `rotate(${rot}deg)` : undefined,
      }}
    />
  );
}

function FooterInfo({ text, icon }: { text?: string | null; icon: "pin" | "clock" }) {
  if (!text) return <span />;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: u(7),
        fontSize: u(12.5),
        fontWeight: 500,
        lineHeight: 1.25,
        maxWidth: u(118),
      }}
    >
      {icon === "pin" ? (
        <svg width={u(18)} height={u(18)} viewBox="0 0 256 256" fill={PIN} style={{ flexShrink: 0 }} aria-hidden>
          <path d="M128 16a88.1 88.1 0 0 0-88 88c0 75.3 80 132.2 83.4 134.6a8 8 0 0 0 9.2 0C136 236.2 216 179.3 216 104a88.1 88.1 0 0 0-88-88Zm0 56a32 32 0 1 1-32 32 32 32 0 0 1 32-32Z" />
        </svg>
      ) : (
        <svg
          width={u(18)}
          height={u(18)}
          viewBox="0 0 256 256"
          fill="none"
          stroke={FOOTER_TEXT}
          strokeWidth="18"
          strokeLinecap="round"
          style={{ flexShrink: 0 }}
          aria-hidden
        >
          <circle cx="128" cy="128" r="96" />
          <path d="M128 72v56h56" />
        </svg>
      )}
      <div
        style={{
          whiteSpace: "pre-line",
          display: "-webkit-box",
          WebkitLineClamp: 3,
          WebkitBoxOrient: "vertical",
          overflow: "hidden",
        }}
      >
        {text}
      </div>
    </div>
  );
}

/** Cor escura (pra decidir texto branco ou escuro em cima). */
function isDark(hex: string): boolean {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return false;
  const n = parseInt(m[1], 16);
  const r = n >> 16;
  const g = (n >> 8) & 0xff;
  const b = n & 0xff;
  return 0.299 * r + 0.587 * g + 0.114 * b < 140;
}
