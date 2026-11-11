// Command line UI (T opens it empty, / opens it with "/" typed — MC
// Options.keyChat / keyCommand). Lines starting with / run as commands in the
// simulation; anything else is shown as a chat line (multiplayer later).
// Messages fade after 10 s while the bar is closed.

const VISIBLE_MS = 10000;
const MAX_LINES = 50;
const SHOWN_CLOSED = 6;
const SHOWN_OPEN = 12;

export class Chat {
  constructor({ sim, playerId, input }) {
    this.sim = sim;
    this.playerId = playerId;
    this.input = input;
    this.box = document.getElementById('chat');
    this.logEl = document.getElementById('chat-log');
    this.field = document.getElementById('chat-input');
    this.lines = []; // {text, kind, time}
    this.history = [];
    this.historyPos = 0;
    this.isOpen = false;

    this.field.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        this.submit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.close();
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        this.browseHistory(e.key === 'ArrowUp' ? -1 : 1);
      }
    });
    this.field.addEventListener('blur', () => {
      // Clicking outside the field closes it (keeps the game from staying frozen).
      if (this.isOpen) setTimeout(() => document.activeElement !== this.field && this.close(), 0);
    });
  }

  open(prefix = '') {
    if (this.isOpen) return;
    this.isOpen = true;
    this.input.setTyping(true);
    this.field.hidden = false;
    this.field.value = prefix;
    this.historyPos = this.history.length;
    this.field.focus();
    this.field.setSelectionRange(prefix.length, prefix.length);
    this.render();
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.field.blur();
    this.field.hidden = true;
    this.input.setTyping(false);
    this.render();
  }

  submit() {
    const text = this.field.value.trim();
    if (text) {
      if (this.history.at(-1) !== text) this.history.push(text);
      if (text.startsWith('/')) {
        this.log(text, 'echo');
        // Offline commands answer at once; networked ones return a promise.
        Promise.resolve(this.sim.runCommand(this.playerId, text)).then((result) => {
          for (const line of result.message.split('\n')) this.log(line, result.ok ? 'ok' : 'error');
        });
      } else if (this.sim.sendChat) {
        this.sim.sendChat(text); // the host echoes it back to everyone
      } else {
        this.log(`<${this.sim.players.get(this.playerId)?.name ?? this.playerId}> ${text}`, 'chat');
      }
    }
    this.close();
  }

  browseHistory(dir) {
    if (!this.history.length) return;
    this.historyPos = Math.max(0, Math.min(this.history.length, this.historyPos + dir));
    this.field.value = this.history[this.historyPos] ?? '';
  }

  log(text, kind = 'ok') {
    this.lines.push({ text, kind, time: performance.now() });
    if (this.lines.length > MAX_LINES) this.lines.shift();
    this.render();
  }

  render() {
    const now = performance.now();
    const shown = this.isOpen
      ? this.lines.slice(-SHOWN_OPEN)
      : this.lines.slice(-SHOWN_CLOSED).filter((l) => now - l.time < VISIBLE_MS);
    this.logEl.replaceChildren(...shown.map((l) => {
      const div = document.createElement('div');
      div.className = `line ${l.kind}`;
      div.textContent = l.text;
      return div;
    }));
    this.box.classList.toggle('open', this.isOpen);
  }

  /** Call every frame so old lines fade out. */
  update() {
    if (!this.isOpen && this.lines.length) {
      const visible = this.logEl.childElementCount;
      const now = performance.now();
      const shouldBe = this.lines.slice(-SHOWN_CLOSED).filter((l) => now - l.time < VISIBLE_MS).length;
      if (visible !== shouldBe) this.render();
    }
  }
}
