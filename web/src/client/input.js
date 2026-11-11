// Keyboard + mouse → per-tick input snapshots for the simulation.
//
// Two ways to play:
//   'locked'  pointer lock: the mouse is captured and moving it turns the view.
//   'drag'    fallback when pointer lock is refused: left-drag turns the view,
//             a left click or a still left hold breaks, right click places.
// start() is called from a click (the pause overlay or the canvas) and picks
// whichever works. Esc returns to 'off' in both modes.
//
// Short clicks and taps that start and end between two ticks are latched so
// they still reach the simulation (MC does the same with KeyMapping.consumeClick).

const SENSITIVITY = 0.0024; // radians per pixel (pointer lock)
const DRAG_SENSITIVITY = 0.005; // radians per pixel (drag-to-look)
const DRAG_THRESHOLD_PX = 5; // movement before a left press counts as a drag
const HOLD_TO_MINE_MS = 150; // a still left press longer than this starts mining
const LOCK_COOLDOWN_MS = 1300; // Chrome refuses re-locking for ~1 s after Esc
const HOTBAR_SIZE = 9;

export class InputController {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.buttons = new Set();
    this.latched = { attack: false, use: false, forward: false, jump: false };
    this.yaw = 0;
    this.pitch = 0;
    this.slot = 0;
    this.mode = 'off'; // 'off' | 'locked' | 'drag'
    this.lastUnlock = -Infinity;
    this.press = null; // left-button state in drag mode
    this.typing = false; // command line or a menu open: game input paused
    this.menuOpen = false; // inventory screen: mouse released without pausing
    this.handlers = {}; // onToggleDebug, onToggleMode, onToggleMute, onToggleBob, onOpenChat(prefix), onActiveChange(active, mode)

    canvas.addEventListener('click', () => {
      if (!this.active) this.start();
    });
    document.addEventListener('pointerlockchange', () => this.onPointerLockChange());
    document.addEventListener('pointerlockerror', () => this.onLockFailed());

    document.addEventListener('mousemove', (e) => this.onMouseMove(e));
    document.addEventListener('mousedown', (e) => this.onMouseDown(e));
    document.addEventListener('mouseup', (e) => this.onMouseUp(e));
    document.addEventListener('contextmenu', (e) => {
      if (this.active) e.preventDefault();
    });
    document.addEventListener('wheel', (e) => {
      if (!this.active) return;
      this.slot = (this.slot + Math.sign(e.deltaY) + HOTBAR_SIZE) % HOTBAR_SIZE;
    }, { passive: true });
    document.addEventListener('keydown', (e) => this.onKeyDown(e));
    document.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.release());
  }

  get active() {
    return this.mode !== 'off';
  }

  get locked() {
    return this.mode === 'locked';
  }

  // ---- starting and stopping ------------------------------------------------

  /** Begin playing. Must be called from a user gesture (click). */
  start() {
    if (this.active) return;
    this.lockPending = true;
    clearTimeout(this.lockTimer);
    // If Chrome neither locks nor reports an error, don't leave the player stuck.
    this.lockTimer = setTimeout(() => this.onLockFailed(), 700);
    const sinceUnlock = performance.now() - this.lastUnlock;
    const request = () => {
      try {
        const result = this.canvas.requestPointerLock();
        if (result && typeof result.catch === 'function') result.catch(() => this.onLockFailed());
      } catch {
        this.onLockFailed();
      }
    };
    if (sinceUnlock < LOCK_COOLDOWN_MS) {
      // Just pressed Esc: wait out Chrome's re-lock cooldown instead of failing.
      clearTimeout(this.lockTimer);
      this.lockTimer = setTimeout(() => {
        this.lockTimer = setTimeout(() => this.onLockFailed(), 700);
        request();
      }, LOCK_COOLDOWN_MS - sinceUnlock);
    } else {
      request();
    }
  }

  /** Release the mouse for a menu without showing the pause screen. */
  openMenu() {
    this.menuOpen = true;
    this.menuReturnMode = this.mode;
    this.setTyping(true);
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
  }

  /**
   * Close the menu. A key press (E) may re-capture the mouse; Esc can't
   * (browsers don't count Esc as a user gesture), so that path shows the
   * click-to-play screen instead.
   */
  closeMenu(resumeWithLock) {
    this.menuOpen = false;
    this.setTyping(false);
    if (this.menuReturnMode !== 'locked') return;
    if (resumeWithLock) {
      this.mode = 'off'; // quietly, so start() can run
      this.start();
    } else {
      this.lastUnlock = performance.now();
      this.setMode('off');
    }
  }

  onPointerLockChange() {
    const locked = document.pointerLockElement === this.canvas;
    if (!locked && this.menuOpen) {
      this.lastUnlock = performance.now();
      return; // we released it ourselves for the menu
    }
    if (locked) {
      clearTimeout(this.lockTimer);
      this.lockPending = false;
      this.setMode('locked');
    } else if (this.mode === 'locked') {
      this.lastUnlock = performance.now();
      this.setMode('off'); // Esc (or the browser) released the mouse
    }
  }

  onLockFailed() {
    if (!this.lockPending) return;
    clearTimeout(this.lockTimer);
    this.lockPending = false;
    if (document.pointerLockElement === this.canvas) return;
    this.setMode('drag');
  }

  stop() {
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.setMode('off');
  }

  setMode(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    this.release();
    this.canvas.style.cursor = mode === 'drag' ? 'grab' : '';
    this.handlers.onActiveChange?.(this.active, mode);
  }

  /** Pause game input while the command line has focus. */
  setTyping(typing) {
    this.typing = typing;
    this.release();
    this.latched = { attack: false, use: false, forward: false, jump: false };
  }

  release() {
    this.keys.clear();
    this.buttons.clear();
    if (this.press) clearTimeout(this.press.timer);
    this.press = null;
  }

  // ---- mouse ----------------------------------------------------------------------

  turn(dx, dy, sensitivity) {
    this.yaw -= dx * sensitivity;
    this.pitch = Math.max(-Math.PI / 2 + 0.001, Math.min(Math.PI / 2 - 0.001, this.pitch - dy * sensitivity));
  }

  onMouseMove(e) {
    if (this.typing) return;
    if (this.mode === 'locked') {
      this.turn(e.movementX, e.movementY, SENSITIVITY);
    } else if (this.mode === 'drag' && this.press) {
      const p = this.press;
      if (!p.dragging && Math.hypot(e.clientX - p.x, e.clientY - p.y) > DRAG_THRESHOLD_PX) {
        p.dragging = true;
        clearTimeout(p.timer);
        this.buttons.delete(0); // a drag is for looking, not mining
        this.canvas.style.cursor = 'grabbing';
      }
      if (p.dragging) {
        this.turn(e.clientX - p.lastX, e.clientY - p.lastY, DRAG_SENSITIVITY);
      }
      p.lastX = e.clientX;
      p.lastY = e.clientY;
    }
  }

  onMouseDown(e) {
    if (!this.active || this.typing || e.target !== this.canvas) return;
    if (e.button === 2) {
      this.buttons.add(2);
      this.latched.use = true;
      return;
    }
    if (e.button !== 0) return;
    if (this.mode === 'locked') {
      this.buttons.add(0);
      this.latched.attack = true;
      return;
    }
    // Drag mode: wait to see whether this press is a click, a hold or a drag.
    const press = { x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY, dragging: false, holding: false };
    press.timer = setTimeout(() => {
      if (this.press !== press || press.dragging) return;
      press.holding = true;
      this.buttons.add(0);
      this.latched.attack = true;
    }, HOLD_TO_MINE_MS);
    this.press = press;
  }

  onMouseUp(e) {
    this.buttons.delete(e.button);
    if (e.button !== 0 || !this.press) return;
    const p = this.press;
    clearTimeout(p.timer);
    if (!p.dragging && !p.holding) this.latched.attack = true; // quick click
    this.press = null;
    if (this.mode === 'drag') this.canvas.style.cursor = 'grab';
  }

  // ---- keyboard -----------------------------------------------------------------

  onKeyDown(e) {
    if (this.menuOpen) {
      if ((e.code === 'Escape' || e.code === 'KeyE') && !e.repeat) {
        e.preventDefault();
        this.handlers.onCloseMenu?.(e.code === 'KeyE');
      } else if (e.code.startsWith('Digit')) {
        const n = Number(e.code.slice(5));
        if (n >= 1 && n <= HOTBAR_SIZE) this.handlers.onMenuNumber?.(n - 1);
      }
      return;
    }
    if (!this.active || this.typing) return;
    if (e.code === 'KeyE' && !e.repeat) {
      e.preventDefault();
      this.handlers.onOpenInventory?.();
      return;
    }
    if (e.code === 'KeyQ' && !e.repeat) {
      this.handlers.onDrop?.(e.ctrlKey || e.metaKey);
      return;
    }
    if ((e.code === 'KeyT' || e.code === 'Slash') && !e.repeat) {
      e.preventDefault(); // don't type the opening key into the field
      this.handlers.onOpenChat?.(e.code === 'Slash' ? '/' : '');
      return;
    }
    if (e.code === 'Escape' && this.mode === 'drag') {
      this.stop();
      return;
    }
    if (e.code === 'F5') {
      e.preventDefault(); // F5 would reload the page
      if (!e.repeat) this.handlers.onTogglePerspective?.();
      return;
    }
    if (e.code === 'F3') {
      e.preventDefault();
      this.handlers.onToggleDebug?.();
      return;
    }
    if (e.code === 'KeyG' && !e.repeat) this.handlers.onToggleMode?.();
    if (e.code === 'KeyM' && !e.repeat) this.handlers.onToggleMute?.();
    if (e.code === 'KeyB' && !e.repeat) this.handlers.onToggleBob?.();
    if (e.code.startsWith('Digit')) {
      const n = Number(e.code.slice(5));
      if (n >= 1 && n <= HOTBAR_SIZE) this.slot = n - 1;
    }
    if (['Space', 'Tab', 'ControlLeft'].includes(e.code)) e.preventDefault();
    if (!this.keys.has(e.code)) {
      if (e.code === 'KeyW') this.latched.forward = true;
      if (e.code === 'Space') this.latched.jump = true;
    }
    this.keys.add(e.code);
  }

  /** Input for the next simulation tick. Clears latched presses. */
  sample() {
    const k = (code) => this.keys.has(code);
    const forward = k('KeyW') || this.latched.forward ? 1 : 0;
    const input = {
      forward: forward - (k('KeyS') ? 1 : 0),
      strafe: (k('KeyD') ? 1 : 0) - (k('KeyA') ? 1 : 0),
      jump: k('Space') || this.latched.jump,
      sneak: k('ShiftLeft') || k('ShiftRight'),
      sprint: k('ControlLeft') || k('ControlRight'),
      attack: this.buttons.has(0) || this.latched.attack,
      use: this.buttons.has(2) || this.latched.use,
      yaw: this.yaw,
      pitch: this.pitch,
      slot: this.slot,
    };
    this.latched = { attack: false, use: false, forward: false, jump: false };
    return input;
  }
}
