import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyText } from '../src/ui/clipboard';
import { inviteCopyLabel, lobbyRoomCodeChip } from '../src/ui/lobby';
import { Menu } from '../src/ui/menu';
import { DEFAULT_SETTINGS } from '../src/settings';

const origNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const origDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
const origAddEventListener = Object.getOwnPropertyDescriptor(globalThis, 'addEventListener');

function restoreGlobals(): void {
  if (origNavigator) Object.defineProperty(globalThis, 'navigator', origNavigator);
  else delete (globalThis as Record<string, unknown>)['navigator'];
  if (origDocument) Object.defineProperty(globalThis, 'document', origDocument);
  else delete (globalThis as Record<string, unknown>)['document'];
  if (origAddEventListener) Object.defineProperty(globalThis, 'addEventListener', origAddEventListener);
  else delete (globalThis as Record<string, unknown>)['addEventListener'];
}

afterEach(() => {
  restoreGlobals();
  vi.restoreAllMocks();
});

class MiniEl {
  className = '';
  innerHTML = '';
  textContent = '';
  id = '';
  hidden = false;
  type = '';
  readOnly = false;
  value = '';
  focused = false;
  selected = false;
  readonly dataset: Record<string, string> = {};
  readonly style: Record<string, string> & { setProperty(name: string, value: string): void } = Object.assign(Object.create(null) as Record<string, string>, {
    setProperty(this: Record<string, string>, name: string, value: string) {
      this[name] = value;
    },
  });
  readonly children: MiniEl[] = [];
  readonly #attrs = new Map<string, string>();
  readonly #listeners = new Map<string, ((e: unknown) => void)[]>();
  parent: MiniEl | null = null;
  readonly classList = {
    add: (...names: string[]) => {
      const set = new Set(this.className.split(/\s+/).filter(Boolean));
      for (const n of names) set.add(n);
      this.className = [...set].join(' ');
    },
    remove: (...names: string[]) => {
      this.className = this.className.split(/\s+/).filter((n) => n && !names.includes(n)).join(' ');
    },
    toggle: (name: string, force?: boolean) => {
      const want = force ?? !this.classList.contains(name);
      if (want) this.classList.add(name);
      else this.classList.remove(name);
      return want;
    },
    contains: (name: string) => this.className.split(/\s+/).includes(name),
  };

  constructor(readonly tagName: string) {}

  append(...nodes: MiniEl[]): void {
    for (const n of nodes) {
      n.parent = this;
      this.children.push(n);
    }
  }

  replaceChildren(...nodes: MiniEl[]): void {
    this.children.length = 0;
    this.append(...nodes);
  }

  remove(): void {
    if (!this.parent) return;
    const i = this.parent.children.indexOf(this);
    if (i >= 0) this.parent.children.splice(i, 1);
    this.parent = null;
  }

  setAttribute(name: string, value: string): void {
    this.#attrs.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.#attrs.get(name) ?? null;
  }

  addEventListener(type: string, fn: (e: unknown) => void): void {
    const list = this.#listeners.get(type) ?? [];
    list.push(fn);
    this.#listeners.set(type, list);
  }

  click(): void {
    for (const fn of this.#listeners.get('click') ?? []) fn({});
  }

  focus(): void {
    this.focused = true;
  }

  select(): void {
    this.selected = true;
  }

  setSelectionRange(): void {}

  contains(node: unknown): boolean {
    if (node === this) return true;
    return this.children.some((c) => c.contains(node));
  }

  findAll(pred: (el: MiniEl) => boolean): MiniEl[] {
    const out: MiniEl[] = [];
    if (pred(this)) out.push(this);
    for (const c of this.children) out.push(...c.findAll(pred));
    return out;
  }

  querySelector(selector: string): MiniEl | null {
    if (selector === 'button') return this.findAll((e) => e.tagName === 'button')[0] ?? null;
    if (selector.startsWith('.')) {
      const cls = selector.slice(1).split(/[\s.:]/)[0]!;
      return this.findAll((e) => e.classList.contains(cls))[0] ?? null;
    }
    return null;
  }

  querySelectorAll(): MiniEl[] {
    return [];
  }
}

function installMiniDom(execCommandResult: boolean) {
  const head = new MiniEl('head');
  const body = new MiniEl('body');
  const documentElement = new MiniEl('html');
  const execCommand = vi.fn(() => execCommandResult);
  const doc = {
    head,
    body,
    documentElement,
    activeElement: body,
    getElementById: (id: string) => head.findAll((e) => e.id === id)[0] ?? null,
    createElement: (tag: string) => new MiniEl(tag.toLowerCase()),
    addEventListener: () => {},
    execCommand,
  };
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'addEventListener', { value: () => {}, configurable: true, writable: true });
  return { doc, body, execCommand };
}

describe('copyText clipboard fallback', () => {
  it('uses navigator.clipboard.writeText when available and succeeds', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText } }, configurable: true, writable: true });
    installMiniDom(false);

    expect(await copyText('http://192.168.1.50:8080/?lobby=K7P4XM')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('http://192.168.1.50:8080/?lobby=K7P4XM');
  });

  it('falls back to selecting the input and execCommand("copy") when clipboard.writeText rejects (non-HTTPS/LAN)', async () => {
    const writeText = vi.fn(async () => {
      throw new Error('NotAllowedError');
    });
    Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText } }, configurable: true, writable: true });
    const { execCommand } = installMiniDom(true);
    const input = new MiniEl('input');
    input.value = 'http://192.168.1.50:8080/?lobby=K7P4XM';

    expect(await copyText(input.value, input as unknown as HTMLInputElement)).toBe(true);
    expect(input.focused).toBe(true);
    expect(input.selected).toBe(true);
    expect(execCommand).toHaveBeenCalledWith('copy');
  });

  it('returns false and leaves the source input selected when both clipboard and execCommand fail', async () => {
    const writeText = vi.fn(async () => {
      throw new Error('NotAllowedError');
    });
    Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText } }, configurable: true, writable: true });
    const { execCommand } = installMiniDom(false);
    const input = new MiniEl('input');
    input.value = 'http://192.168.1.50:8080/?lobby=K7P4XM';

    expect(await copyText(input.value, input as unknown as HTMLInputElement)).toBe(false);
    expect(input.focused).toBe(true);
    expect(input.selected).toBe(true);
    expect(execCommand).toHaveBeenCalledWith('copy');
  });

  it('creates and removes a temporary textarea when no source input is provided', async () => {
    Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });
    const { body, execCommand } = installMiniDom(true);

    expect(await copyText('http://lan/?lobby=ABCD23')).toBe(true);
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(body.children).toHaveLength(0);
  });
});

describe('private lobby header room code and invite copy label', () => {
  it('renders the room code chip in private online lobbies and omits it elsewhere', () => {
    const chip = lobbyRoomCodeChip({ private: true, roomCode: 'K7P4XM', offline: false });
    expect(chip).toContain('K7P4XM');
    expect(chip).toContain('room-code');
    expect(lobbyRoomCodeChip({ private: false, roomCode: 'K7P4XM', offline: false })).toBe('');
    expect(lobbyRoomCodeChip({ private: true, roomCode: 'K7P4XM', offline: true })).toBe('');
    expect(lobbyRoomCodeChip({ private: true, roomCode: null, offline: false })).toBe('');
  });

  it('only shows Copied when copy succeeded, and Select to copy when fallback failed', () => {
    expect(inviteCopyLabel('idle', false)).toBe('Copy');
    expect(inviteCopyLabel('copied', true)).toBe('Copied');
    expect(inviteCopyLabel('select', true)).toBe('Select to copy');
    expect(inviteCopyLabel('copied', false)).toBe('Copy');
  });
});

describe('in-match Pause menu Copy invite link', () => {
  const callbacks = {
    practiceRange: () => {},
    battleRoyale: () => {},
    botMatch: () => {},
    playOnline: () => {},
    refreshLobby: async () => null,
    cancelJoin: () => {},
    resume: () => {},
    leave: () => {},
    quit: () => {},
    changeSettings: () => {},
    captureKey: async () => null,
  };

  it('shows Copy invite link only when an online invite link is set and handles copy success and failure', async () => {
    const { body } = installMiniDom(false);
    Object.defineProperty(globalThis, 'navigator', {
      value: { clipboard: { writeText: vi.fn(async () => {}) } },
      configurable: true,
      writable: true,
    });

    const menu = new Menu(DEFAULT_SETTINGS, callbacks, { lobby: null, version: 'test' });
    menu.show('pause');
    expect(body.findAll((e) => e.dataset['act'] === 'copy-invite')).toHaveLength(0);

    menu.invite = 'http://192.168.1.50:8080/?lobby=K7P4XM';
    menu.show('pause');
    const copyBtn = body.findAll((e) => e.dataset['act'] === 'copy-invite')[0];
    expect(copyBtn).toBeDefined();
    expect(copyBtn?.textContent).toBe('Copy invite link');

    copyBtn!.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(copyBtn!.textContent).toBe('Copied');

    // Now test failure fallback: reveals the link input selected and updates label to "Select to copy".
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        clipboard: {
          writeText: vi.fn(async () => {
            throw new Error('denied');
          }),
        },
      },
      configurable: true,
      writable: true,
    });
    copyBtn!.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(copyBtn!.textContent).toBe('Select to copy');
    const linkInput = body.findAll((e) => e.classList.contains('ds-pause-link'))[0];
    expect(linkInput?.hidden).toBe(false);
    expect(linkInput?.selected).toBe(true);
    expect(linkInput?.value).toBe('http://192.168.1.50:8080/?lobby=K7P4XM');
  });
});
