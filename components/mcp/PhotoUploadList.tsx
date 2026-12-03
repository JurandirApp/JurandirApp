"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/components/ui/Icon";
import { saveEstImageByLinkAction, savePhotoByLinkAction, signPhotoUploadByLinkAction } from "@/lib/actions/photo-link";

type Item = { id: string; name: string; photo: string | null; category: string; subcategory: string };
type Status = "idle" | "sending" | "ok" | "error";

const MAX_SIDE = 1600;

/** Reduz a foto no navegador (lado maior ≤ 1600 px, JPEG) — foto de celular é enorme. */
async function shrink(file: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 2_500_000) return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    return blob ?? file;
  } catch {
    return file;
  }
}

/** Sobe pro Cloudinary com assinatura do link (pasta escolhida pelo servidor) e devolve a URL. */
async function uploadByLink(token: string, target: "menu" | "logo" | "cover", file: File): Promise<string> {
  const signed = await signPhotoUploadByLinkAction(token, target);
  if ("error" in signed) throw new Error(signed.error);
  const body = new FormData();
  body.append("file", await shrink(file));
  body.append("api_key", signed.apiKey);
  body.append("timestamp", String(signed.timestamp));
  body.append("folder", signed.folder);
  body.append("signature", signed.signature);
  const res = await fetch(`https://api.cloudinary.com/v1_1/${signed.cloudName}/image/upload`, { method: "POST", body });
  if (!res.ok) throw new Error("upload");
  const data = (await res.json()) as { secure_url?: string };
  if (!data.secure_url) throw new Error("url");
  return data.secure_url;
}

type EstKind = "logo" | "cover";

export function PhotoUploadList({
  token,
  barName,
  items,
  estImages,
}: {
  token: string;
  barName: string;
  items: Item[];
  estImages: { logo: string | null; cover: string | null };
}) {
  const [brand, setBrand] = useState<Record<EstKind, string | null>>(estImages);
  const [brandStatus, setBrandStatus] = useState<Record<EstKind, Status>>({ logo: "idle", cover: "idle" });
  const t = useTranslations("photoLink");
  const [photos, setPhotos] = useState<Record<string, string | null>>(
    () => Object.fromEntries(items.map((i) => [i.id, i.photo])),
  );
  const [status, setStatus] = useState<Record<string, Status>>({});
  const [onlyMissing, setOnlyMissing] = useState(() => items.some((i) => !i.photo));

  const visible = useMemo(
    () => (onlyMissing ? items.filter((i) => !i.photo) : items),
    // a lista "sem foto" é a do carregamento: o item não some da tela ao receber a foto
    [items, onlyMissing],
  );
  const missing = items.filter((i) => !photos[i.id]).length;

  const upload = async (item: Item, file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setStatus((s) => ({ ...s, [item.id]: "error" }));
      return;
    }
    setStatus((s) => ({ ...s, [item.id]: "sending" }));
    try {
      const url = await uploadByLink(token, "menu", file);
      const saved = await savePhotoByLinkAction(token, item.id, url);
      if (!saved.ok) throw new Error("save");
      setPhotos((p) => ({ ...p, [item.id]: url }));
      setStatus((s) => ({ ...s, [item.id]: "ok" }));
    } catch {
      setStatus((s) => ({ ...s, [item.id]: "error" }));
    }
  };

  const uploadBrand = async (kind: EstKind, file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setBrandStatus((s) => ({ ...s, [kind]: "error" }));
      return;
    }
    setBrandStatus((s) => ({ ...s, [kind]: "sending" }));
    try {
      const url = await uploadByLink(token, kind, file);
      const saved = await saveEstImageByLinkAction(token, kind, url);
      if (!saved.ok) throw new Error("save");
      setBrand((b) => ({ ...b, [kind]: url }));
      setBrandStatus((s) => ({ ...s, [kind]: "ok" }));
    } catch {
      setBrandStatus((s) => ({ ...s, [kind]: "error" }));
    }
  };

  return (
    <main className="min-h-screen bg-page pb-16">
      <header className="sticky top-0 z-10 bg-ink px-5 py-4 text-sand">
        <p className="m-0 text-xs font-semibold uppercase tracking-wide text-sand/60">{t("eyebrow")}</p>
        <h1 className="m-0 font-display text-[20px] font-extrabold">{barName}</h1>
        <p className="mb-0 mt-1 text-[13px] text-sand/75">{t("hint")}</p>
      </header>

      <div className="mx-auto max-w-[560px] px-4 pt-4">
        <section className="mb-5 rounded-2xl border-2 border-ink/10 bg-white p-3">
          <h2 className="m-0 text-[14px] font-extrabold text-ink">{t("brandTitle")}</h2>
          <div className="mt-2.5 grid grid-cols-2 gap-2.5">
            {(["logo", "cover"] as const).map((kind) => {
              const st = brandStatus[kind];
              const img = brand[kind];
              return (
                <div key={kind} className="flex flex-col items-center gap-2 rounded-xl bg-dune-50 p-2.5">
                  <div
                    className={`flex items-center justify-center overflow-hidden bg-white ${
                      kind === "logo" ? "h-16 w-16 rounded-full" : "h-16 w-full rounded-lg"
                    }`}
                  >
                    {img ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={img} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <Icon name="add_a_photo" size={20} className="text-ink/30" />
                    )}
                  </div>
                  <p className="m-0 text-[12px] font-bold text-ink/70">{t(kind)}</p>
                  {st === "ok" && <p className="m-0 text-[11px] font-bold text-[#059669]">{t("saved")}</p>}
                  {st === "error" && <p className="m-0 text-[11px] font-bold text-[#e11d48]">{t("error")}</p>}
                  <label
                    className={`cursor-pointer rounded-full px-3 py-1.5 text-[12px] font-bold ${
                      st === "sending" ? "pointer-events-none bg-ink/40 text-sand" : "bg-ink text-sand"
                    }`}
                  >
                    {st === "sending" ? t("sending") : img ? t("change") : t("choose")}
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        void uploadBrand(kind, e.target.files?.[0]);
                        e.target.value = "";
                      }}
                    />
                  </label>
                </div>
              );
            })}
          </div>
        </section>

        <div className="mb-3 flex items-center justify-between gap-2">
          <span className="text-[13px] font-semibold text-ink/60">{t("missing", { n: missing, total: items.length })}</span>
          <div className="flex gap-1 rounded-full border-2 border-ink bg-white p-1">
            {[true, false].map((v) => (
              <button
                key={String(v)}
                type="button"
                onClick={() => setOnlyMissing(v)}
                className="rounded-full px-3 py-1 text-xs font-bold"
                style={{
                  background: onlyMissing === v ? "#141821" : "transparent",
                  color: onlyMissing === v ? "#EDD8A3" : "rgba(20,24,33,.55)",
                }}
              >
                {v ? t("filterMissing") : t("filterAll")}
              </button>
            ))}
          </div>
        </div>

        {visible.length === 0 && (
          <p className="mt-10 text-center text-[14px] font-semibold text-ink/55">{t("allDone")}</p>
        )}

        <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
          {visible.map((item) => {
            const st = status[item.id] ?? "idle";
            const photo = photos[item.id];
            return (
              <li key={item.id} className="flex items-center gap-3 rounded-2xl border-2 border-ink/10 bg-white p-2.5">
                <div className="flex h-16 w-16 flex-shrink-0 items-center justify-center overflow-hidden rounded-xl bg-dune-50">
                  {photo ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={photo} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <Icon name="add_a_photo" size={22} className="text-ink/30" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="m-0 truncate text-[14px] font-bold text-ink">{item.name}</p>
                  <p className="m-0 text-[12px] text-ink/50">
                    {item.category} · {item.subcategory}
                  </p>
                  {st === "ok" && <p className="m-0 mt-0.5 text-[12px] font-bold text-[#059669]">{t("saved")}</p>}
                  {st === "error" && <p className="m-0 mt-0.5 text-[12px] font-bold text-[#e11d48]">{t("error")}</p>}
                </div>
                <label
                  className={`flex-shrink-0 cursor-pointer rounded-full px-3.5 py-2 text-[13px] font-bold ${
                    st === "sending" ? "pointer-events-none bg-ink/40 text-sand" : "bg-ink text-sand"
                  }`}
                >
                  {st === "sending" ? t("sending") : photo ? t("change") : t("choose")}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      void upload(item, e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                </label>
              </li>
            );
          })}
        </ul>
      </div>
    </main>
  );
}
