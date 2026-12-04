import { withModelTests } from "@xstate/test/vitest";
import { it as vitestIt } from "vite-plus/test";
import { createMachine, type EventFrom, type SnapshotFrom } from "xstate";
import * as fc from "fast-check";
import type { TestSut } from "@xstate/test";

// XState v6 と @xstate/test のモデルテストが、vp test（Vitest 5）の上で動くことだけを確かめる最小の例。
// ゲームのモデルを書いたら消してよい
const it = withModelTests(vitestIt);

const toggle = createMachine({
  initial: "off",
  states: {
    off: { on: { TOGGLE: { target: "on" } } },
    on: { on: { TOGGLE: { target: "off" } } },
  },
});

const sut: TestSut<SnapshotFrom<typeof toggle>, EventFrom<typeof toggle>> = {
  create: () => {
    let on = false;
    return {
      send: () => {
        on = !on;
      },
      read: () => (on ? "on" : "off"),
    };
  },
  projectModel: (snapshot) => snapshot.value,
};

it.model("スイッチの実装がモデルどおりに動く", toggle, { events: { TOGGLE: fc.constant({}) }, sut, failures: false });
it.paths("スイッチの全部の道を通す", toggle, {
  pathGenerator: "simple",
  events: { TOGGLE: fc.constant({}) },
  sut,
  failures: false,
});
