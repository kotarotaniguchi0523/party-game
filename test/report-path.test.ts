import { describe, expect, it } from "vite-plus/test";
import { reportPath } from "../src/shared/report";

describe("知らせに載せる道のり（reportPath）", () => {
  it.for([
    { input: "/room/0421", path: "/room/0421" },
    { input: "/room/0421?code=secret#name", path: "/room/0421" },
    { input: "https://party.example/new?x=1", path: "/new" },
    { input: "HTTPS://Party.Example/new#top", path: "/new" },
    { input: "/go/https://other.example/x", path: "/go/https://other.example/x" },
    { input: "/room/0421#name", path: "/room/0421" },
    { input: "mailto:someone@example.com", path: "/" },
    { input: "", path: "/" },
    { input: "room", path: "/" },
  ])("$input は $path", ({ input, path }) => {
    // Act
    const result = reportPath(input);

    // Assert
    expect(result).toBe(path);
  });

  it("長い道のりは 200 文字で切る", () => {
    // Arrange
    const long = `/${"a".repeat(300)}`;

    // Act
    const result = reportPath(long);

    // Assert
    expect(result).toHaveLength(200);
  });
});
