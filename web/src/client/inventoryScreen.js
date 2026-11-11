// Inventory screen (E). A DOM overlay; every click becomes an action that the
// simulation applies (core/inventoryActions.js), so the screen holds no game
// state of its own. Layout: optional creative palette, 27 main slots, hotbar.
import { ITEMS } from '../core/items.js';
import { HOTBAR_SIZE, INVENTORY_SIZE } from '../core/inventory.js';

const label = (name) => name.replace(/_/g, ' ');

export class InventoryScreen {
  constructor({ sim, playerId, icons, input }) {
    this.sim = sim;
    this.playerId = playerId;
    this.icons = icons;
    this.input = input;
    this.isOpen = false;
    this.hovered = -1;
    this.key = '';
    this.root = document.getElementById('inventory');
    this.panel = this.root.querySelector('.inv-panel');
    this.paletteEl = document.getElementById('inv-palette');
    this.paletteWrap = document.getElementById('inv-creative');
    this.mainEl = document.getElementById('inv-main');
    this.hotbarEl = document.getElementById('inv-hotbar');
    this.cursorEl = document.getElementById('inv-cursor');
    this.tipEl = document.getElementById('inv-tooltip');
    this.slotEls = [];

    const makeSlot = (parent, index) => {
      const el = document.createElement('div');
      el.className = 'inv-slot';
      el.dataset.slot = index;
      parent.appendChild(el);
      this.slotEls[index] = el;
    };
    for (let i = HOTBAR_SIZE; i < INVENTORY_SIZE; i++) makeSlot(this.mainEl, i);
    for (let i = 0; i < HOTBAR_SIZE; i++) makeSlot(this.hotbarEl, i);

    for (const name of Object.keys(ITEMS)) {
      const el = document.createElement('div');
      el.className = 'inv-slot palette';
      el.dataset.item = name;
      el.appendChild(this.iconEl(name));
      this.paletteEl.appendChild(el);
    }
    const trash = document.createElement('div');
    trash.className = 'inv-slot trash';
    trash.dataset.trash = '1';
    trash.textContent = '✕';
    trash.title = 'Delete held stack';
    this.paletteEl.appendChild(trash);

    this.root.addEventListener('mousedown', (e) => this.onMouseDown(e));
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
    this.root.addEventListener('mousemove', (e) => this.onMouseMove(e));
  }

  act(action) {
    this.sim.inventoryAction(this.playerId, action);
    this.render();
  }

  iconEl(name) {
    const src = this.icons.get(name);
    const c = document.createElement('canvas');
    c.width = src.width;
    c.height = src.height;
    c.getContext('2d').drawImage(src, 0, 0);
    c.className = 'icon';
    return c;
  }

  get player() {
    return this.sim.players.get(this.playerId);
  }

  open() {
    const p = this.player;
    if (this.isOpen || !p || p.dead) return;
    this.isOpen = true;
    this.input.openMenu();
    this.root.hidden = false;
    this.key = '';
    this.render();
  }

  /** @param resumeWithLock true when closed with E (a key press can re-capture the mouse). */
  close(resumeWithLock = true) {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.act({ type: 'close' });
    this.root.hidden = true;
    this.tipEl.hidden = true;
    this.input.closeMenu(resumeWithLock);
  }

  /** Number key while hovering a slot: swap with that hotbar slot. */
  swapHovered(hotbarIndex) {
    if (this.hovered >= 0) this.act({ type: 'swap', slot: this.hovered, hotbar: hotbarIndex });
  }

  onMouseDown(e) {
    e.preventDefault();
    const button = e.button === 2 ? 1 : 0;
    const target = e.target.closest('.inv-slot');
    if (!target) {
      // Outside the panel throws the held stack; empty panel space does nothing.
      if (!this.panel.contains(e.target)) this.act({ type: 'clickOutside', button });
      return;
    }
    if (target.dataset.trash) this.act({ type: 'creativeTrash' });
    else if (target.dataset.item) this.act({ type: 'creativeTake', item: target.dataset.item, button });
    else this.act({ type: 'click', slot: Number(target.dataset.slot), button, shift: e.shiftKey });
  }

  onMouseMove(e) {
    this.cursorEl.style.transform = `translate(${e.clientX - 18}px, ${e.clientY - 18}px)`;
    const target = e.target.closest('.inv-slot');
    this.hovered = target?.dataset.slot !== undefined ? Number(target.dataset.slot) : -1;
    const name = target?.dataset.item ?? (this.hovered >= 0 ? this.player?.inventory[this.hovered]?.item : null);
    if (name && !this.player?.cursor) {
      this.tipEl.textContent = label(name);
      this.tipEl.style.transform = `translate(${e.clientX + 14}px, ${e.clientY - 10}px)`;
      this.tipEl.hidden = false;
    } else this.tipEl.hidden = true;
  }

  fill(el, stack) {
    el.replaceChildren();
    if (!stack) return;
    el.appendChild(this.iconEl(stack.item));
    if (stack.count > 1) {
      const n = document.createElement('span');
      n.className = 'count';
      n.textContent = stack.count;
      el.appendChild(n);
    }
  }

  /** Redraw when the inventory, cursor or mode changed. Cheap to call every frame. */
  render() {
    const p = this.player;
    if (!this.isOpen || !p) return;
    if (p.dead) {
      this.close(false);
      return;
    }
    const key = JSON.stringify([p.inventory, p.cursor, p.mode, p.slot]);
    if (key === this.key) return;
    this.key = key;
    for (let i = 0; i < INVENTORY_SIZE; i++) {
      this.fill(this.slotEls[i], p.inventory[i]);
      this.slotEls[i].classList.toggle('selected', i === p.slot);
    }
    this.fill(this.cursorEl, p.cursor);
    this.paletteWrap.hidden = p.mode !== 'creative';
  }
}
