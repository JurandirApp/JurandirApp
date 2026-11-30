/**
 * Display de mesa (A6, 105 × 148 mm) com o QR do Jurandir: marca no topo,
 * mascote, QR com o mascote no meio, chamada "Escaneie e fale com o Jurandir!",
 * balão, e rodapé escuro com endereço, horário e a LOGO DO ESTABELECIMENTO.
 *
 * Tudo em milímetros e estilos inline: a prévia na tela é igual ao impresso e
 * o componente não depende do Tailwind (renderiza em qualquer página).
 * O QR vem pronto (SVG do `lib/qr/encode` com nível H — aguenta o mascote no
 * centro cobrindo bem menos que os 30% que o nível H recupera).
 */

const INK = "#141821";
const CREAM = "#EDD8A3";
const CORAL = "#FF6B4A";

export type QrTentProps = {
  /** Mesa/guarda-sol (fica pequeno no canto, pra equipe saber qual é qual). */
  label: string;
  /** SVG do QR (string gerada no servidor por `qrSvg(..., { ecl: "H" })`). */
  qrSvg: string;
  estName: string;
  logoImg?: string | null;
  address?: string | null;
  hours?: string | null;
  texts: { headline1: string; headline2: string; bubble: string };
  /** Mostra o nome da mesa no canto (padrão: sim). */
  showLabel?: boolean;
  /** Mostra a logo/nome do estabelecimento no rodapé (padrão: sim). */
  showLogo?: boolean;
};

export function QrTent({
  label,
  qrSvg,
  estName,
  logoImg,
  address,
  hours,
  texts,
  showLabel = true,
  showLogo = true,
}: QrTentProps) {
  return (
    <div
      className="qr-tent"
      style={{
        position: "relative",
        width: "105mm",
        height: "148mm",
        boxSizing: "border-box",
        background: CREAM,
        color: INK,
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        fontFamily:
          "var(--font-display), 'Bricolage Grotesque', system-ui, sans-serif",
        breakInside: "avoid",
        pageBreakInside: "avoid",
      }}
    >
      {/* Mesa (discreto, canto superior direito). */}
      {showLabel && (
        <span
          style={{
            position: "absolute",
            top: "3mm",
            right: "3.5mm",
            fontSize: "2.6mm",
            fontWeight: 700,
            color: "rgba(20,24,33,.55)",
            letterSpacing: ".02em",
          }}
        >
          {label}
        </span>
      )}

      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/jurandir-wordmark.svg"
        alt="Jurandir — seu garçom digital"
        style={{ width: "52mm", marginTop: "6mm" }}
      />

      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/jurandir-mascot.svg"
        alt=""
        style={{ height: "15mm", marginTop: "1.5mm" }}
      />

      {/* QR + riscos + mão apontando. */}
      <div style={{ position: "relative", marginTop: "1mm" }}>
        <Ticks side="left" />
        <Ticks side="right" />
        <div
          style={{
            position: "relative",
            width: "56mm",
            height: "56mm",
            background: "#fff",
            border: `0.7mm solid ${INK}`,
            borderRadius: "4mm",
            padding: "1.2mm",
            boxSizing: "border-box",
          }}
        >
          {/* SVG gerado por lib/qr/encode (só números e atributos fixos). */}
          <div
            style={{ width: "100%", height: "100%" }}
            dangerouslySetInnerHTML={{ __html: qrSvg }}
          />
          <div
            style={{
              position: "absolute",
              left: "50%",
              top: "50%",
              width: "13mm",
              height: "13mm",
              transform: "translate(-50%,-50%)",
              background: "#fff",
              borderRadius: "50%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/jurandir-mascot.svg" alt="" style={{ height: "11mm" }} />
          </div>
        </div>
        <Hand
          style={{
            position: "absolute",
            right: "-17mm",
            top: "15mm",
            width: "15mm",
          }}
        />
      </div>

      <p
        style={{
          margin: "3.5mm 0 0",
          textAlign: "center",
          fontWeight: 800,
          fontSize: "6mm",
          lineHeight: 1.05,
          textTransform: "uppercase",
          letterSpacing: "-.01em",
        }}
      >
        {texts.headline1}
        <br />
        {texts.headline2}
      </p>

      {/* Balão com a mão apontando pra ele. */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "1.5mm",
          marginTop: "2.5mm",
        }}
      >
        <Hand flip style={{ width: "10mm" }} />
        <div
          style={{
            border: `0.45mm solid ${INK}`,
            borderRadius: "3.5mm",
            background: "rgba(255,255,255,.35)",
            padding: "1.4mm 3mm",
            fontSize: "3mm",
            lineHeight: 1.2,
            maxWidth: "62mm",
            textAlign: "center",
            fontFamily:
              "var(--font-body), 'Hanken Grotesk', system-ui, sans-serif",
          }}
        >
          {texts.bubble}
        </div>
      </div>

      {/* Rodapé escuro com endereço · logo do estabelecimento · horário. */}
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          height: "17mm",
          background: INK,
          color: "#fff",
          display: "grid",
          gridTemplateColumns: "1fr 24mm 1fr",
          alignItems: "center",
          padding: "0 3.5mm",
          boxSizing: "border-box",
          fontFamily:
            "var(--font-body), 'Hanken Grotesk', system-ui, sans-serif",
        }}
      >
        <FooterInfo icon="pin" text={address} />
        <span />
        <FooterInfo icon="clock" text={hours} align="right" />
      </div>
      {showLogo && (
        <div
          style={{
            position: "absolute",
            left: "50%",
            bottom: "4mm",
            width: "21mm",
            height: "21mm",
            transform: "translateX(-50%)",
            borderRadius: "50%",
            border: `0.8mm solid ${CREAM}`,
            background: logoImg ? "#fff" : CORAL,
            overflow: "hidden",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            boxSizing: "border-box",
          }}
        >
          {logoImg ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={logoImg}
              alt={estName}
              style={{ width: "100%", height: "100%", objectFit: "cover" }}
            />
          ) : (
            <span
              style={{
                color: "#fff",
                fontWeight: 800,
                fontSize:
                  estName.length > 22
                    ? "2.3mm"
                    : estName.length > 12
                      ? "2.8mm"
                      : "3.6mm",
                lineHeight: 1.05,
                textAlign: "center",
                textTransform: "uppercase",
                padding: "0 2.2mm",
                overflowWrap: "break-word",
                hyphens: "auto",
              }}
            >
              {estName}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function FooterInfo({
  icon,
  text,
  align = "left",
}: {
  icon: "pin" | "clock";
  text?: string | null;
  align?: "left" | "right";
}) {
  if (!text) return <span />;
  const svg =
    icon === "pin" ? (
      <svg viewBox="0 0 24 24" width="100%" height="100%" aria-hidden>
        <path
          d="M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"
          fill={CORAL}
        />
      </svg>
    ) : (
      <svg viewBox="0 0 24 24" width="100%" height="100%" aria-hidden>
        <circle
          cx="12"
          cy="12"
          r="9"
          fill="none"
          stroke={CREAM}
          strokeWidth="2"
        />
        <path
          d="M12 7v5l3 2"
          fill="none"
          stroke={CREAM}
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
    );
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "1.2mm",
        flexDirection: align === "right" ? "row-reverse" : "row",
        textAlign: align,
        minWidth: 0,
      }}
    >
      <span style={{ width: "3.6mm", height: "3.6mm", flexShrink: 0 }}>
        {svg}
      </span>
      <span
        style={{
          fontSize: "2.4mm",
          lineHeight: 1.2,
          display: "-webkit-box",
          WebkitLineClamp: 3,
          WebkitBoxOrient: "vertical",
          overflow: "hidden",
        }}
      >
        {text}
      </span>
    </div>
  );
}

/** Três riscos de "destaque" ao lado do QR. */
function Ticks({ side }: { side: "left" | "right" }) {
  const left = side === "left";
  return (
    <svg
      viewBox="0 0 20 30"
      aria-hidden
      style={{
        position: "absolute",
        width: "6mm",
        top: left ? "20mm" : "4mm",
        [left ? "left" : "right"]: "-7.5mm",
        transform: left ? undefined : "scaleX(-1)",
      }}
    >
      <g stroke={INK} strokeWidth="2.4" strokeLinecap="round">
        <path d="M16 4 L8 0.5" />
        <path d="M16 15 L5 15" />
        <path d="M16 26 L8 29.5" />
      </g>
    </svg>
  );
}

/** Mão de luva apontando (pra esquerda; `flip` aponta pra direita). */
function Hand({
  flip,
  style,
}: {
  flip?: boolean;
  style?: React.CSSProperties;
}) {
  return (
    <svg
      viewBox="0 0 64 40"
      aria-hidden
      style={{
        ...style,
        transform: flip ? "scaleX(-1)" : undefined,
        overflow: "visible",
      }}
    >
      <g
        fill="#fff"
        stroke={INK}
        strokeWidth="2.6"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        {/* punho */}
        <rect x="50" y="9" width="10" height="24" rx="2.5" />
        {/* palma com os dedos dobrados */}
        <path d="M50 12 C44 9 36 9 31 11 L31 33 C36 35 44 35 50 31 Z" />
        {/* indicador apontando */}
        <path d="M33 11.5 L6 11.5 C2.5 11.5 2.5 18.5 6 18.5 L33 18.5" />
        {/* polegar */}
        <path d="M38 11 C38 6 44 4 47 7.5 C48.5 9.5 47 11 45 11.5" />
      </g>
      <g fill="none" stroke={INK} strokeWidth="2.2" strokeLinecap="round">
        <path d="M31 24 C27 24 27 30 31 30" />
        <path d="M31 18.5 C27.5 18.5 27.5 24 31 24" />
      </g>
    </svg>
  );
}
