import { createMemoryHistory, createRouter, isNotFound } from "@tanstack/react-router";
import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";
import { RoomCodeParamSchema } from "../../src/client/room-url";
import { routeTree } from "../../src/routeTree.gen";

/** 本物の経路の表で、`url` を開いたときにいちばん深く当たった経路。loader は流さない。 */
function leafAt(url: string) {
  const history = createMemoryHistory({ initialEntries: [url] });
  const router = createRouter({ routeTree, history });
  const { pathname, search } = router.parseLocation(history.location);
  return router.matchRoutes(pathname, search).at(-1)!;
}

describe("/room/$code の経路", () => {
  it("4桁の部屋番号はそのまま params の code になる", () => {
    // Act
    const leaf = leafAt("/room/0042");

    // Assert
    expect(leaf.routeId).toBe("/room/$code");
    expect(leaf.params).toEqual({ code: "0042" });
    expect(leaf.paramsError).toBeUndefined();
  });

  it("4桁の数字でない部屋番号は、ルームの経路の「見つかりません」で止まる", async () => {
    for (const code of ["12ab", "12345", "123", "%E3%81%82"]) {
      // Arrange
      const history = createMemoryHistory({ initialEntries: [`/room/${code}`] });
      const router = createRouter({ routeTree, history });

      // Act
      await router.load();

      // Assert
      const leaf = router.state.matches.at(-1)!;
      expect(leaf.routeId, code).toBe("/room/$code");
      expect(leaf.status, code).toBe("notFound");
      expect(isNotFound(leaf.error), code).toBe(true);
    }
  });

  it("?perf=1 のときだけ search の perf が 1 になる", () => {
    // Act
    const on = leafAt("/room/1234?perf=1");
    const off = leafAt("/room/1234");

    // Assert
    expect(on.search).toEqual({ perf: 1 });
    expect(off.search).toEqual({});
  });

  it("perf のほかの値や崩れた値は捨て、経路をエラーにしない", () => {
    for (const query of ["perf=0", "perf=true", "perf=abc", "perf=%7B", "perf=1&perf=1", "perf=%221%22"]) {
      // Act
      const leaf = leafAt(`/room/1234?${query}`);

      // Assert
      expect(leaf.search, query).toEqual({});
      expect(leaf.searchError, query).toBeUndefined();
    }
  });

  it("確かめた部屋番号から、ルームの URL を組み立てる", () => {
    // Arrange
    const router = createRouter({ routeTree, history: createMemoryHistory() });
    const code = v.parse(RoomCodeParamSchema, "0042");

    // Act
    const plain = router.buildLocation({ to: "/room/$code", params: { code } });
    const perf = router.buildLocation({ to: "/room/$code", params: { code }, search: { perf: 1 } });

    // Assert
    expect(plain.href).toBe("/room/0042");
    expect(perf.href).toBe("/room/0042?perf=1");
  });
});
