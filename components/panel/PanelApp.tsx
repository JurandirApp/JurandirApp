"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/components/ui/Icon";
import {
  type MenuItem,
  type Order,
  type PanelPrintJob,
  type ProfileForm,
  type Qr,
  type Waiter,
} from "@/lib/data/panel";
import type { MonthlyStatLite } from "@/lib/admin/scale";
import { padId } from "@/lib/panel/helpers";
import {
  addQrSpotAction,
  addQrSpotsBatchAction,
  changePasswordAction,
  setWaiterModuleAction,
  checkPixReadyAction,
  connectAsaasAction,
  createPagarmeRecipientAction,
  generatePagarmeKycLinkAction,
  deleteMenuItemAction,
  deleteQrSpotAction,
  deliverOrderAction,
  disconnectMpAction,
  disconnectPagbankAction,
  getPagbankConnectUrlAction,
  generatePrintTokenAction,
  getMpConnectUrlForMeAction,
  markItemReadyAction,
  orderTimelineAction,
  printOrderAction,
  refreshOrdersAction,
  registerTunaMerchantAction,
  listPendingCallsAction,
  handleCallAction,
  refreshPrintJobsAction,
  saveEstablishmentImageAction,
  savePaymentRoutingAction,
  savePrinterConfigAction,
  saveProfileAction,
  signEstablishmentImageUploadAction,
  testPrintAction,
  upsertMenuItemAction,
  moveMenuItemsAction,
  upsertWaiterAction,
  deleteWaiterAction,
} from "@/lib/actions/panel";
import type { OrdersPeriod } from "@/lib/domain/period";
import type { WeekSchedule } from "@/lib/domain/schedule";
import type { KitchenConfig } from "@/lib/domain/kitchen";
import type { MinOrderSettings } from "@/lib/domain/min-order";
import type { PagarmeRecipientForm, TunaMerchantFormInput } from "@/lib/validation";
import type { RouteKey, Routing } from "@/lib/payments/capabilities";
import {
  PanelContext,
  type AuditFilters,
  type OrderTimelineEvent,
  type PanelTuna,
  type PanelValue,
  type PrinterForm,
  type PwForm,
  type TabId,
  type Toggles,
} from "./context";
import { Sidebar } from "./Sidebar";
import { NotificationBell } from "./NotificationBell";
import { RealtimeNotif } from "./RealtimeNotif";
import { Toast } from "./Toast";
import { PedidosSection } from "./sections/PedidosSection";
import { CardapioSection } from "./sections/CardapioSection";
import { GarconsSection } from "./sections/GarconsSection";
import { RastreioSection } from "./sections/RastreioSection";
import { QrSection } from "./sections/QrSection";
import { KpisSection } from "./sections/KpisSection";
import { AuditoriaSection } from "./sections/AuditoriaSection";
import { NotaFiscalSection } from "./sections/NotaFiscalSection";
import { MovimentoSection } from "./sections/MovimentoSection";
import { IaSection } from "./sections/IaSection";
import { PerfilSection } from "./sections/PerfilSection";
import { ConfigSection } from "./sections/ConfigSection";
import { ItemEditorModal } from "./modals/ItemEditorModal";
import { CategoriesModal } from "./modals/CategoriesModal";
import { applyRenames, type Taxonomy } from "@/lib/domain/menu-taxonomy";
import { BulkAdjustModal } from "./modals/BulkAdjustModal";
import { WaiterEditorModal } from "./modals/WaiterEditorModal";
import { ConfirmDialog } from "./modals/ConfirmDialog";
import { QrZoomModal } from "./modals/QrZoomModal";
import { TimelineModal } from "./modals/TimelineModal";

const EMPTY_AUD: AuditFilters = { from: "", to: "", mesa: "", method: "" };
const EMPTY_PW: PwForm = { cur: "", nova: "", conf: "" };

/** Data de Brasília (UTC-3) "YYYY-MM-DD", `daysAgo` atrás. */
function brDateStr(daysAgo = 0): string {
  const d = new Date(Date.now() - 3 * 3600e3 - daysAgo * 864e5);
  const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${d.getUTCFullYear()}-${mo}-${day}`;
}

/** Mapeia o período dos KPIs (hoje/7d/30d/tudo) para um OrdersPeriod, pra
 *  BUSCAR os pedidos daquele intervalo. Os KPIs não podem reusar o array
 *  `orders` (que o poll mantém no período da aba Pedidos, default "hoje"),
 *  senão 7d/30d/tudo mostram só hoje. O tipo OrdersPeriod não tem 30d/tudo,
 *  então viram `custom`. */
function kpiPeriodToOrders(p: string): OrdersPeriod {
  if (p === "7d") return { kind: "d7" };
  if (p === "30d") return { kind: "custom", from: brDateStr(29), to: brDateStr(0) };
  if (p === "tudo") return { kind: "custom", from: "2020-01-01", to: brDateStr(0) };
  return { kind: "hoje" };
}

export function PanelApp({
  now,
  slug,
  dayStartHour,
  dayStartSet: dayStartSet0,
  weekly: weekly0,
  kitchen: kitchen0,
  minOrder: minOrder0,
  profile: profile0,
  images,
  orders: orders0,
  menu: menu0,
  taxonomy: taxonomy0,
  waiters: waiters0,
  waiterModule: waiterModule0,
  qrs: qrs0,
  stats,
  printJobs: printJobs0,
  printer: printer0,
  mpConnected: mpConnected0,
  mpPixReady: mpPixReady0,
  mpResult = null,
  routing: routing0,
  pagbankConnected: pagbankConnected0,
  pagbankDebitEnabled,
  pagbankResult = null,
  pagarmeReady: pagarmeReady0,
  pagarmeStatus: pagarmeStatus0,
  asaasReady: asaasReady0,
  tuna: tuna0,
}: {
  now: number;
  slug: string;
  dayStartHour: number;
  dayStartSet: boolean;
  weekly: WeekSchedule;
  kitchen: KitchenConfig;
  minOrder: MinOrderSettings;
  profile: ProfileForm;
  images: { cover: string | null; logo: string | null };
  orders: Order[];
  menu: MenuItem[];
  taxonomy: Taxonomy;
  waiters: Waiter[];
  waiterModule: boolean;
  qrs: Qr[];
  stats: MonthlyStatLite[];
  printJobs: PanelPrintJob[];
  printer: { ip: string; enabled: boolean; hasToken: boolean };
  mpConnected: boolean;
  mpPixReady: boolean | null;
  mpResult?: "ok" | "error" | null;
  routing: Routing;
  pagbankConnected: boolean;
  pagbankDebitEnabled: boolean;
  pagbankResult?: "ok" | "error" | null;
  pagarmeReady: boolean;
  pagarmeStatus: string | null;
  asaasReady: boolean;
  tuna: PanelTuna;
}) {
  const t = useTranslations("panel");
  const beach = true; // Quiosque do Mar (mock)
  const [, startTransition] = useTransition();

  const [orders, setOrders] = useState<Order[]>(orders0);
  // Pedidos dos KPIs — buscados por período próprio (independente do poll da
  // aba Pedidos, que é dono de `orders`). Ver kpiPeriodToOrders + o efeito abaixo.
  const [kpiOrders, setKpiOrders] = useState<Order[]>(orders0);
  const [menu, setMenu] = useState<MenuItem[]>(menu0);
  // Categorias do bar (ordem do painel) + modal "Organizar categorias".
  const [taxonomy, setTaxonomy] = useState<Taxonomy>(taxonomy0);
  const [catsOpen, setCatsOpen] = useState(false);
  const [waiters, setWaiters] = useState<Waiter[]>(waiters0);
  const [qrs, setQrs] = useState<Qr[]>(qrs0);
  const [printJobs, setPrintJobs] = useState<PanelPrintJob[]>(printJobs0);

  const [tab, setTab] = useState<TabId>("pedidos");
  const [navOpen, setNavOpen] = useState(false); // sidebar mobile (hambúrguer)
  const [orderFilter, setOrderFilter] = useState("todos");
  const [ordersPeriod, setOrdersPeriodState] = useState<OrdersPeriod>({ kind: "hoje" });
  const [dayStart, setDayStart] = useState(dayStartHour);
  const [dayStartSet, setDayStartSet] = useState(dayStartSet0);
  const [weekly, setWeeklyState] = useState<WeekSchedule>(weekly0);
  const [kitchen, setKitchen] = useState<KitchenConfig>(kitchen0);
  const [minOrder, setMinOrder] = useState<MinOrderSettings>(minOrder0);
  const [period, setPeriod] = useState("hoje");
  const [openPay, setOpenPay] = useState<string | null>(null);
  const [menuCat, setMenuCat] = useState("Todos");
  const [itemCat, setItemCat] = useState("Todos");
  const [qrLabel, setQrLabel] = useState("");
  const [aud, setAudState] = useState<AuditFilters>(EMPTY_AUD);
  const [audPage, setAudPage] = useState(1);

  const [profile, setProfileState] = useState<ProfileForm>(profile0);
  const [profSaved, setProfSaved] = useState(false);
  const [coverImg, setCoverImg] = useState<string | null>(images.cover);
  const [logoImg, setLogoImg] = useState<string | null>(images.logo);
  const [uploadingImg, setUploadingImg] = useState<"cover" | "logo" | null>(null);
  const [pw, setPwState] = useState<PwForm>(EMPTY_PW);
  const [pwMsg, setPwMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [printer, setPrinterState] = useState<PrinterForm>({
    conn: "rede",
    ip: printer0.ip,
    port: "9100",
    model: "Epson TM-T20",
  });
  const [printEnabled, setPrintEnabledState] = useState(printer0.enabled);
  // Módulo do Garçom: o próprio bar liga/desliga nas Configurações.
  const [waiterModule, setWaiterModuleState] = useState(waiterModule0);
  const [hasPrintToken, setHasPrintToken] = useState(printer0.hasToken);
  const [printToken, setPrintToken] = useState<string | null>(null);
  const [mpConnected, setMpConnected] = useState(mpConnected0);
  const [mpPixReady, setMpPixReady] = useState<boolean | null>(mpPixReady0);
  const [routing, setRouting] = useState<Routing>(routing0);
  const [pagbankConnected, setPagbankConnected] = useState(pagbankConnected0);
  const [pagarmeReady, setPagarmeReady] = useState(pagarmeReady0);
  const [pagarmeStatus, setPagarmeStatus] = useState<string | null>(pagarmeStatus0);
  const [asaasReady, setAsaasReady] = useState(asaasReady0);
  const [tuna, setTuna] = useState<PanelTuna>(tuna0);
  const [prMsg, setPrMsg] = useState<string | null>(null);
  const [toggles, setToggles] = useState<Toggles>({ auto: true, wa: true, em: true });

  const [toastText, setToastText] = useState<string | null>(null);
  const [notif, setNotif] = useState<Order | null>(null);
  const [calls, setCalls] = useState<Awaited<ReturnType<typeof listPendingCallsAction>>>([]);
  const seenCalls = useRef<Set<string>>(new Set());

  // Modals held locally (sections trigger them via actions).
  const [editing, setEditing] = useState<{ item: MenuItem | null } | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [delItem, setDelItem] = useState<MenuItem | null>(null);
  const [editingWaiter, setEditingWaiter] = useState<{ waiter: Waiter | null } | null>(null);
  const [delWaiter, setDelWaiter] = useState<Waiter | null>(null);
  const [delQr, setDelQr] = useState<Qr | null>(null);
  const [qrZoom, setQrZoom] = useState<Qr | null>(null);
  const [timeline, setTimeline] = useState<{
    id: number;
    events: OrderTimelineEvent[];
  } | null>(null);

  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notifTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Order dbIds already known to this session — new ones (from later polls) ring the bell.
  const seenOrders = useRef<Set<string>>(
    new Set(orders0.map((o) => o.dbId).filter((x): x is string => Boolean(x))),
  );
  // Período exibido, vivo para o poll de 15s decidir se dá ping de novo pedido.
  const ordersPeriodRef = useRef<OrdersPeriod>({ kind: "hoje" });

  const onHandleCall = (id: string) => {
    setCalls((cs) => cs.filter((c) => c.id !== id));
    seenCalls.current.add(id);
    void handleCallAction(id).catch(() => {});
  };

  const toast = (msg: string) => {
    setToastText(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastText(null), 2400);
  };

  // Poll the establishment's real orders every 15s. New orders (created by
  // customers in the app) ring the bell + join the list; statuses stay in sync
  // with the DB. Fase 6 swaps polling for push (Supabase Realtime / Pusher).
  useEffect(() => {
    const poll = async () => {
      try {
        const p = ordersPeriodRef.current;
        const fresh = await refreshOrdersAction(p);
        // Só toca o sininho de "novo pedido" na visão de hoje (a visão viva do
        // balcão). Em períodos passados, só atualiza a lista, sem ping.
        const newOnes =
          p.kind === "hoje"
            ? fresh.filter((o) => o.dbId && !seenOrders.current.has(o.dbId))
            : [];
        fresh.forEach((o) => o.dbId && seenOrders.current.add(o.dbId));
        setOrders(fresh);
        if (newOnes.length > 0) {
          setNotif(newOnes[0]);
          try {
            navigator.vibrate?.(80);
          } catch {}
          if (notifTimer.current) clearTimeout(notifTimer.current);
          notifTimer.current = setTimeout(() => setNotif(null), 6500);
        }
      } catch {
        /* transient — the next tick retries */
      }
      // Chamados de ajuda: try/catch próprio — nunca derruba o poll de pedidos.
      try {
        const freshCalls = await listPendingCallsAction();
        const newCalls = freshCalls.filter((c) => !seenCalls.current.has(c.id));
        freshCalls.forEach((c) => seenCalls.current.add(c.id));
        setCalls(freshCalls);
        if (newCalls.length > 0) {
          try {
            navigator.vibrate?.([120, 60, 120]);
          } catch {}
        }
      } catch {
        /* transient — the next tick retries */
      }
    };
    const id = setInterval(poll, 15000);
    return () => {
      clearInterval(id);
      if (toastTimer.current) clearTimeout(toastTimer.current);
      if (notifTimer.current) clearTimeout(notifTimer.current);
    };
  }, []);

  // KPIs: com a aba ativa, busca os pedidos do PERÍODO selecionado (hoje/7d/
  // 30d/tudo), separado do poll. Sem isto, 7d/30d/tudo filtravam só o que a aba
  // Pedidos tinha carregado (hoje) → subestimavam. Refaz ao entrar na aba e ao
  // trocar o período.
  useEffect(() => {
    if (tab !== "kpis") return;
    let alive = true;
    refreshOrdersAction(kpiPeriodToOrders(period))
      .then((fresh) => {
        if (alive) setKpiOrders(fresh);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [tab, period]);

  const value = useMemo<PanelValue>(() => {
    return {
      beach,
      restName: profile.name,
      slug,
      now,
      orders,
      kpiOrders,
      menu,
      waiters,
      qrs,
      stats,
      tab,
      setTab: (t) => {
        setTab(t);
        setOpenPay(null);
      },
      toast,

      orderFilter,
      setOrderFilter,
      ordersPeriod,
      setOrdersPeriod: (p: OrdersPeriod) => {
        setOrdersPeriodState(p);
        ordersPeriodRef.current = p;
        // Refetch imediato; marca tudo como visto (sem ping — é troca de visão).
        refreshOrdersAction(p)
          .then((fresh) => {
            fresh.forEach((o) => o.dbId && seenOrders.current.add(o.dbId));
            setOrders(fresh);
          })
          .catch(() => {});
      },
      dayStartHour: dayStart,
      dayStartSet,
      deliverOrder: (id) => {
        const o = orders.find((x) => x.id === id);
        setOrders((prev) =>
          prev.map((x) => (x.id === id ? { ...x, st: "entregue" } : x)),
        );
        toast(t("toasts.orderDelivered", { id: padId(id) }));
        if (o?.dbId) startTransition(() => deliverOrderAction(o.dbId!));
      },
      printOrder: (id) => {
        const o = orders.find((x) => x.id === id);
        if (!o?.dbId) return;
        startTransition(async () => {
          try {
            const r = await printOrderAction(o.dbId!);
            toast(
              r.ok
                ? t("toasts.printOrder", { id: padId(id) })
                : t("toasts.printError"),
            );
          } catch {
            toast(t("toasts.printError"));
          }
          refreshPrintJobsAction().then(setPrintJobs).catch(() => {});
        });
      },
      markItemReady: (orderItemId, qty) => {
        startTransition(async () => {
          const r = await markItemReadyAction(orderItemId, qty);
          if (r.ok) {
            refreshOrdersAction(ordersPeriodRef.current)
              .then((fresh) => {
                fresh.forEach((o) => o.dbId && seenOrders.current.add(o.dbId));
                setOrders(fresh);
              })
              .catch(() => {});
          } else {
            toast(t("toasts.markReadyError"));
          }
        });
      },
      openTimeline: (orderDbId) => {
        startTransition(async () => {
          try {
            const events = await orderTimelineAction(orderDbId);
            const o = orders.find((x) => x.dbId === orderDbId);
            setTimeline({ id: o?.id ?? 0, events });
          } catch {
            toast(t("toasts.timelineError"));
          }
        });
      },

      menuCat,
      setMenuCat,
      openEditor: (item) => setEditing({ item }),
      askDeleteItem: (item) => setDelItem(item),
      csvModel: () => toast(t("toasts.csvModel")),
      csvImport: () => toast(t("toasts.csvImport")),
      openBulkAdjust: () => setBulkOpen(true),
      taxonomy,
      openCategories: () => setCatsOpen(true),
      moveItems: async (ids, category, subcategory) => {
        const r = await moveMenuItemsAction(ids, category, subcategory);
        if (!r.ok) {
          toast(t("toasts.itemCategoryError"));
          return false;
        }
        const set = new Set(ids);
        setMenu((prev) => prev.map((m) => (m.dbId && set.has(m.dbId) ? { ...m, cat: category, sub: subcategory } : m)));
        toast(t("toasts.itemsMoved", { count: r.moved ?? ids.length }));
        return true;
      },

      openWaiterEditor: (waiter) => setEditingWaiter({ waiter }),
      askDeleteWaiter: (waiter) => setDelWaiter(waiter),

      qrLabel,
      setQrLabel,
      addQr: () => {
        const lbl = qrLabel.trim();
        if (!lbl) return;
        if (qrs.some((q) => q.label.toLowerCase() === lbl.toLowerCase())) {
          setQrLabel("");
          return;
        }
        startTransition(async () => {
          const r = await addQrSpotAction(lbl);
          if (r.ok && r.qr) setQrs((prev) => [...prev, r.qr!]);
          else toast(t("toasts.qrError"));
        });
        setQrLabel("");
      },
      addQrBatch: async (labels) => {
        const r = await addQrSpotsBatchAction(labels);
        if (!r.ok || !r.qrs) {
          toast(t("toasts.qrError"));
          return null;
        }
        setQrs(r.qrs);
        return { created: r.created ?? 0, skipped: r.skipped ?? 0 };
      },
      openZoom: (q) => setQrZoom(q),
      askDeleteQr: (q) => setDelQr(q),

      period,
      setPeriod: (p) => {
        setPeriod(p);
        setOpenPay(null);
        setItemCat("Todos");
      },
      openPay,
      setOpenPay,
      itemCat,
      setItemCat,

      aud,
      setAud: (k, v) => {
        setAudState((prev) => ({ ...prev, [k]: v }));
        setAudPage(1);
      },
      clearAud: () => {
        setAudState(EMPTY_AUD);
        setAudPage(1);
      },
      audPage,
      setAudPage,

      profile,
      setProfile: (k, v) => {
        setProfileState((prev) => ({ ...prev, [k]: v }));
        setProfSaved(false);
      },
      weekly,
      setWeekly: (w: WeekSchedule) => {
        setWeeklyState(w);
        setProfSaved(false);
      },
      profSaved,
      saveProfile: () => {
        startTransition(async () => {
          try {
            const r = await saveProfileAction({
              name: profile.name,
              tagline: profile.tagline,
              desc: profile.desc,
              address: profile.address,
              weekly,
              serviceFee: Number(profile.serviceFee) || 0,
              radius: profile.radius,
              phone: profile.phone,
              email: profile.email,
              website: profile.website,
              whatsapp: profile.whatsapp,
              instagram: profile.instagram,
            });
            if (r.ok) {
              setProfSaved(true);
              toast(t("toasts.profileSaved"));
              // O horário mudou a fronteira do "dia operacional" — reflete no
              // filtro de pedidos e refaz a busca do período atual.
              if (typeof r.dayStartHour === "number") setDayStart(r.dayStartHour);
              setDayStartSet(true);
              refreshOrdersAction(ordersPeriodRef.current)
                .then((fresh) => {
                  fresh.forEach((o) => o.dbId && seenOrders.current.add(o.dbId));
                  setOrders(fresh);
                })
                .catch(() => {});
            } else {
              toast(t("toasts.profileError"));
            }
          } catch {
            toast(t("toasts.profileError"));
          }
        });
      },
      coverImg,
      logoImg,
      uploadingImg,
      uploadImage: (kind, file) => {
        setUploadingImg(kind);
        (async () => {
          try {
            const signed = await signEstablishmentImageUploadAction(kind);
            if (!signed) {
              toast(t("toasts.imgNotConfigured"));
              return;
            }
            const body = new FormData();
            body.append("file", file);
            body.append("api_key", signed.apiKey);
            body.append("timestamp", String(signed.timestamp));
            body.append("folder", signed.folder);
            body.append("signature", signed.signature);
            const res = await fetch(
              `https://api.cloudinary.com/v1_1/${signed.cloudName}/image/upload`,
              { method: "POST", body },
            );
            if (!res.ok) throw new Error("upload-failed");
            const data = (await res.json()) as { secure_url?: string };
            if (!data.secure_url) throw new Error("no-url");
            const saved = await saveEstablishmentImageAction(kind, data.secure_url);
            if (!saved.ok) throw new Error("save-failed");
            if (kind === "cover") setCoverImg(data.secure_url);
            else setLogoImg(data.secure_url);
            toast(t("toasts.imgSaved"));
          } catch {
            toast(t("toasts.imgError"));
          } finally {
            setUploadingImg(null);
          }
        })();
      },

      pw,
      setPw: (k, v) => setPwState((prev) => ({ ...prev, [k]: v })),
      savePw: () => {
        if (!pw.cur || !pw.nova || !pw.conf)
          return setPwMsg({ ok: false, t: t("config.pwFillAll") });
        if (pw.nova.length < 6)
          return setPwMsg({ ok: false, t: t("config.pwTooShort") });
        if (pw.nova !== pw.conf)
          return setPwMsg({ ok: false, t: t("config.pwMismatch") });
        startTransition(async () => {
          const r = await changePasswordAction(pw.cur, pw.nova);
          if (!r.ok) {
            setPwMsg({
              ok: false,
              t: t(
                `config.${r.error === "pwWrongCurrent" ? "pwWrongCurrent" : "pwTooShort"}`,
              ),
            });
            return;
          }
          setPwMsg({ ok: true, t: t("config.pwSuccess") });
          setPwState(EMPTY_PW);
        });
      },
      pwMsg,
      toggles,
      flipToggle: (k) => setToggles((prev) => ({ ...prev, [k]: !prev[k] })),
      printer,
      setPrinter: (k, v) => setPrinterState((prev) => ({ ...prev, [k]: v })),
      savePrinter: () => {
        startTransition(async () => {
          await savePrinterConfigAction(printer.ip, printEnabled);
          setPrMsg(t("config.printerSaved"));
        });
      },
      testPrint: () => {
        startTransition(async () => {
          const r = await testPrintAction();
          setPrMsg(
            r.hasToken
              ? t("config.testQueued")
              : t("config.testQueuedNoToken"),
          );
          refreshPrintJobsAction().then(setPrintJobs).catch(() => {});
        });
      },
      prMsg,
      printEnabled,
      setPrintEnabled: (v) => {
        setPrintEnabledState(v);
        startTransition(async () => {
          await savePrinterConfigAction(printer.ip, v);
        });
      },
      hasPrintToken,
      printToken,
      generatePrintToken: () => {
        startTransition(async () => {
          const r = await generatePrintTokenAction();
          if (r.ok) {
            setPrintToken(r.token);
            setHasPrintToken(true);
          }
        });
      },
      mpConnected,
      mpPixReady,
      checkPix: async () => {
        const r = await checkPixReadyAction();
        setMpPixReady(r.connected ? r.ready : null);
        return r;
      },
      mpResult,
      connectMp: () => {
        getMpConnectUrlForMeAction()
          .then((r) => {
            if (r.ok && r.url) window.location.href = r.url;
          })
          .catch(() => {});
      },
      disconnectMp: () => {
        startTransition(async () => {
          await disconnectMpAction();
          setMpConnected(false);
          setMpPixReady(null);
        });
      },
      pagbankConnected,
      pagbankDebitEnabled,
      pagbankResult,
      connectPagbank: () => {
        getPagbankConnectUrlAction()
          .then((r) => {
            if (r.ok && r.url) window.location.href = r.url;
          })
          .catch(() => {});
      },
      disconnectPagbank: () => {
        startTransition(async () => {
          await disconnectPagbankAction();
          setPagbankConnected(false);
        });
      },
      routing,
      setGateway: (method: RouteKey, v: string) => {
        const prev = routing;
        const next = { ...prev, [method]: v };
        setRouting(next);
        startTransition(async () => {
          const r = await savePaymentRoutingAction(next);
          if (r.ok) {
            // O servidor pode ter feito fallback (ex.: gateway não pronto) → reflete.
            setRouting(r.routing);
          } else {
            setRouting(prev);
            toast(t("config.pixRoutingError"));
          }
        });
      },
      pagarmeReady,
      pagarmeStatus,
      createPagarmeRecipient: async (form: PagarmeRecipientForm) => {
        const r = await createPagarmeRecipientAction(form);
        if (r.ok) {
          setPagarmeReady(true);
          setPagarmeStatus(r.status ?? "registration");
        }
        return { ok: r.ok, error: r.error };
      },
      generatePagarmeKycLink: () => generatePagarmeKycLinkAction(),
      asaasReady,
      connectAsaas: async (cpfCnpj: string) => {
        const r = await connectAsaasAction(cpfCnpj);
        if (r.ok) setAsaasReady(true);
        return r;
      },
      tuna,
      registerTuna: async (form: TunaMerchantFormInput) => {
        let r: { ok: boolean; error?: string };
        try {
          r = await registerTunaMerchantAction(form);
        } catch {
          return { ok: false, error: "error" };
        }
        // Espelha o que o serviço gravou: sucesso ou resposta perdida ("tryLater")
        // → em análise; recusa definitiva da Tuna → erro (libera nova tentativa).
        // Erros de validação/disponibilidade não gravam nada.
        const untouched = ["", "invalid", "notConfigured", "notAvailable", "alreadyRegistered", "notFound"];
        if (r.ok || !untouched.includes(r.error ?? "")) {
          const status = r.ok || r.error === "tryLater" ? "analysis" : "error";
          setTuna((prev) => ({
            ...prev,
            registered: true,
            otherEnv: false,
            pixReady: false,
            cardReady: false,
            pixStatus: status,
            cardStatus: status,
          }));
        }
        return r;
      },
      printJobs,
      refreshPrintJobs: () => {
        refreshPrintJobsAction()
          .then(setPrintJobs)
          .catch(() => {});
      },
      waiterModule,
      setWaiterModule: (v) => {
        // Otimista; volta se o servidor recusar.
        setWaiterModuleState(v);
        if (!v && tab === "garcons") setTab("pedidos");
        startTransition(async () => {
          const r = await setWaiterModuleAction(v).catch(() => ({ ok: false as const }));
          if (!r.ok) {
            setWaiterModuleState(!v);
            toast(t("config.waiterModuleError"));
          }
        });
      },
    };
  }, [
    t, beach, now, slug, orders, kpiOrders, menu, waiters, qrs, stats, tab, orderFilter, ordersPeriod, dayStart,
    dayStartSet, period, openPay, menuCat, taxonomy,
    itemCat, qrLabel, aud, audPage, profile, weekly, profSaved, pw, pwMsg,
    printer, prMsg, toggles, printJobs, printEnabled, hasPrintToken, printToken,
    mpConnected, mpPixReady, mpResult, coverImg, logoImg, uploadingImg,
    routing, pagbankConnected, pagbankDebitEnabled, pagbankResult, pagarmeReady, pagarmeStatus, asaasReady,
    tuna, waiterModule,
  ]);

  const saveItem = (clean: MenuItem) => {
    const orNull = (s?: string) => (s && s.trim() ? s.trim() : null);
    const f = clean.fiscal;
    startTransition(async () => {
      const r = await upsertMenuItemAction({
        id: clean.dbId,
        name: clean.name,
        description: clean.desc,
        price: clean.price,
        oldPrice: clean.old,
        photo: clean.photo,
        measure: clean.measure,
        unit: clean.unit,
        category: clean.cat,
        subcategory: clean.sub,
        active: true,
        ncm: orNull(f?.ncm),
        cest: orNull(f?.cest),
        cfop: orNull(f?.cfop),
        origem: orNull(f?.origem),
        cstIcms: orNull(f?.cstIcms),
        csosnIcms: orNull(f?.csosnIcms),
        cClassTrib: orNull(f?.cClassTrib),
        unidadeComercial: orNull(f?.unidadeComercial),
        optionGroups: (clean.groups ?? []).map((g) => ({
          name: g.name,
          required: g.required,
          minSelect: g.minSelect,
          maxSelect: g.maxSelect,
          options: g.options.map((o) => ({
            name: o.name,
            priceDelta: o.priceDelta,
            active: o.active,
          })),
        })),
      });
      if (r.ok && r.item) {
        setMenu((prev) =>
          prev.some((x) => x.dbId === r.item!.dbId)
            ? prev.map((x) => (x.dbId === r.item!.dbId ? r.item! : x))
            : [...prev, r.item!],
        );
        setEditing(null);
        toast(t("toasts.itemSaved"));
      } else {
        toast(t(r.error === "invalidCategory" ? "toasts.itemCategoryError" : "toasts.itemError"));
      }
    });
  };

  const saveWaiter = (data: { id?: string; name: string; user: string; password?: string }) => {
    startTransition(async () => {
      const r = await upsertWaiterAction(data);
      if (r.ok && r.waiter) {
        setWaiters((prev) =>
          prev.some((x) => x.id === r.waiter!.id)
            ? prev.map((x) => (x.id === r.waiter!.id ? r.waiter! : x))
            : [...prev, r.waiter!],
        );
        setEditingWaiter(null);
        toast(t("toasts.waiterSaved"));
      } else {
        toast(t("toasts.waiterError"));
      }
    });
  };

  return (
    <PanelContext.Provider value={value}>
      <div className="min-h-screen bg-page">
        <header className="sticky top-0 z-40 flex h-[84px] items-center gap-1 bg-ink pl-2 lg:gap-0 lg:pl-0">
          <button
            type="button"
            onClick={() => setNavOpen(true)}
            aria-label={t("sidebar.open")}
            className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl text-sand lg:hidden"
          >
            <Icon name="menu" size={26} />
          </button>
          <div className="box-border flex-shrink-0 p-3">
            {/* Altura fixa + largura automática → o logo nunca "estoura" para o
                tamanho natural do SVG, mesmo se a classe de largura do box faltar. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/jurandir-logo-horizontal.svg"
              alt="Jurandir"
              className="block h-11 w-auto max-w-full rounded-[10px] lg:h-[52px]"
            />
          </div>
        </header>

        <NotificationBell />

        {calls.length > 0 && (
          <div
            role="alert"
            className="sticky top-[84px] z-30 flex flex-col gap-1.5 bg-red-600 px-4 py-2.5 text-white shadow-[0_8px_20px_-8px_rgba(0,0,0,.4)]"
          >
            {calls.map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-2 text-sm font-bold">
                  <Icon name="notifications_active" size={20} />
                  <span className="truncate">{c.locationLabel} — ajuda no pagamento</span>
                </span>
                <button
                  type="button"
                  onClick={() => onHandleCall(c.id)}
                  className="flex-shrink-0 rounded-[10px] bg-sand px-3 py-1.5 text-[13px] font-bold text-ink"
                >
                  Atendido
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="flex min-h-[calc(100vh-84px)] items-stretch">
          {navOpen && (
            // Backdrop (só mobile) — clicar fecha a sidebar.
            <button
              type="button"
              aria-label={t("sidebar.close")}
              onClick={() => setNavOpen(false)}
              className="fixed inset-0 z-40 bg-black/50 lg:hidden"
            />
          )}
          <Sidebar open={navOpen} onClose={() => setNavOpen(false)} />
          <main className="box-border min-w-0 flex-1 p-6 md:px-7 md:py-6">
            {tab === "pedidos" && <PedidosSection />}
            {tab === "cardapio" && <CardapioSection />}
            {tab === "garcons" && waiterModule && <GarconsSection />}
            {tab === "rastreio" && <RastreioSection />}
            {tab === "qrcodes" && <QrSection />}
            {tab === "kpis" && <KpisSection />}
            {tab === "auditoria" && <AuditoriaSection />}
            {tab === "movimento" && <MovimentoSection />}
            {tab === "notas" && <NotaFiscalSection />}
            {tab === "ia" && <IaSection />}
            {tab === "perfil" && <PerfilSection />}
            {tab === "config" && (
              <ConfigSection
                kitchen={kitchen}
                onKitchenSaved={setKitchen}
                minOrder={minOrder}
                onMinOrderSaved={setMinOrder}
              />
            )}
          </main>
        </div>

        {editing && (
          <ItemEditorModal
            item={editing.item}
            taxonomy={taxonomy}
            onClose={() => setEditing(null)}
            onSave={saveItem}
            onToast={toast}
          />
        )}
        {catsOpen && (
          <CategoriesModal
            taxonomy={taxonomy}
            menu={menu}
            onClose={() => setCatsOpen(false)}
            onSaved={(tax, renames) => {
              setTaxonomy(tax);
              setMenu((prev) =>
                prev.map((m) => {
                  const [cat, sub] = applyRenames(m.cat, m.sub, renames);
                  return cat === m.cat && sub === m.sub ? m : { ...m, cat, sub };
                }),
              );
              setCatsOpen(false);
            }}
            onToast={toast}
          />
        )}
        {bulkOpen && (
          <BulkAdjustModal
            menu={menu}
            onClose={() => setBulkOpen(false)}
            onApplied={(changes) => {
              // Atualiza os preços na lista local (o servidor já gravou + revalidou).
              setMenu((prev) =>
                prev.map((m) => {
                  const c = changes.find((x) => x.id === m.dbId);
                  return c ? { ...m, price: c.newPrice } : m;
                }),
              );
              toast(t("toasts.bulkApplied", { count: changes.length }));
            }}
            onError={() => toast(t("toasts.bulkError"))}
          />
        )}
        {delItem && (
          <ConfirmDialog
            icon="delete"
            title={t("confirm.deleteItemTitle")}
            body={t.rich("confirm.deleteItemBody", {
              name: delItem.name,
              b: (c) => <b>{c}</b>,
            })}
            confirmLabel={t("confirm.delete")}
            onCancel={() => setDelItem(null)}
            onConfirm={() => {
              setMenu((prev) => prev.filter((x) => x.dbId !== delItem.dbId));
              if (delItem.dbId) startTransition(() => deleteMenuItemAction(delItem.dbId!));
              setDelItem(null);
            }}
          />
        )}
        {editingWaiter && (
          <WaiterEditorModal
            waiter={editingWaiter.waiter}
            onClose={() => setEditingWaiter(null)}
            onSave={saveWaiter}
            onToast={toast}
          />
        )}
        {delWaiter && (
          <ConfirmDialog
            icon="delete"
            title={t("confirm.deleteWaiterTitle")}
            body={t.rich("confirm.deleteWaiterBody", {
              name: delWaiter.name,
              b: (c) => <b>{c}</b>,
            })}
            confirmLabel={t("confirm.delete")}
            onCancel={() => setDelWaiter(null)}
            onConfirm={() => {
              setWaiters((prev) => prev.filter((x) => x.id !== delWaiter.id));
              startTransition(() => deleteWaiterAction(delWaiter.id));
              setDelWaiter(null);
            }}
          />
        )}
        {delQr && (
          <ConfirmDialog
            icon="delete"
            title={t("confirm.deleteQrTitle")}
            body={t.rich("confirm.deleteQrBody", {
              label: delQr.label,
              b: (c) => <b>{c}</b>,
            })}
            confirmLabel={t("confirm.delete")}
            onCancel={() => setDelQr(null)}
            onConfirm={() => {
              setQrs((prev) => prev.filter((x) => x.id !== delQr.id));
              startTransition(() => deleteQrSpotAction(delQr.id));
              setDelQr(null);
            }}
          />
        )}
        {qrZoom && (
          <QrZoomModal
            qr={qrZoom}
            slug={slug}
            restName={profile.name}
            onClose={() => setQrZoom(null)}
          />
        )}
        {timeline && (
          <TimelineModal
            orderId={timeline.id}
            events={timeline.events}
            onClose={() => setTimeline(null)}
          />
        )}

        <RealtimeNotif notif={notif} onDismiss={() => setNotif(null)} />
        <Toast text={toastText} />
      </div>
    </PanelContext.Provider>
  );
}
