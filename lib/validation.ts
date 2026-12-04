import { z } from "zod";
import { PaymentMethod } from "@prisma/client";

export const loginSchema = z.object({
  // Login identifier: an e-mail OR a username (stored in User.email either way).
  email: z.string().min(1),
  password: z.string().min(1),
  remember: z.boolean().default(false),
});

export const leadCreateSchema = z.object({
  name: z.string().min(1).max(120),
  establishmentName: z.string().min(1).max(120),
  city: z.string().max(120).optional(),
  phone: z.string().optional(),
  email: z.string().email().optional(),
  message: z.string().max(1000).optional(),
  owner: z.string().max(120).optional(),
  type: z.string().max(120).optional(),
});

const orderItemOption = z.object({
  group: z.string(),
  name: z.string(),
  priceDelta: z.number().default(0),
});

const orderItemInput = z.object({
  menuItemId: z.string().optional(),
  name: z.string().min(1),
  qty: z.number().int().positive(),
  // Preço final por unidade (base + adicionais escolhidos).
  unitPrice: z.number().nonnegative(),
  options: z.array(orderItemOption).optional(),
});

export const orderCreateSchema = z.object({
  establishmentId: z.string().min(1),
  locationLabel: z.string().min(1),
  posto: z.string().optional(),
  customerName: z.string().optional(),
  customerPhone: z.string().optional(),
  customerDocument: z.string().optional(), // CPF do pagador (Pagar.me exige)
  clientId: z.string().optional(),
  note: z.string().max(200).optional(),
  items: z.array(orderItemInput).min(1),
  payment: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("full"),
      method: z.nativeEnum(PaymentMethod),
      installments: z.number().int().min(1).max(6).default(1),
      cardMask: z.string().optional(),
    }),
    z.object({
      kind: z.literal("split"),
      // Sem `mode` = formato antigo (partes iguais, Pix gerado na criação).
      // Com `mode` = conta dividida flexível: cada parte tem valor/itens e é
      // cobrada sob demanda pelo link (docs/superpowers/specs/2026-12-01-...).
      mode: z.enum(["EQUAL", "AMOUNTS", "ITEMS"]).optional(),
      shares: z
        .array(
          z.object({
            method: z.nativeEnum(PaymentMethod).nullable().optional(),
            label: z.string().trim().max(30).optional(),
            amount: z.number().positive().optional(),
            items: z
              .array(z.object({ itemIndex: z.number().int().min(0), units: z.number().int().positive() }))
              .max(100)
              .optional(),
          }),
        )
        .min(2)
        .max(8),
    }),
  ]),
});
export type OrderCreateInput = z.infer<typeof orderCreateSchema>;

const menuOptionInput = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  priceDelta: z.number().default(0),
  active: z.boolean().default(true),
});

const menuOptionGroupInput = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  required: z.boolean().default(false),
  minSelect: z.number().int().min(0).default(0),
  maxSelect: z.number().int().min(1).default(1),
  options: z.array(menuOptionInput).default([]),
});

export const menuItemUpsertSchema = z.object({
  id: z.string().optional(),
  establishmentId: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  price: z.number().nonnegative(),
  oldPrice: z.number().nonnegative().nullable().optional(),
  photo: z.string().optional(),
  measure: z.number().int().nullable().optional(),
  unit: z.string().nullable().optional(),
  category: z.string().min(1),
  subcategory: z.string().min(1),
  active: z.boolean().default(true),
  // Campos fiscais (NFC-e) — o contador preenche; null = não informado.
  ncm: z.string().nullable().optional(),
  cest: z.string().nullable().optional(),
  cfop: z.string().nullable().optional(),
  origem: z.string().nullable().optional(),
  cstIcms: z.string().nullable().optional(),
  csosnIcms: z.string().nullable().optional(),
  cClassTrib: z.string().nullable().optional(),
  unidadeComercial: z.string().nullable().optional(),
  optionGroups: z.array(menuOptionGroupInput).optional(),
});
export type MenuItemUpsertInput = z.infer<typeof menuItemUpsertSchema>;

/** Ajuste de preço em massa. A UI já resolve a seleção (categoria/subcategoria/
 *  itens marcados) num conjunto de ids; o backend só ajusta exatamente esses.
 *  `dryRun` = preview (calcula sem gravar). `percent`: 20 = +20%, -15 = -15%. */
export const bulkPriceAdjustSchema = z.object({
  itemIds: z.array(z.string().min(1)).min(1).max(2000),
  percent: z.number().finite().gte(-90).lte(1000),
  rounding: z.enum(["exact", "end90", "end99", "whole"]),
  includeAddons: z.boolean().default(false),
  dryRun: z.boolean().default(false),
});
export type BulkPriceAdjustInput = z.infer<typeof bulkPriceAdjustSchema>;

export const qrSpotCreateSchema = z.object({
  establishmentId: z.string().min(1),
  label: z.string().min(1),
});

export const searchEventSchema = z.object({
  query: z.string().optional(),
  city: z.string().optional(),
  neighborhood: z.string().optional(),
  cuisine: z.string().optional(),
  type: z.string().optional(),
  category: z.string().optional(),
  openNow: z.boolean().optional(),
  establishmentId: z.string().optional(),
});
export type SearchEventInput = z.infer<typeof searchEventSchema>;
export type LeadCreateInput = z.infer<typeof leadCreateSchema>;

export const establishmentUpsertSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  owner: z.string().min(1),
  type: z.string().min(1),
  city: z.string().optional(),
  state: z.string().max(40).optional(), // UF (opcional; a cidade também aceita "Cidade/UF")
  neighborhood: z.string().optional(),
  posto: z.string().optional(),
  radiusM: z.string().optional(),
  plan: z.string().min(1),
  platformFeePct: z.coerce.number().int().min(0).max(100),
  user: z.string().min(1),
  password: z.string().optional(), // required on create; blank on edit = keep
  phone: z.string().optional(),
  email: z.string().optional(),
  website: z.string().optional(),
  whatsapp: z.string().optional(),
  instagram: z.string().optional(),
  logoImg: z.string().optional(),
  waiterModuleEnabled: z.boolean().optional(),
});
export type EstablishmentUpsertInput = z.infer<typeof establishmentUpsertSchema>;

const timeStr = z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/);
const timeWindow = z.object({ o: timeStr, c: timeStr });
/** Horário semanal: 7 dias, até 2 janelas por dia (índice 0 = domingo). */
const weekScheduleSchema = z.array(z.array(timeWindow).max(2)).max(7);

export const profileSaveSchema = z.object({
  name: z.string().min(1),
  tagline: z.string().optional(),
  desc: z.string().optional(),
  address: z.string().optional(),
  weekly: weekScheduleSchema.optional(),
  serviceFee: z.coerce.number().int().min(0).max(100),
  radius: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().optional(),
  website: z.string().optional(),
  whatsapp: z.string().optional(),
  instagram: z.string().optional(),
});
export type ProfileSaveInput = z.infer<typeof profileSaveSchema>;

export const passwordChangeSchema = z.object({
  current: z.string().min(1),
  next: z.string().min(6),
});

/** Cadastro de recebedor Pagar.me (conta bancária + KYC — exigidos na criação).
 *  A biometria/prova de vida o dono conclui depois no webapp do Pagar.me. */
export const pagarmeRecipientSchema = z.object({
  type: z.enum(["individual", "corporation"]),
  name: z.string().min(1),
  email: z.string().email(),
  document: z.string().min(11),
  phone: z.string().optional(),
  birthdate: z.string().optional(),
  motherName: z.string().optional(),
  monthlyIncome: z.coerce.number().optional(),
  professionalOccupation: z.string().optional(),
  bank: z.string().min(1),
  branchNumber: z.string().min(1),
  branchCheckDigit: z.string().optional(),
  accountNumber: z.string().min(1),
  accountCheckDigit: z.string().min(1),
  accountType: z.enum(["checking", "savings"]),
  street: z.string().optional(),
  streetNumber: z.string().optional(),
  complement: z.string().optional(),
  neighborhood: z.string().optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  zipCode: z.string().optional(),
  // Sócios administradores (só PJ). Cada sócio é um KYC de pessoa física.
  managingPartners: z
    .array(
      z.object({
        name: z.string().min(1),
        email: z.string().email(),
        document: z.string().min(11),
        phone: z.string().optional(),
        birthdate: z.string().optional(),
        motherName: z.string().optional(),
        monthlyIncome: z.coerce.number().optional(),
        professionalOccupation: z.string().optional(),
        legalRepresentative: z.boolean().optional(),
        street: z.string().optional(),
        streetNumber: z.string().optional(),
        complement: z.string().optional(),
        neighborhood: z.string().optional(),
        city: z.string().optional(),
        state: z.string().optional(),
        zipCode: z.string().optional(),
      }),
    )
    .optional(),
})
  // PJ exige ao menos um sócio administrador (managing_partners) no Pagar.me.
  .superRefine((v, ctx) => {
    if (v.type === "corporation" && !(v.managingPartners && v.managingPartners.length > 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["managingPartners"],
        message: "corporation requires at least one managing partner",
      });
    }
  });
export type PagarmeRecipientForm = z.infer<typeof pagarmeRecipientSchema>;

/** Cadastro do bar na Tuna (Merchant/Register). PF exige birthday/mãe/ocupação. */
const reqStr = z.string().trim().min(1);
const onlyDigits = (v: string) => v.replace(/\D/g, "");
const digitsStr = (len: number) =>
  z.string().transform(onlyDigits).pipe(z.string().length(len));
const isRealDate = (v: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
};
const dateStr = z.string().trim().refine(isRealDate);
/** "" (campo em branco do formulário) vira undefined antes de validar. */
const optional = <T extends z.ZodTypeAny>(inner: T) =>
  z
    .string()
    .optional()
    .transform((v) => (v?.trim() ? v.trim() : undefined))
    .pipe(inner.optional());
/** Conta bancária do bar na Tuna (cadastro e troca de conta). */
const tunaBankSchema = z.object({
  bankCode: reqStr,
  agency: reqStr,
  account: z.string().trim().regex(/^\d+-[\dxX]$/),
  accountType: z.enum(["C", "S"]),
});
const tunaPixKeyType = z.enum(["1", "2", "3", "4", "5", "6"]);
export const tunaMerchantSchema = z
  .object({
    documentType: z.enum(["CNPJ", "CPF"]),
    document: z.string().transform(onlyDigits),
    name: reqStr,
    fantasyName: reqStr,
    pixKeyType: tunaPixKeyType,
    pixKey: reqStr,
    contact: z.object({ name: reqStr, email: z.string().email(), phone: reqStr }),
    legalRepresentative: z.object({
      name: reqStr,
      document: digitsStr(11),
      birthday: dateStr,
    }),
    bank: tunaBankSchema,
    address: z.object({
      street: reqStr,
      number: reqStr,
      complement: optional(z.string()),
      neighborhood: reqStr,
      city: reqStr,
      state: z
        .string()
        .trim()
        .regex(/^[A-Za-z]{2}$/)
        .transform((v) => v.toUpperCase()),
      postalCode: digitsStr(8),
    }),
    stateFiscalDocument: optional(z.string()).pipe(z.string().default("ISENTO")),
    birthday: optional(dateStr),
    motherName: optional(z.string()),
    occupation: optional(z.string()),
    acceptedContract: z.literal(true),
  })
  .superRefine((v, ctx) => {
    const len = v.documentType === "CPF" ? 11 : 14;
    if (v.document.length !== len) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["document"], message: `document must have ${len} digits` });
    }
    if (v.documentType !== "CPF") return;
    for (const k of ["birthday", "motherName", "occupation"] as const) {
      if (!v[k]) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [k], message: "required for CPF" });
    }
  });
export type TunaMerchantForm = z.infer<typeof tunaMerchantSchema>;
export type TunaMerchantFormInput = z.input<typeof tunaMerchantSchema>;

/** Troca da conta de recebimento na Tuna (mesmo merchant). Pede a senha do dono. */
export const tunaBankChangeSchema = z.object({
  bank: tunaBankSchema,
  pix: z.object({ pixKeyType: tunaPixKeyType, pixKey: reqStr }).optional(),
  password: z.string().min(1),
});
export type TunaBankChange = z.infer<typeof tunaBankChangeSchema>;

export const waiterUpsertSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1).max(120),
  user: z.string().min(1).max(120),      // login (email ou username)
  password: z.string().min(4).optional(), // obrigatório no create; vazio no edit = mantém
});
export type WaiterUpsertInput = z.infer<typeof waiterUpsertSchema>;

export const markReadySchema = z.object({ qty: z.number().int().positive() });
export const pickItemSchema = z.object({ qty: z.number().int().positive() });
export const deliverItemSchema = z.object({
  qty: z.number().int().positive(),
  code: z.string().min(1).max(8),
});
/** Entrega em LOTE (novo fluxo): garçom seleciona vários itens prontos de um
 *  pedido e confirma tudo com um código só. */
export const deliverOrderSchema = z.object({
  code: z.string().min(1).max(8),
  items: z
    .array(z.object({ orderItemId: z.string().min(1), qty: z.number().int().positive() }))
    .min(1),
});
export type DeliverOrderInput = z.infer<typeof deliverOrderSchema>;
export const deviceRegisterSchema = z.object({
  token: z.string().min(1),
  clientId: z.string().optional(),
});

export const helpCallSchema = z.object({
  establishmentId: z.string().min(1),
  locationLabel: z.string().min(1).max(80),
  clientId: z.string().optional(),
  orderId: z.string().optional(),
  reason: z.enum(["PAYMENT", "GENERAL"]).optional(),
});
