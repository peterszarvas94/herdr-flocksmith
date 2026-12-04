import { div } from "gpui-kit";
import { Input } from "gpui-base";

const CONTEXT = "FlocksmithPromptInput";
const PASTE = "flocksmith.prompt.paste";

export function bindPromptPaste(cx) {
  // Herdr binds these chords to terminal paste before raw key handlers run.
  cx.bind_keys(["ctrl-shift-v", "shift-insert"].map((keystroke) => ({
    keystroke, action: PASTE, context: CONTEXT,
  })));
}

export function promptInput(input, t, border, busy) {
  return div().key_context(CONTEXT).on_action(PASTE, (_e, cx) => {
    cx.stop_propagation();
    if (busy) return;
    const text = cx.read_from_clipboard();
    if (text) {
      input.replace(text.replace(/\r\n?|\n/g, " "));
      cx.notify();
    }
  }).child(Input.new(input).h(36).px(10).rounded(9).border_1().border_color(border)
    .bg(t.background).text_size(12.8).text_color(t.foreground));
}
