export const SENT: unique symbol = Symbol("sent");

/** 待つあいだに並んだ送信は、前が SENT を返していたら流さない。 */
export function sendOnce<State>(
  send: (previous: State, form: FormData) => Promise<State | typeof SENT>,
): (previous: State | typeof SENT, form: FormData) => Promise<State | typeof SENT> {
  return async (previous, form) => (previous === SENT ? SENT : send(previous, form));
}
