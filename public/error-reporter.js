// ブラウザで起きたエラーを /api/client-errors に送り、Workers Logs で見られるようにする。
// 無料枠を食い潰さないよう、1 ページ表示につき最大 5 件まで。
(() => {
  let remaining = 5;
  const send = (report) => {
    if (remaining-- <= 0) return;
    try {
      const body = JSON.stringify({ ...report, url: location.pathname });
      fetch("/api/client-errors", {
        method: "POST",
        body,
        keepalive: true,
        headers: { "content-type": "application/json" },
      }).catch(() => {});
    } catch {
      // 報告の失敗でゲームを止めない
    }
  };
  addEventListener("error", (event) => {
    send({ message: event.message, stack: event.error && event.error.stack, line: event.lineno, column: event.colno });
  });
  addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    send({ message: String((reason && reason.message) || reason), stack: reason && reason.stack });
  });
})();
