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

  it.for(["12ab", "12345", "123", "%E3%81%82"])(
    "4桁の数字でない部屋番号は、ルームの経路の「見つかりません」で止まる: %s",
    async (code) => {
      // Arrange
      const history = createMemoryHistory({ initialEntries: [`/room/${code}`] });
      const router = createRouter({ routeTree, history });

      // Act
      await router.load();

      // Assert
      const leaf = router.state.matches.at(-1)!;

      expect(leaf.routeId).toBe("/room/$code");
      expect(leaf.status).toBe("notFound");
      expect(isNotFound(leaf.error)).toBe(true);
    },
  );

  it.for([
    { url: "/room/1234?perf=1", search: { perf: 1 } },
    { url: "/room/1234", search: {} },
  ])("?perf=1 のときだけ search の perf が 1 になる: $url", ({ url, search }) => {
    // Act
    const leaf = leafAt(url);

    // Assert
    expect(leaf.search).toEqual(search);
  });

  it.for(["perf=0", "perf=true", "perf=abc", "perf=%7B", "perf=1&perf=1", "perf=%221%22"])(
    "perf のほかの値や崩れた値は捨て、経路をエラーにしない: ?%s",
    (query) => {
      // Act
      const leaf = leafAt(`/room/1234?${query}`);

      // Assert
      expect(leaf.search).toEqual({});
      expect(leaf.searchError).toBeUndefined();
    },
  );

  it.for([
    { search: undefined, href: "/room/0042" },
    { search: { perf: 1 } as const, href: "/room/0042?perf=1" },
  ])("確かめた部屋番号から、ルームの URL を組み立てる: $href", ({ search, href }) => {
    // Arrange
    const router = createRouter({ routeTree, history: createMemoryHistory() });
    const code = v.parse(RoomCodeParamSchema, "0042");

    // Act
    const location = router.buildLocation({ to: "/room/$code", params: { code }, search });

    // Assert
    expect(location.href).toBe(href);
  });
});
