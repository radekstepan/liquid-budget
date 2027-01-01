import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { makeSeedBudgetData, type BudgetData } from "@ynab/logic";
import { createAccountsApi } from "../src/components/api/accounts";
import type {
  BudgetApiDeps,
  MutationMessages,
  OptimisticMutation,
  OptimisticMutationOptions,
} from "../src/components/api/types";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeDeps(data: BudgetData) {
  const dataRef = { current: data } as BudgetApiDeps["dataRef"];
  const setData: BudgetApiDeps["setData"] = (updater) => {
    const prev = dataRef.current;
    dataRef.current =
      typeof updater === "function"
        ? (updater as (p: BudgetData | null) => BudgetData | null)(prev)
        : updater;
  };
  const seenMessages: MutationMessages<unknown>[] = [];
  const optimisticMutation: OptimisticMutation = async <T,>(
    opts: OptimisticMutationOptions<T>
  ): Promise<T> => {
    opts.plan?.();
    seenMessages.push(opts.messages as MutationMessages<unknown>);
    try {
      const res = await opts.request();
      opts.mapResult?.(res);
      return res;
    } catch (e) {
      opts.rollback?.();
      throw e;
    }
  };
  const addToast = vi.fn(() => ({ id: 1 }) as never);
  const reload = vi.fn(async () => {});
  const deps: BudgetApiDeps = {
    dataRef,
    setData,
    reload,
    runMutation: (async (action: () => Promise<unknown>) => action()) as BudgetApiDeps["runMutation"],
    optimisticMutation,
    withSync: async (fn) => fn(),
    addToast,
  };
  return { deps, dataRef, addToast, seenMessages, reload };
}

describe("renameAccountGroup client", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("patches every account in the group and toasts once", async () => {
    const data = makeSeedBudgetData();
    const { deps, dataRef, addToast, seenMessages, reload } = makeDeps(data);

    // The seed's Property group holds Home Value + Mortgage Debt.
    const propertyIds = dataRef
      .current!.accounts.filter((a) => a.groupLabel === "Property")
      .map((a) => a.id);
    let labelsAtFirstFetch: string[] | null = null;
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
      if (labelsAtFirstFetch == null) {
        labelsAtFirstFetch = dataRef
          .current!.accounts.filter((a) => propertyIds.includes(a.id))
          .map((a) => a.groupLabel);
      }
      return jsonResponse({ ok: true });
    });
    vi.stubGlobal("fetch", fetchMock);

    const api = createAccountsApi(deps);
    await api.renameAccountGroup("Property", "Real Estate");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const call of fetchMock.mock.calls) {
      expect(call[0]).toBe("/api/accounts");
      expect(JSON.parse((call[1]?.body ?? "{}") as string)).toMatchObject({
        groupLabel: "Real Estate",
      });
    }
    const renamed = dataRef.current!.accounts.filter((a) => a.groupLabel === "Real Estate");
    expect(renamed.map((a) => a.name).sort()).toEqual(["Home Value", "Mortgage Debt"]);
    // Silent per-account patches: no per-account success toast, one summary toast.
    expect(seenMessages.every((m) => m.success === undefined)).toBe(true);
    expect(addToast).toHaveBeenCalledTimes(1);
    expect(addToast).toHaveBeenCalledWith("Group renamed.", "ok");
    // One confirming reload, not one per account: intermediate server
    // states must never repaint the sidebar mid-rename.
    expect(reload).toHaveBeenCalledTimes(1);
    // The whole group moves optimistically before the first request,
    // so old and new headers never show side by side.
    expect(labelsAtFirstFetch).toEqual(["Real Estate", "Real Estate"]);
  });

  it("leaves already-renamed accounts in place and skips the toast when a patch fails", async () => {
    const data = makeSeedBudgetData();
    const fetchMock = vi.fn(async () => jsonResponse({ error: "boom" }, 500));
    vi.stubGlobal("fetch", fetchMock);

    const { deps, addToast } = makeDeps(data);
    const api = createAccountsApi(deps);

    await expect(api.renameAccountGroup("Property", "Real Estate")).rejects.toThrow();
    // The failing patch rolls itself back; no success toast goes out.
    expect(addToast).not.toHaveBeenCalledWith("Group renamed.", "ok");
  });
});
