import { describe, expect, it, vi } from "vitest";
import { downloadTextFile } from "../src/download.js";

describe("downloadTextFile", () => {
  it("downloads the content via a temporary anchor and revokes the object URL", () => {
    const createObjectURL = vi.fn().mockReturnValue("blob:fake");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
    const appended: Node[] = [];
    const realAppendChild = document.body.appendChild.bind(document.body);
    const appendChild = vi
      .spyOn(document.body, "appendChild")
      .mockImplementation((node: Node) => {
        appended.push(node);
        return realAppendChild(node);
      });
    // jsdom can't navigate; cancel the click so it never tries.
    const cancelClick = (e: Event) => e.preventDefault();
    document.addEventListener("click", cancelClick, true);
    try {
      downloadTextFile("Susie-Register.csv", "Date,Payee\n");
    } finally {
      document.removeEventListener("click", cancelClick, true);
      appendChild.mockRestore();
      vi.unstubAllGlobals();
    }
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0]![0] as Blob;
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe("text/csv;charset=utf-8");
    expect(blob.size).toBe("Date,Payee\n".length);

    expect(appended).toHaveLength(1);
    const anchor = appended[0] as HTMLAnchorElement;
    expect(anchor.download).toBe("Susie-Register.csv");
    expect(anchor.getAttribute("href")).toBe("blob:fake");
    expect(anchor.isConnected).toBe(false);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:fake");
  });
});
