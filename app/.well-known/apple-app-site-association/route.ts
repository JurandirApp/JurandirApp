// Universal Links do iPhone: o QR da mesa (https://jurandir.app.br/<bar>?local=…)
// abre direto no app quando ele está instalado. Só links com `?local=` (os dos
// QRs de mesa) e `/pagar/<código>` (parte da conta dividida) — painel, login,
// landing etc. continuam no navegador.
// Team ID Z47PXG8QXQ + bundle br.app.jurandir (ver ios/Runner.entitlements).

export const dynamic = "force-static";

const AASA = {
  applinks: {
    details: [
      {
        appIDs: ["Z47PXG8QXQ.br.app.jurandir"],
        components: [
          { "/": "/api/*", exclude: true },
          { "/": "/painel*", exclude: true },
          { "/": "/admin*", exclude: true },
          { "/": "/login*", exclude: true },
          // Conta dividida: o link da parte (/pagar/<código>) abre a parte no app.
          { "/": "/pagar/*" },
          { "/": "/*", "?": { local: "?*" } },
        ],
      },
    ],
  },
};

export function GET(): Response {
  return Response.json(AASA, { headers: { "Cache-Control": "public, max-age=3600" } });
}
