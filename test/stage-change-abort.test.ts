import { describe, expect, it } from "vite-plus/test";
import { stageChange } from "../src/client/transition";

// 画面の切り替えの種類。曲名表示へ移るのが「進む」になるのは、結果から次の曲へ移るときだけ。
// 受付中や受付終了からの中断で曲名表示に戻るのは「戻る」

describe("中断で曲名表示に戻る", () => {
  it("受付中からも受付終了からも、曲名表示に戻るのは戻る", () => {
    // Act
    const changes = [stageChange("betting", "titleShown"), stageChange("locked", "titleShown")];

    // Assert
    expect(changes).toEqual(["stage-back", "stage-back"]);
  });
});
