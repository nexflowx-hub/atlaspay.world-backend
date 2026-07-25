import { describe, expect, it } from "vitest";
import { assertBalanced } from "../src/modules/ledger/ledger.service.js";

describe("ledger invariants", () => {
  it("accepts a balanced double-entry journal", () => {
    expect(() =>
      assertBalanced([
        { ledgerAccountId: "asset", debit: 1000n, credit: 0n },
        { ledgerAccountId: "liability", debit: 0n, credit: 1000n },
      ]),
    ).not.toThrow();
  });

  it("rejects an unbalanced journal", () => {
    expect(() =>
      assertBalanced([
        { ledgerAccountId: "asset", debit: 1000n, credit: 0n },
        { ledgerAccountId: "liability", debit: 0n, credit: 900n },
      ]),
    ).toThrow(/equal/);
  });
});
