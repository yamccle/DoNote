/**
 * [INPUT]: 供 esbuild 别名替换 "obsidian" 模块，接收 DoNote 浏览器宿主回调（通知、数学公式、代码高亮、图标与虚拟 Vault）。
 * [OUTPUT]: 导出 MindBraid 上游源码所需的轻量浏览器等价实现（Plugin、ItemView、Scope、TFile、Notice、MarkdownRenderer、renderMath、setIcon 等）。
 * [POS]: MindBraid 离线引擎打包适配层的最底层宿主桩，零外部依赖且零 innerHTML。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */

export interface ShimRuntimeBridge {
  onNotify?: (message: string) => void;
  renderMath?: (latex: string, display: boolean, container: HTMLElement) => boolean;
  renderCodeBlock?: (code: string, language: string | undefined, container: HTMLElement) => boolean;
}

const activeBridges = new Set<ShimRuntimeBridge>();

// Obsidian 全局窗口别名（MindBraid 定时器与焦点同步依赖 window.activeWindow）
if (typeof window !== 'undefined') {
  const g = window as unknown as Record<string, unknown>;
  if (!g.activeWindow) g.activeWindow = window;
  if (!g.activeDocument && typeof document !== 'undefined') g.activeDocument = document;
}

export function registerShimBridge(bridge: ShimRuntimeBridge): () => void {
  activeBridges.add(bridge);
  return () => {
    activeBridges.delete(bridge);
  };
}

function latestBridge(): ShimRuntimeBridge | undefined {
  let last: ShimRuntimeBridge | undefined;
  for (const b of activeBridges) last = b;
  return last;
}

// ── 轻量 DOM 辅助（仅为 MindBraid 宿主容器挂载必要方法，不污染无关元素） ──
export function enhanceObsidianElement<T extends HTMLElement>(el: T): T {
  const anyEl = el as unknown as Record<string, unknown>;
  if (typeof anyEl.empty !== 'function') {
    anyEl.empty = function (this: HTMLElement) {
      this.replaceChildren();
    };
  }
  if (typeof anyEl.addClass !== 'function') {
    anyEl.addClass = function (this: HTMLElement, ...classes: string[]) {
      for (const c of classes) if (c) this.classList.add(...c.split(/\s+/).filter(Boolean));
    };
  }
  if (typeof anyEl.removeClass !== 'function') {
    anyEl.removeClass = function (this: HTMLElement, ...classes: string[]) {
      for (const c of classes) if (c) this.classList.remove(...c.split(/\s+/).filter(Boolean));
    };
  }
  if (typeof anyEl.toggleClass !== 'function') {
    anyEl.toggleClass = function (this: HTMLElement, cls: string, on?: boolean) {
      if (cls) this.classList.toggle(cls, on);
    };
  }
  if (typeof anyEl.setText !== 'function') {
    anyEl.setText = function (this: HTMLElement, text: string) {
      this.textContent = text;
    };
  }
  if (typeof anyEl.createEl !== 'function') {
    anyEl.createEl = function (
      this: HTMLElement,
      tag: string,
      opts?: string | { cls?: string | string[]; text?: string; attr?: Record<string, string>; type?: string }
    ): HTMLElement {
      const child = enhanceObsidianElement(this.ownerDocument.createElement(tag));
      if (typeof opts === 'string') {
        child.className = opts;
      } else if (opts) {
        if (opts.cls) {
          const list = Array.isArray(opts.cls) ? opts.cls : opts.cls.split(/\s+/);
          for (const c of list) if (c) child.classList.add(c);
        }
        if (opts.text !== undefined) child.textContent = opts.text;
        if (opts.type && 'type' in child) (child as HTMLInputElement).type = opts.type;
        if (opts.attr) {
          for (const [k, v] of Object.entries(opts.attr)) child.setAttribute(k, String(v));
        }
      }
      this.append(child);
      return child;
    };
  }
  if (typeof anyEl.createDiv !== 'function') {
    anyEl.createDiv = function (this: HTMLElement, opts?: unknown): HTMLElement {
      return (this as unknown as { createEl: (t: string, o?: unknown) => HTMLElement }).createEl('div', opts);
    };
  }
  if (typeof anyEl.createSpan !== 'function') {
    anyEl.createSpan = function (this: HTMLElement, opts?: unknown): HTMLElement {
      return (this as unknown as { createEl: (t: string, o?: unknown) => HTMLElement }).createEl('span', opts);
    };
  }
  return el;
}

export function normalizePath(raw: string): string {
  const s = String(raw || '').replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+|\/+$/g, '');
  return s || '/';
}

// ── 离线 Lucide SVG 图标表（零 innerHTML，纯 SVG DOM 构建） ──
const ICON_PATHS: Record<string, string[]> = {
  search: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z', 'm21 21-4.3-4.3'],
  download: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm7 10 5 5 5-5', 'M12 15V3'],
  upload: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm17 8-5-5-5 5', 'M12 3v12'],
  undo: ['M3 7v6h6', 'M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13'],
  'undo-2': ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11'],
  redo: ['M21 7v6h-6', 'M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3L21 13'],
  'redo-2': ['m15 14 5-5-5-5', 'M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13'],
  play: ['m6 3 14 9-14 9V3Z'],
  pause: ['M6 4h4v16H6z', 'M14 4h4v16h-4z'],
  x: ['M18 6 6 18', 'm6 6 12 12'],
  plus: ['M5 12h14', 'M12 5v14'],
  minus: ['M5 12h14'],
  check: ['M20 6 9 17l-5-5'],
  trash: ['M3 6h18', 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6', 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2'],
  'trash-2': ['M3 6h18', 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6', 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2', 'M10 11v6', 'M14 11v6'],
  copy: ['M8 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-2', 'M10 2h8a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z'],
  palette: ['M12 2a10 10 0 0 0 0 20 2 2 0 0 0 2-2v-1a2 2 0 0 1 2-2h2a4 4 0 0 0 4-4 10 10 0 0 0-10-11Z'],
  sliders: ['M4 21v-7', 'M4 10V3', 'M12 21v-9', 'M12 8V3', 'M20 21v-5', 'M20 12V3', 'M1 14h6', 'M9 8h6', 'M17 16h6'],
  'sliders-horizontal': ['M21 4h-7', 'M10 4H3', 'M21 12h-9', 'M8 12H3', 'M21 20h-5', 'M12 20H3', 'M14 2v4', 'M8 10v4', 'M16 18v4'],
  'maximize': ['M8 3H5a2 2 0 0 0-2 2v3', 'M21 8V5a2 2 0 0 0-2-2h-3', 'M3 16v3a2 2 0 0 0 2 2h3', 'M16 21h3a2 2 0 0 0 2-2v-3'],
  'minimize': ['M8 3v3a2 2 0 0 1-2 2H3', 'M21 8h-3a2 2 0 0 1-2-2V3', 'M3 16h3a2 2 0 0 1 2 2v3', 'M16 21v-3a2 2 0 0 1 2-2h3'],
  'maximize-2': ['M15 3h6v6', 'M9 21H3v-6', 'M21 3l-7 7', 'M3 21l7-7'],
  'minimize-2': ['M4 14h6v6', 'M20 10h-6V4', 'M14 10l7-7', 'M3 21l7-7'],
  'chevrons-up-down': ['m7 15 5 5 5-5', 'm7 9 5-5 5 5'],
  'chevrons-down-up': ['m7 20 5-5 5 5', 'm7 4 5 5 5-5'],
  'image': ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z', 'M9 9a1.5 1.5 0 1 0 0 .01', 'm21 15-5-5L5 21'],
  'arrow-left-right': ['M8 3 4 7l4 4', 'M4 7h16', 'm16 21 4-4-4-4', 'M20 17H4'],
  'keyboard': ['M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z', 'M6 9h.01', 'M10 9h.01', 'M14 9h.01', 'M18 9h.01', 'M8 13h.01', 'M12 13h.01', 'M16 13h.01', 'M7 16h10'],
  'panel-right': ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z', 'M15 3v18'],
  'git-branch': ['M6 3v12', 'M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z', 'M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z', 'M18 9a9 9 0 0 1-9 9'],
  'locate-fixed': ['M2 12h3', 'M19 12h3', 'M12 2v3', 'M12 19v3', 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z'],
  'rotate-ccw': ['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5'],
  'skip-back': ['M19 20 9 12l10-8v16Z', 'M5 19V5'],
  'skip-forward': ['M5 4l10 8-10 8V4Z', 'M19 5v14'],
  'timer': ['M10 2h4', 'M12 14l3-3', 'M12 6a8 8 0 1 0 0 16 8 8 0 0 0 0-16Z'],
  'eye-off': ['M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49', 'M14.084 14.158a3 3 0 0 1-4.242-4.242', 'M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143', 'm2 2 20 20'],
  'crosshair': ['M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Z', 'M22 12h-4', 'M6 12H2', 'M12 6V2', 'M12 22v-4'],
  'pointer': ['M4.037 4.688a.495.495 0 0 1 .651-.651l16 6.5a.5.5 0 0 1-.063.947l-6.124 1.58a2 2 0 0 0-1.438 1.435l-1.579 6.126a.5.5 0 0 1-.947.063Z'],
  'list': ['M3 12h.01', 'M3 18h.01', 'M3 6h.01', 'M8 12h13', 'M8 18h13', 'M8 6h13'],
  'help-circle': ['M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Z', 'M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3', 'M12 17h.01'],
  'square-pen': ['M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7', 'M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852Z'],
  'network': ['M16 16h6v6h-6Z', 'M2 16h6v6H2Z', 'M9 2h6v6H9Z', 'M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3', 'M12 12V8'],
  'layers': ['m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z', 'm2 12 8.58 3.91a2 2 0 0 0 1.66 0L22 12', 'm2 17 8.58 3.91a2 2 0 0 0 1.66 0L22 17'],
  'chevron-down': ['m6 9 6 6 6-6'],
  'chevron-right': ['m9 18 6-6-6-6'],
  'chevron-left': ['m15 18-6-6 6-6'],
  'file-text': ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z', 'M14 2v6h6', 'M16 13H8', 'M16 17H8'],
  presentation: ['M2 3h20', 'M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3', 'm7 21 5-5 5 5'],
  map: ['M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3V6Z', 'M9 3v15', 'M15 6v15'],
  sparkles: ['M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z']
};

const registeredIcons = new Map<string, string>();
export function addIcon(id: string, svgContent: string): void {
  registeredIcons.set(id, svgContent);
}
export function removeIcon(id: string): void {
  registeredIcons.delete(id);
}

export function setIcon(parent: HTMLElement, iconId: string): void {
  const doc = parent.ownerDocument;
  const customSvg = registeredIcons.get(iconId);
  if (customSvg) {
    try {
      const parsed = new DOMParser().parseFromString(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="16" height="16">' + customSvg + '</svg>',
        'image/svg+xml'
      );
      const rootSvg = parsed.documentElement;
      if (rootSvg && rootSvg.tagName.toLowerCase() === 'svg') {
        rootSvg.classList.add('svg-icon', 'lucide-' + iconId);
        rootSvg.setAttribute('aria-hidden', 'true');
        parent.replaceChildren(doc.importNode(rootSvg, true));
        return;
      }
    } catch {}
  }
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('svg-icon', 'lucide-' + iconId);

  const paths = ICON_PATHS[iconId] || ICON_PATHS.sparkles;
  for (const d of paths) {
    const p = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  parent.replaceChildren(svg);
}

export class Notice {
  public message: string;
  public constructor(message: string | DocumentFragment, _timeout?: number) {
    this.message = typeof message === 'string' ? message : (message?.textContent || '');
    const bridge = latestBridge();
    if (this.message && bridge?.onNotify) bridge.onNotify(this.message);
  }
  public setMessage(message: string): this {
    this.message = message;
    const bridge = latestBridge();
    if (this.message && bridge?.onNotify) bridge.onNotify(this.message);
    return this;
  }
  public hide(): void {}
}

export class Component {
  private cleanups: Array<() => void> = [];
  private children: Component[] = [];
  public load(): void { this.onload(); }
  public onload(): void {}
  public unload(): void {
    this.onunload();
    for (const c of this.children.splice(0)) c.unload();
    for (const fn of this.cleanups.splice(0)) {
      try { fn(); } catch {}
    }
  }
  public onunload(): void {}
  public addChild<T extends Component>(component: T): T {
    this.children.push(component);
    component.load();
    return component;
  }
  public removeChild<T extends Component>(component: T): T {
    const idx = this.children.indexOf(component);
    if (idx >= 0) this.children.splice(idx, 1);
    component.unload();
    return component;
  }
  public register(cb: () => void): void { this.cleanups.push(cb); }
  public registerEvent(ref: { off?: () => void } | null | undefined): void {
    if (ref && typeof ref.off === 'function') this.cleanups.push(() => ref.off?.());
  }
  public registerDomEvent<K extends keyof HTMLElementEventMap>(
    el: EventTarget,
    type: K | string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions
  ): void {
    el.addEventListener(type, listener, options);
    this.cleanups.push(() => el.removeEventListener(type, listener, options));
  }
}

export interface KeymapEntry {
  modifiers: string[] | null;
  key: string | null;
  handler: (evt: KeyboardEvent, ctx: unknown) => false | void;
}

export class Scope {
  public readonly entries: KeymapEntry[] = [];
  public constructor(public readonly parent?: Scope) {}
  public register(
    modifiers: string[] | null,
    key: string | null,
    handler: (evt: KeyboardEvent, ctx: unknown) => false | void
  ): KeymapEntry {
    const entry: KeymapEntry = { modifiers, key, handler };
    this.entries.push(entry);
    return entry;
  }
  public unregister(entry: KeymapEntry): void {
    const idx = this.entries.indexOf(entry);
    if (idx >= 0) this.entries.splice(idx, 1);
  }
  public dispatch(event: KeyboardEvent): boolean {
    const evKey = event.key;
    const evLower = evKey.length === 1 ? evKey.toLowerCase() : evKey;
    for (const entry of this.entries) {
      if (entry.key !== null) {
        const expected = entry.key.length === 1 ? entry.key.toLowerCase() : entry.key;
        if (evLower !== expected) continue;
      }
      if (entry.modifiers !== null) {
        const wantMod = entry.modifiers.includes('Mod');
        const wantShift = entry.modifiers.includes('Shift');
        const wantAlt = entry.modifiers.includes('Alt');
        if (wantMod !== (event.ctrlKey || event.metaKey)) continue;
        if (wantShift !== event.shiftKey) continue;
        if (wantAlt !== event.altKey) continue;
      }
      const res = entry.handler(event, {});
      if (res === false) {
        event.preventDefault();
        event.stopPropagation();
        return true;
      }
    }
    return false;
  }
}

export class TFile {
  public path: string;
  public name: string;
  public basename: string;
  public extension: string;
  public parent: { path: string } | null;
  public stat: { ctime: number; mtime: number; size: number };
  public constructor(path: string, name?: string, basename?: string, extension = 'md') {
    this.path = path;
    this.extension = extension;
    const rawName = name || path.split('/').pop() || 'Untitled.md';
    this.name = rawName;
    this.basename = basename || rawName.replace(/\.[^.]+$/, '');
    this.parent = { path: '' };
    const now = Date.now();
    this.stat = { ctime: now, mtime: now, size: 0 };
  }
}

export class App {
  public scope = new Scope();
  public vault: any;
  public workspace: any;
  public metadataCache: any;
  public fileManager: any;
}

export interface WorkspaceLeaf {
  view?: ItemView;
  setViewState(state: { type: string; active?: boolean }): Promise<void>;
  getViewState(): { type: string; active?: boolean };
  detach(): void;
}

export class ItemView extends Component {
  public app: App;
  public leaf: WorkspaceLeaf;
  public containerEl: HTMLElement;
  public contentEl: HTMLElement;
  public scope: Scope | null = null;
  public constructor(leaf: WorkspaceLeaf) {
    super();
    this.leaf = leaf;
    const anyLeaf = leaf as unknown as { app: App; containerEl: HTMLElement };
    this.app = anyLeaf.app;
    this.containerEl = enhanceObsidianElement(anyLeaf.containerEl);
    this.contentEl = enhanceObsidianElement(
      (this.containerEl.querySelector('.view-content') as HTMLElement | null) ||
        this.containerEl.ownerDocument.createElement('div')
    );
    if (!this.contentEl.parentElement) {
      this.contentEl.classList.add('view-content');
      this.containerEl.append(this.contentEl);
    }
  }
  public getViewType(): string { return ''; }
  public getDisplayText(): string { return ''; }
  public getIcon(): string { return ''; }
  public async onOpen(): Promise<void> {}
  public async onClose(): Promise<void> {}
}

export class FileView extends ItemView {
  public file: TFile | null = null;
}

export class MarkdownView extends FileView {
  public editor: any = null;
}

export class MarkdownRenderChild extends Component {
  public constructor(public containerEl: HTMLElement) {
    super();
  }
}

export class Modal {
  public app: App;
  public modalEl: HTMLElement;
  public titleEl: HTMLElement;
  public contentEl: HTMLElement;
  public constructor(app: App) {
    this.app = app;
    this.modalEl = enhanceObsidianElement(document.createElement('div'));
    this.titleEl = enhanceObsidianElement(document.createElement('div'));
    this.contentEl = enhanceObsidianElement(document.createElement('div'));
  }
  public setTitle(title: string): this {
    this.titleEl.textContent = title;
    return this;
  }
  public open(): void {}
  public close(): void {}
}

export class PluginSettingTab {
  public containerEl: HTMLElement;
  public constructor(public app: App, public plugin: Plugin) {
    this.containerEl = enhanceObsidianElement(document.createElement('div'));
  }
  public display(): void {}
}

export class Setting {
  public constructor(_containerEl: HTMLElement) {}
  public setName(_n: string): this { return this; }
  public setDesc(_d: string): this { return this; }
  public setHeading(): this { return this; }
  public addDropdown(_cb: (d: unknown) => void): this { return this; }
  public addToggle(_cb: (t: unknown) => void): this { return this; }
  public addButton(_cb: (b: unknown) => void): this { return this; }
  public addText(_cb: (t: unknown) => void): this { return this; }
}

export class Plugin extends Component {
  public app: App;
  public manifest: Record<string, unknown>;
  public constructor(app: App, manifest: Record<string, unknown>) {
    super();
    this.app = app;
    this.manifest = manifest;
  }
  public async loadData(): Promise<unknown> { return null; }
  public async saveData(_data: unknown): Promise<void> {}
  public registerView(type: string, creator: (leaf: WorkspaceLeaf) => ItemView): void {
    this.app?.workspace?.registerViewCreator?.(type, creator);
  }
  public addRibbonIcon(_icon: string, _title: string, _cb: () => void): HTMLElement {
    return enhanceObsidianElement(document.createElement('button'));
  }
  public addCommand(cmd: unknown): unknown { return cmd; }
  public addSettingTab(_tab: PluginSettingTab): void {}
  public registerMarkdownCodeBlockProcessor(_lang: string, _handler: unknown): void {}
}

export async function loadMathJax(): Promise<void> {}
export async function finishRenderMath(): Promise<void> {}

export function renderMath(latex: string, display: boolean): HTMLElement {
  const el = document.createElement(display ? 'div' : 'span');
  el.className = display ? 'math math-block' : 'math math-inline';
  const bridge = latestBridge();
  if (bridge?.renderMath && bridge.renderMath(latex, display, el)) {
    return el;
  }
  el.textContent = latex;
  return el;
}

export const MarkdownRenderer = {
  async render(
    _app: App,
    markdown: string,
    container: HTMLElement,
    _sourcePath: string,
    _component: Component
  ): Promise<void> {
    const fenced = markdown.match(/^`{3,}([^\n]*)\n([\s\S]*?)\n`{3,}\s*$/);
    const lang = fenced ? fenced[1].trim() : undefined;
    const code = fenced ? fenced[2] : markdown;
    const bridge = latestBridge();
    if (bridge?.renderCodeBlock && bridge.renderCodeBlock(code, lang, container)) {
      return;
    }
    const pre = container.ownerDocument.createElement('pre');
    const codeEl = container.ownerDocument.createElement('code');
    if (lang) codeEl.className = 'language-' + lang;
    codeEl.textContent = code;
    pre.append(codeEl);
    container.replaceChildren(pre);
  }
};

export type Command = Record<string, unknown>;
export type Editor = Record<string, unknown>;
export type MarkdownFileInfo = Record<string, unknown>;
export type DropdownComponent = Record<string, unknown>;
export type Vault = Record<string, unknown>;
