// ============================================================
// ECONOMY — the cash ledger, rewards and the buy-station price list (5E)
// ============================================================
//
// Money is the one system in a match that can break the game quietly: a rounding
// slip pays a kill twice, a negative balance disables the station, a duplicated
// purchase grants two airstrikes for one deduction. So the rules live here, pure
// and testable, and the engine is only allowed to call them:
//
//   • **one writer.** `credit` / `debit` return new ledgers; nothing else may add
//     or subtract cash. The HUD renders `ledger.cash` and cannot drift from it.
//   • **never negative.** `debit` refuses rather than clamping to zero, so a
//     purchase either happens completely or not at all.
//   • **bounded.** A match cannot pay more than `MAX_MATCH_CASH`; the cap is a
//     design guard against inflation and a test asserts it.
//   • **offline-identical.** Nothing here touches storage or the network, so the
//     same ledger runs with or without a database.
//
// The price table is the plan's, unchanged, because prices are the tuning surface
// a designer wants to edit in one place.

/** Every cash payment in a match. Values in the plan's §5E tuning table. */
export const CASH = {
  /** Ground pickups by tier (tier 1 is the common bundle). */
  pickupT1: 80,
  pickupT2: 160,
  pickupT3: 300,
  /** One elimination, paid to the killer. */
  kill: 250,
  /** Opening a supply crate. */
  crate: 1200,
  /** Contract completion band. */
  contractMin: 900,
  contractMax: 1500,
  /** Cash the player starts a match with. */
  starting: 0,
  /** Hard ceiling on a single match's *earnings*. */
  maxMatch: 24000,
} as const;

/** The ceiling, exported under the name the tests and docs use. */
export const MAX_MATCH_CASH = CASH.maxMatch;

export interface Ledger {
  /** Spendable balance. */
  cash: number;
  /** Everything credited this match, including cash already spent. */
  earned: number;
  /** Everything spent this match. */
  spent: number;
}

export const EMPTY_LEDGER: Ledger = { cash: 0, earned: 0, spent: 0 };

/** A fresh match ledger (never the shared object). */
export function newLedger(starting: number = CASH.starting): Ledger {
  const s = Number.isFinite(starting) ? Math.max(0, Math.min(starting, MAX_MATCH_CASH)) : 0;
  return { cash: s, earned: s, spent: 0 };
}

/**
 * Adds cash. Junk and negative amounts are ignored rather than subtracted: a
 * charge is a `debit`, and conflating the two is how balances go wrong.
 *
 * The earnings cap is enforced per match, not per credit, so a match that has
 * already earned the ceiling simply stops earning.
 */
export function credit(ledger: Ledger, amount: number): Ledger {
  if (!Number.isFinite(amount) || amount <= 0) return ledger;
  const room = Math.max(0, MAX_MATCH_CASH - ledger.earned);
  const gain = Math.min(amount, room);
  if (gain <= 0) return ledger;
  return { cash: ledger.cash + gain, earned: ledger.earned + gain, spent: ledger.spent };
}

export interface DebitResult {
  ok: boolean;
  ledger: Ledger;
}

/** Spends cash. Refuses (and changes nothing) when the player cannot afford it. */
export function debit(ledger: Ledger, amount: number): DebitResult {
  if (!Number.isFinite(amount) || amount < 0) return { ok: false, ledger };
  if (amount === 0) return { ok: true, ledger };
  if (ledger.cash < amount) return { ok: false, ledger };
  return {
    ok: true,
    ledger: { cash: ledger.cash - amount, earned: ledger.earned, spent: ledger.spent + amount },
  };
}

export function canAfford(ledger: Ledger, price: number): boolean {
  return Number.isFinite(price) && price >= 0 && ledger.cash >= price;
}

// ============================================================
// THE STATION'S STOCK
// ============================================================

export type BuyItemId =
  | "armorBundle"
  | "gasMask"
  | "selfRevive"
  | "munitions"
  | "uav"
  | "airstrike"
  | "loadoutDrop"
  | "buyback";

export interface BuyItem {
  id: BuyItemId;
  label: string;
  price: number;
  /** One line of what the player actually gets. */
  blurb: string;
  /** True when the item needs a downed/dead squadmate to be meaningful. */
  needsSquadmate?: boolean;
}

export const BUY_ITEMS: readonly BuyItem[] = [
  { id: "armorBundle", label: "ARMOUR PLATE BUNDLE", price: 1500, blurb: "3 plates, fitted on purchase" },
  { id: "gasMask", label: "GAS MASK", price: 600, blurb: "Auto-equips in the gas" },
  { id: "selfRevive", label: "SELF-REVIVE KIT", price: 4000, blurb: "One 12 s channel when down" },
  { id: "munitions", label: "MUNITIONS BOX", price: 2000, blurb: "Ammo reserve + throwables" },
  { id: "uav", label: "UAV SWEEP", price: 3800, blurb: "20 s · 3 pulses · 90 m" },
  { id: "airstrike", label: "PRECISION AIRSTRIKE", price: 6200, blurb: "8 s warning · 6 bombs" },
  { id: "loadoutDrop", label: "LOADOUT DROP", price: 9500, blurb: "Your Armory kit, on the ground" },
  { id: "buyback", label: "SQUADMATE BUYBACK", price: 4500, blurb: "Return a dead squadmate", needsSquadmate: true },
];

export function buyItem(id: string): BuyItem | null {
  return BUY_ITEMS.find((item) => item.id === id) ?? null;
}

export function isBuyItemId(id: unknown): id is BuyItemId {
  return typeof id === "string" && BUY_ITEMS.some((item) => item.id === id);
}

/** What the station knows about the buyer's current state. */
export interface PurchaseContext {
  /** True when the player already carries the maximum plates. */
  platesFull?: boolean;
  /** True when the player already has a mask. */
  hasMask?: boolean;
  /** True when a self-revive kit is already carried. */
  hasSelfRevive?: boolean;
  /** True when at least one squadmate is down and can be bought back. */
  squadmateDown?: boolean;
  /** True while the player is inside the aircraft or parachuting. */
  inInsertion?: boolean;
  /** True while a UAV sweep is already running. */
  uavActive?: boolean;
}

export interface PurchaseCheck {
  ok: boolean;
  reason: string;
}

/**
 * Whether a purchase may happen, before any money moves.
 *
 * The order matters for the UI: affordability is checked last so "you already
 * have a mask" wins over "you cannot afford a mask" — telling a rich player they
 * are poor is the classic wrong error.
 */
export function canBuy(id: string, ledger: Ledger, ctx: PurchaseContext = {}): PurchaseCheck {
  const item = buyItem(id);
  if (!item) return { ok: false, reason: "unknown item" };
  if (ctx.inInsertion) return { ok: false, reason: "not while airborne" };
  if (item.id === "armorBundle" && ctx.platesFull) return { ok: false, reason: "plates full" };
  if (item.id === "gasMask" && ctx.hasMask) return { ok: false, reason: "mask already carried" };
  if (item.id === "selfRevive" && ctx.hasSelfRevive) return { ok: false, reason: "kit already carried" };
  if (item.id === "buyback" && !ctx.squadmateDown) return { ok: false, reason: "no squadmate to buy back" };
  if (item.id === "uav" && ctx.uavActive) return { ok: false, reason: "sweep already running" };
  if (!canAfford(ledger, item.price)) return { ok: false, reason: "not enough cash" };
  return { ok: true, reason: "" };
}

/**
 * Resolves a purchase atomically: check, debit, done.
 *
 * Returns the *same* ledger object on refusal, so a caller that ignores `ok`
 * cannot half-apply a transaction.
 */
export function purchase(id: string, ledger: Ledger, ctx: PurchaseContext = {}): DebitResult {
  const check = canBuy(id, ledger, ctx);
  if (!check.ok) return { ok: false, ledger };
  const item = buyItem(id);
  if (!item) return { ok: false, ledger };
  return debit(ledger, item.price);
}

// ============================================================
// PAYOUTS
// ============================================================

export type CashSource = "pickup1" | "pickup2" | "pickup3" | "kill" | "crate" | "contract";

/** The amount a source pays. Contracts pay their own value (900–1500). */
export function payoutFor(source: CashSource, contractReward?: number): number {
  switch (source) {
    case "pickup1":
      return CASH.pickupT1;
    case "pickup2":
      return CASH.pickupT2;
    case "pickup3":
      return CASH.pickupT3;
    case "kill":
      return CASH.kill;
    case "crate":
      return CASH.crate;
    case "contract": {
      const v = contractReward ?? CASH.contractMin;
      if (!Number.isFinite(v)) return CASH.contractMin;
      return Math.max(CASH.contractMin, Math.min(CASH.contractMax, Math.round(v)));
    }
    default:
      return 0;
  }
}

/** Display helper: `1 250` reads better than `1250` in a HUD row. */
export function formatCash(value: number): string {
  const v = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  return v.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}
