import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({
  updateMany: vi.fn(),
  deleteMany: vi.fn(),
  findFirst: vi.fn(),
  groupDeleteMany: vi.fn(),
  itemUpdate: vi.fn(),
  transaction: vi.fn(),
}));
vi.mock("@/lib/db/prisma", () => ({
  prisma: {
    menuItem: { updateMany: m.updateMany, deleteMany: m.deleteMany, findFirst: m.findFirst, update: m.itemUpdate },
    menuItemOptionGroup: { deleteMany: m.groupDeleteMany },
    $transaction: m.transaction,
  },
}));

import { patchMenuItem, setItemsActive, deleteMenuItems, setItemOptionGroups } from "@/lib/db/menu";

beforeEach(() => {
  vi.clearAllMocks();
  m.transaction.mockResolvedValue([]);
});

describe("funções de cardápio escopadas por bar", () => {
  it("patchMenuItem atualiza só no bar e devolve false se não achou", async () => {
    m.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await patchMenuItem("e1", "i9", { price: 10 })).toBe(false);
    expect(m.updateMany).toHaveBeenCalledWith({ where: { id: "i9", establishmentId: "e1" }, data: { price: 10 } });
    m.updateMany.mockResolvedValueOnce({ count: 1 });
    expect(await patchMenuItem("e1", "i1", { name: "X" })).toBe(true);
  });
  it("patchMenuItem sem campos não grava", async () => {
    expect(await patchMenuItem("e1", "i1", {})).toBe(true);
    expect(m.updateMany).not.toHaveBeenCalled();
  });
  it("setItemsActive e deleteMenuItems usam o bar no where", async () => {
    m.updateMany.mockResolvedValue({ count: 2 });
    expect(await setItemsActive("e1", ["a", "b"], false)).toBe(2);
    expect(m.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["a", "b"] }, establishmentId: "e1" },
      data: { active: false },
    });
    m.deleteMany.mockResolvedValue({ count: 1 });
    expect(await deleteMenuItems("e1", ["a"])).toBe(1);
    expect(m.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["a"] }, establishmentId: "e1" } });
  });
  it("setItemOptionGroups: item de outro bar → false, sem gravar", async () => {
    m.findFirst.mockResolvedValue(null);
    expect(await setItemOptionGroups("e1", "x", [])).toBe(false);
    expect(m.transaction).not.toHaveBeenCalled();
  });
  it("setItemOptionGroups: substitui os grupos numa transação", async () => {
    m.findFirst.mockResolvedValue({ id: "i1" });
    const ok = await setItemOptionGroups("e1", "i1", [
      { name: "Tamanho", required: true, minSelect: 1, maxSelect: 1, options: [{ name: "Grande", priceDelta: 5, active: true }] },
    ]);
    expect(ok).toBe(true);
    expect(m.findFirst).toHaveBeenCalledWith({ where: { id: "i1", establishmentId: "e1" }, select: { id: true } });
    expect(m.transaction).toHaveBeenCalledTimes(1);
    expect(m.groupDeleteMany).toHaveBeenCalledWith({ where: { menuItemId: "i1" } });
  });
});
