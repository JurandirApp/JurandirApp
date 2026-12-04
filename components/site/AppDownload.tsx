import { useTranslations } from "next-intl";
import { Icon } from "@/components/ui/Icon";
import { Reveal } from "./Reveal";
import { StoreBadges } from "./StoreBadges";

const ICONS = ["delivery_dining", "notifications_active", "group"];

/** Seção "Baixe o app": o que o app faz a mais + selos das lojas. */
export function AppDownload() {
  const t = useTranslations("appDownload");
  const items = t.raw("items") as { title: string; desc: string }[];
  return (
    <section id="app" className="mx-auto max-w-[1152px] px-6 py-16">
      <Reveal>
        <div className="grid items-center gap-10 overflow-hidden rounded-[32px] bg-sun/30 p-8 md:grid-cols-[1.2fr_0.8fr] md:p-12">
          <div>
            <p className="m-0 font-display text-sm font-bold uppercase tracking-[.2em] text-[#734319]">
              {t("eyebrow")}
            </p>
            <h2 className="mt-2 font-display text-5xl font-extrabold uppercase leading-[.95] tracking-[-0.02em]">
              {t("heading")}
            </h2>
            <p className="mt-4 max-w-[520px] text-lg leading-[1.6] text-ink/70">{t("subtitle")}</p>
            <ul className="m-0 mt-6 flex list-none flex-col gap-4 p-0">
              {items.map((it, i) => (
                <li key={it.title} className="flex items-start gap-3">
                  <span className="flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-ink text-sun">
                    <Icon name={ICONS[i] ?? "check"} size={20} />
                  </span>
                  <span>
                    <b className="block font-display text-lg">{it.title}</b>
                    <span className="text-ink/65">{it.desc}</span>
                  </span>
                </li>
              ))}
            </ul>
            <StoreBadges className="mt-8" />
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/jurandir-mascot.svg" alt="" className="mx-auto hidden w-full max-w-[280px] md:block" />
        </div>
      </Reveal>
    </section>
  );
}
