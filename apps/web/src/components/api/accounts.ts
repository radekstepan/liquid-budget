import type { BudgetAppApi } from "@ynab/ui";
import type { BudgetApiDeps } from "./types";
import { jsonReq } from "./client";

export function createAccountsApi(deps: BudgetApiDeps): Pick<BudgetAppApi, "addAccount" | "deleteAccount" | "updateAccount" | "reorderAccount" | "renameAccountGroup"> {
  const { dataRef, setData, runMutation, withSync, optimisticMutation, addToast } = deps;
  const api: Pick<BudgetAppApi, "addAccount" | "deleteAccount" | "updateAccount" | "reorderAccount" | "renameAccountGroup"> = {
  addAccount: async (v) => {
    return withSync(() =>
      runMutation(
        async () => {
          return await jsonReq("/api/accounts", { method: "POST", body: JSON.stringify(v) });
        },
        { success: "Account created.", failure: "Failed to create account." }
      )
    );
  },
  deleteAccount: async (id) => {
    const prevAccount = dataRef.current?.accounts.find((a) => a.id === id);
    const prevAccountSnapshot = prevAccount ? { ...prevAccount } : null;
    return optimisticMutation({
      plan: () => {
        setData((prev) => {
          if (!prev) return prev;
          const accounts = prev.accounts.filter((a) => a.id !== id);
          return { ...prev, accounts, budgetIndex: undefined };
        });
      },
      request: async () => {
        return await jsonReq(`/api/accounts?id=${id}`, { method: "DELETE" });
      },
      messages: { success: "Account deleted.", failure: "Failed to delete account." },
      rollback: () => {
        if (prevAccountSnapshot) {
          setData((current) => {
            if (!current) return current;
            if (current.accounts.some((a) => a.id === id)) return current;
            return {
              ...current,
              accounts: [...current.accounts, prevAccountSnapshot],
              budgetIndex: undefined,
            };
          });
        }
      },
    });
  },
  updateAccount: async (id, patch, opts?: { undo?: boolean; silent?: boolean; skipReload?: boolean }) => {
    const prevAccount = dataRef.current?.accounts.find((a) => a.id === id);
    const prevAccountSnapshot = prevAccount ? { ...prevAccount } : null;
    const rollback = () => {
      if (prevAccountSnapshot) {
        setData((current) => {
          if (!current) return current;
          return {
            ...current,
            accounts: current.accounts.map((a) =>
              a.id === id ? prevAccountSnapshot : a
            ),
            budgetIndex: undefined,
          };
        });
      }
    };
    const sendPatch = (p: typeof patch) => {
      return optimisticMutation({
        plan: () => {
          setData((prev) => {
            if (!prev) return prev;
            const accounts = prev.accounts.map((a) => {
              if (a.id !== id) return a;
              const nextKind = p.kind !== undefined ? p.kind : a.kind;
              const nextOnBudget =
                p.onBudget !== undefined
                  ? p.onBudget
                  : p.kind !== undefined
                    ? p.kind !== "offbudget"
                    : a.onBudget;
              return {
                ...a,
                ...p,
                kind: nextKind,
                onBudget: nextOnBudget,
              };
            });
            return { ...prev, accounts, budgetIndex: undefined };
          });
        },
        request: async () => {
          return await jsonReq("/api/accounts", {
            method: "PATCH",
            body: JSON.stringify({ id, ...p }),
          });
        },
        // Close/reopen toasts are raised manually below so they can
        // carry an Undo action; other patches use the default toast.
        messages:
          p.archived !== undefined && opts?.undo !== false
            ? { success: undefined, failure: "Failed to update account." }
            : {
                success:
                  opts?.silent
                    ? undefined
                    : p.archived === true
                      ? "Account closed."
                      : p.archived === false
                        ? "Account reopened."
                        : "Account updated.",
                failure: "Failed to update account.",
              },
        rollback,
        skipReload: opts?.skipReload,
      });
    };
    const result = await sendPatch(patch);
    void result;
    if (patch.archived !== undefined && opts?.undo !== false) {
      const undoArchived = !patch.archived;
      addToast(patch.archived ? "Account closed." : "Account reopened.", "ok", {
        durationMs: 8000,
        action: {
          label: "Undo",
          run: () => {
            void api.updateAccount(id, { archived: undoArchived }, { undo: false });
          },
        },
      });
    }
    return;
  },
  reorderAccount: async (id, sort) => {
    return withSync(() =>
      runMutation(
        async () => {
          return await jsonReq("/api/accounts", {
            method: "PATCH",
            body: JSON.stringify({ id, sort }),
          });
        },
        { failure: "Failed to reorder account." }
      )
    );
  },
  renameAccountGroup: async (from, to) => {
    const ids = (dataRef.current?.accounts ?? [])
      .filter((a) => !a.archived && a.groupLabel === from)
      .map((a) => a.id);
    if (ids.length === 0) return;
    // Move the whole group in one optimistic paint so the old and new
    // headers never show side by side; the per-account patches below
    // then only confirm what's already on screen, with a single
    // confirming reload at the end. A failure throws after its own
    // error toast (skipping the success toast) and resyncs from the
    // server, so already-renamed accounts keep the new label and a
    // retry picks up the rest.
    const idSet = new Set(ids);
    setData((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        accounts: prev.accounts.map((a) =>
          idSet.has(a.id) ? { ...a, groupLabel: to } : a
        ),
        budgetIndex: undefined,
      };
    });
    try {
      for (const id of ids) {
        await api.updateAccount(id, { groupLabel: to }, { silent: true, skipReload: true });
      }
    } catch (e) {
      await deps.reload().catch(() => {});
      throw e;
    }
    await deps.reload().catch(() => {});
    addToast("Group renamed.", "ok");
  },
  };
  return api;
}