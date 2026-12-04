import { authEstablishment } from "@/lib/auth/bearer";
import { changeEstablishmentTunaBank, getEstablishmentTunaBank } from "@/lib/db/tuna";

export const dynamic = "force-dynamic";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS });
}

/** GET — conta de recebimento atual na Tuna, mascarada (`bank: null` = sem cadastro). */
export async function GET(req: Request): Promise<Response> {
  const s = await authEstablishment(req);
  if (!s) return Response.json({ error: "unauthorized" }, { status: 401, headers: CORS });
  return Response.json({ bank: await getEstablishmentTunaBank(s.establishmentId!) }, { headers: CORS });
}

/** POST `{bank, pix?, password}` — troca a conta no mesmo cadastro da Tuna. */
export async function POST(req: Request): Promise<Response> {
  const s = await authEstablishment(req);
  if (!s) return Response.json({ error: "unauthorized" }, { status: 401, headers: CORS });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, error: "invalid" }, { status: 400, headers: CORS });
  }
  const r = await changeEstablishmentTunaBank(s.establishmentId!, s.sub, body);
  return Response.json(r, { status: r.ok ? 200 : r.error === "wrongPassword" ? 403 : 400, headers: CORS });
}
