"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import QRCode from "qrcode";
import { Icon } from "@/components/ui/Icon";

/** QR de retirada do pedido "Pista/Bar": o cliente mostra no balcão e o bar ou
 *  o garçom lê pelo app para confirmar a entrega. Gerado no próprio aparelho
 *  (o conteúdo não sai para nenhum serviço de fora). */
export function PickupQrCard({ qr }: { qr: string }) {
  const t = useTranslations("app");
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(qr, { margin: 1, width: 480, errorCorrectionLevel: "M" })
      .then((url) => alive && setSrc(url))
      .catch(() => alive && setSrc(null));
    return () => {
      alive = false;
    };
  }, [qr]);

  return (
    <div className="mt-3 rounded-2xl border-2 border-dashed border-coral/60 bg-[#fff5f2] p-4 text-center">
      <p className="m-0 flex items-center justify-center gap-1.5 text-[13px] font-extrabold uppercase tracking-[.04em] text-ink">
        <Icon name="qr_code_2" size={16} />
        {t("pickupTitle")}
      </p>
      <div className="mx-auto mt-3 flex h-[200px] w-[200px] items-center justify-center rounded-xl bg-white p-2">
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt={t("pickupTitle")} className="h-full w-full" />
        ) : (
          <span className="text-xs text-ink/40">…</span>
        )}
      </div>
      <p className="m-0 mt-3 text-[12px] leading-snug text-ink/60">{t("pickupHint")}</p>
    </div>
  );
}
