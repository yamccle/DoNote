/**
 * [INPUT]: 装配 vendor/mindbraid 上游引擎（ObMindPlugin、MindMapView、templates、import、annotations/slideshow 迁移）与 obsidian-browser-shim。
 * [OUTPUT]: 导出统一离线浏览器引擎 API：createMindBraidSession、listMindBraidTemplates、createDemoMarkdown、previewMindMapImportFile、migrateMindBraidStorePaths。
 * [POS]: 由 build-mindbraid.mjs 经 esbuild 编译为 work/analog-notes/public/mindbraid-engine.mjs，供 mindbraid-host.js 动态懒加载。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */

import ObMindPlugin from '../../vendor/mindbraid/src/obsidian/main';
import { MindMapView, VIEW_TYPE_MIND_MAP } from '../../vendor/mindbraid/src/obsidian/view';
import { parseMarkdown } from '../../vendor/mindbraid/src/core/parser';
import {
  getMindMapScenarioTemplate,
  listMindMapScenarioTemplates,
  createTemplateInitialDocumentAnnotation,
} from '../../vendor/mindbraid/src/application/templates';
import { BUILT_IN_MIND_MAP_IMPORT_REGISTRY } from '../../vendor/mindbraid/src/import/built-in';
import { createMindMapMarkdownImportPlan } from '../../vendor/mindbraid/src/import/markdown';
import {
  migrateAnnotationStorePath,
  upsertDocumentAnnotationRecord,
} from '../../vendor/mindbraid/src/application/persistence/annotations';
import { createObMindPluginData } from '../../vendor/mindbraid/src/application/persistence/plugin-data';
import { migrateMindMapDeckStorePath } from '../../vendor/mindbraid/src/application/persistence/slideshow-persistence';
import type { ObMindLanguage } from '../../vendor/mindbraid/src/i18n/i18n';
import type { ObMindAppearanceMode } from '../../vendor/mindbraid/src/application/config';
import {
  App,
  TFile,
  enhanceObsidianElement,
  registerShimBridge,
  type WorkspaceLeaf,
} from './obsidian-browser-shim';

export interface DoNoteMindBraidDocumentInput {
  path: string;
  basename: string;
  name: string;
  content: string;
  readOnly?: boolean;
}

export interface DoNoteMindBraidSessionOptions {
  container: HTMLElement;
  language?: 'zh-CN' | 'en';
  appearanceMode?: 'light' | 'dark';
  initialStore?: unknown;
  onPersistStore?: (nextStore: unknown) => Promise<void> | void;
  onReadDocument: (path: string) => Promise<string | null>;
  onWriteDocument: (path: string, content: string) => Promise<void>;
  onCreateExtractedNote?: (
    targetPath: string,
    content: string,
    sourcePath: string
  ) => Promise<{ path: string; basename: string; name: string } | null>;
  onOpenLink?: (sourcePath: string, target: string) => Promise<void> | void;
  onNavigateToSource?: (source: { path: string; line: number }) => Promise<void> | void;
  onNotify?: (message: string) => void;
  resolveLocalImageUrl?: (sourcePath: string, target: string) => string | null;
  renderInlineMath?: (latex: string, el: HTMLElement) => boolean;
  renderBlockMath?: (latex: string, el: HTMLElement) => boolean;
  renderCodeBlock?: (code: string, lang: string | undefined, el: HTMLElement) => boolean;
}

export interface DoNoteMindBraidSession {
  openDocument(doc: DoNoteMindBraidDocumentInput): Promise<void>;
  refreshDocument(path: string, content: string): Promise<void>;
  applyTemplateAnnotation(path: string, templateId: string): Promise<void>;
  setLanguage(lang: 'zh-CN' | 'en'): Promise<void>;
  setAppearanceMode(mode: 'light' | 'dark'): Promise<void>;
  getStoreSnapshot(): unknown;
  getActivePath(): string | null;
  hasActiveModalOrEdit(): boolean;
  destroy(): void;
}

function normalizeLang(lang?: string): ObMindLanguage {
  if (!lang) return 'zh-CN';
  const low = lang.toLowerCase();
  if (low.startsWith('en')) return 'en';
  if (low.includes('tw') || low.includes('hk')) return 'zh-TW';
  return 'zh-CN';
}

function createEventBus() {
  const listeners = new Map<string, Set<(...args: any[]) => void>>();
  return {
    on(event: string, cb: (...args: any[]) => void) {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(cb);
      return {
        off: () => {
          set?.delete(cb);
        },
      };
    },
    trigger(event: string, ...args: any[]) {
      const set = listeners.get(event);
      if (!set) return;
      for (const cb of [...set]) {
        try {
          cb(...args);
        } catch {}
      }
    },
    clear() {
      listeners.clear();
    },
  };
}

class DoNoteObMindPlugin extends ObMindPlugin {
  private readonly storeRef: { current: unknown };
  private readonly persistCb?: (nextStore: unknown) => Promise<void> | void;
  private readonly openLinkCb?: (sourcePath: string, target: string) => Promise<void> | void;
  private readonly navigateCb?: (source: { path: string; line: number }) => Promise<void> | void;

  public constructor(
    app: App,
    storeRef: { current: unknown },
    opts: Pick<DoNoteMindBraidSessionOptions, 'onPersistStore' | 'onOpenLink' | 'onNavigateToSource'>
  ) {
    super(app as any, { id: 'obmind', name: 'MindBraid', version: '0.1.12' } as any);
    this.storeRef = storeRef;
    this.persistCb = opts.onPersistStore;
    this.openLinkCb = opts.onOpenLink;
    this.navigateCb = opts.onNavigateToSource;
  }

  public override async loadData(): Promise<unknown> {
    return this.storeRef.current ?? null;
  }

  public override async saveData(data: unknown): Promise<void> {
    this.storeRef.current = data;
    await this.persistCb?.(data);
  }

  public override async openMindMapLink(sourcePath: string, link: { target: string }): Promise<void> {
    if (this.openLinkCb) {
      await this.openLinkCb(sourcePath, link.target);
      return;
    }
    await super.openMindMapLink(sourcePath, link as any);
  }

  public override async navigateToSource(source: { path: string; line: number }): Promise<void> {
    if (this.navigateCb) {
      await this.navigateCb(source);
      return;
    }
    await super.navigateToSource(source as any);
  }
  public async applyTemplateAnnotationForPath(path: string, templateId: string): Promise<void> {
    const template = getMindMapScenarioTemplate(templateId as any, this.settings.language);
    const ann = createTemplateInitialDocumentAnnotation(path, template);
    await (this as any).persistPluginDataMutation((data: any) =>
      createObMindPluginData(
        data.settings,
        upsertDocumentAnnotationRecord(data.annotations, ann),
        data.presentationLibrary,
        { deckStore: data.deckStore }
      )
    );
  }
}

export async function createMindBraidSession(
  options: DoNoteMindBraidSessionOptions
): Promise<DoNoteMindBraidSession> {
  const hostEl = enhanceObsidianElement(options.container);
  hostEl.replaceChildren();

  const fileRegistry = new Map<string, TFile>();
  const contentCache = new Map<string, string>();
  const readOnlyPaths = new Set<string>();
  const vaultBus = createEventBus();
  const workspaceBus = createEventBus();

  let activeFile: TFile | null = null;
  let mindMapView: MindMapView | null = null;
  let viewCreator: ((leaf: WorkspaceLeaf) => any) | null = null;
  let destroyed = false;

  const storeRef: { current: unknown } = {
    current: options.initialStore ? structuredClone(options.initialStore) : null,
  };

  const unregisterBridge = registerShimBridge({
    onNotify: options.onNotify,
    renderMath: (latex, display, container) =>
      display
        ? Boolean(options.renderBlockMath?.(latex, container))
        : Boolean(options.renderInlineMath?.(latex, container)),
    renderCodeBlock: (code, lang, container) =>
      Boolean(options.renderCodeBlock?.(code, lang, container)),
  });

  const app = new App();
  const leafContainer = enhanceObsidianElement(hostEl.ownerDocument.createElement('div'));
  leafContainer.className = 'obmind-donote-leaf';
  hostEl.append(leafContainer);

  const leaf: WorkspaceLeaf & { app: App; containerEl: HTMLElement } = {
    app,
    containerEl: leafContainer,
    view: undefined,
    async setViewState(state) {
      if (state.type === VIEW_TYPE_MIND_MAP && !mindMapView && viewCreator) {
        mindMapView = viewCreator(leaf) as MindMapView;
        leaf.view = mindMapView;
        await mindMapView.onOpen();
      }
    },
    getViewState() {
      return { type: VIEW_TYPE_MIND_MAP, active: true };
    },
    detach() {},
  };

  const readFileContent = async (file: TFile): Promise<string> => {
    if (contentCache.has(file.path)) return contentCache.get(file.path) || '';
    const loaded = await options.onReadDocument(file.path);
    const text = loaded ?? '';
    contentCache.set(file.path, text);
    return text;
  };

  app.vault = {
    on: (ev: string, cb: (...a: any[]) => void) => vaultBus.on(ev, cb),
    getFileByPath: (p: string) => fileRegistry.get(p) ?? null,
    getAbstractFileByPath: (p: string) => fileRegistry.get(p) ?? null,
    getResourcePath: (file: TFile) =>
      options.resolveLocalImageUrl?.(activeFile?.path || '', file.path) || file.path,
    read: readFileContent,
    cachedRead: readFileContent,
    async process(file: TFile, fn: (data: string) => string): Promise<string> {
      if (readOnlyPaths.has(file.path)) {
        const msg =
          options.language === 'en'
            ? 'This rich-text note is read-only. Click "Create .md Mind Map Copy" above to edit.'
            : '当前富文本笔记受保护只读，请点击顶部「生成关联 .md 导图副本以编辑」后再修改。';
        options.onNotify?.(msg);
        throw new Error(msg);
      }
      const prev = await readFileContent(file);
      const next = fn(prev);
      if (next !== prev) {
        contentCache.set(file.path, next);
        file.stat.mtime = Date.now();
        file.stat.size = next.length;
        await options.onWriteDocument(file.path, next);
      }
      return next;
    },
    async create(targetPath: string, content: string): Promise<TFile> {
      if (options.onCreateExtractedNote) {
        const created = await options.onCreateExtractedNote(
          targetPath,
          content,
          activeFile?.path || ''
        );
        if (created) {
          const f = new TFile(created.path, created.name, created.basename, 'md');
          fileRegistry.set(f.path, f);
          contentCache.set(f.path, content);
          return f;
        }
      }
      const f = new TFile(targetPath, targetPath.split('/').pop() || 'note.md', undefined, 'md');
      fileRegistry.set(f.path, f);
      contentCache.set(f.path, content);
      return f;
    },
    async createFolder(): Promise<void> {},
  };

  app.metadataCache = {
    getFirstLinkpathDest: (linkpath: string, sourcePath: string) => {
      const resolved = options.resolveLocalImageUrl?.(sourcePath, linkpath);
      if (resolved) {
        return new TFile(resolved, linkpath, linkpath, linkpath.split('.').pop() || 'png');
      }
      return null;
    },
  };

  app.fileManager = {
    getNewFileParent: () => ({ path: '' }),
    async renameFile(): Promise<void> {},
    async trashFile(): Promise<void> {},
  };

  app.workspace = {
    containerEl: hostEl,
    registerViewCreator: (_type: string, creator: (l: WorkspaceLeaf) => any) => {
      viewCreator = creator;
    },
    on: (ev: string, cb: (...a: any[]) => void) => workspaceBus.on(ev, cb),
    trigger: (ev: string, ...args: any[]) => workspaceBus.trigger(ev, ...args),
    onLayoutReady: (cb: () => void) => cb(),
    getActiveFile: () => activeFile,
    getActiveViewOfType: () => null,
    getLeaf: () => leaf,
    getLeavesOfType: (type: string) => (type === VIEW_TYPE_MIND_MAP && mindMapView ? [leaf] : []),
    getMostRecentLeaf: () => leaf,
    iterateAllLeaves: (cb: (l: WorkspaceLeaf) => void) => {
      if (mindMapView) cb(leaf);
    },
    revealLeaf: async () => {},
    openLinkText: async (target: string, sourcePath: string) => {
      await options.onOpenLink?.(sourcePath, target);
    },
  };

  // 初始化默认 store 里的语言与主题，并避免首次加载弹出 Obsidian 演示引导弹窗
  const wantLang = normalizeLang(options.language);
  const wantAppearance: ObMindAppearanceMode =
    options.appearanceMode === 'dark' ? 'dark' : 'light';
  const baseStore =
    storeRef.current && typeof storeRef.current === 'object'
      ? (storeRef.current as Record<string, any>)
      : { version: 3 };
  baseStore.settings = {
    ...(baseStore.settings || {}),
    language: wantLang,
    appearanceMode: wantAppearance,
  };
  storeRef.current = baseStore;

  const plugin = new DoNoteObMindPlugin(app, storeRef, options);
  await plugin.onload();
  if (plugin.settings.language !== wantLang) {
    await plugin.setMindMapLanguage(wantLang);
  }
  if (plugin.settings.appearanceMode !== wantAppearance) {
    await plugin.setAppearanceMode(wantAppearance);
  }
  await leaf.setViewState({ type: VIEW_TYPE_MIND_MAP, active: true });
  workspaceBus.trigger('active-leaf-change', leaf);

  // 键盘作用域路由：检查顶层 modal 归属，防止叠层弹窗误抢快捷键，且放映态允许焦点在 dialog 时 Esc 退出
  const docRef = hostEl.ownerDocument;
  const onDocKeyDown = (event: KeyboardEvent) => {
    if (destroyed || !mindMapView?.scope || !hostEl.isConnected) return;
    const modals = [...docRef.querySelectorAll('dialog:modal')];
    const topModal = modals.length ? modals[modals.length - 1] : null;
    if (topModal && !topModal.contains(hostEl)) return;
    const rect = hostEl.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    const target = event.target as Node | null;
    const inHost = Boolean(target && hostEl.contains(target));
    const slideshowActive = Boolean(
      hostEl.querySelector('.obmind-presenter-stage, .obmind-slideshow-bar, [data-obmind-slideshow="true"]')
    );
    const isExternalControl = Boolean(
      target instanceof HTMLElement &&
      !inHost &&
      target.closest('input, textarea, select, [contenteditable="true"]')
    );
    const neutralSurface =
      target === docRef.body ||
      target === docRef.documentElement ||
      (topModal !== null && target === topModal);
    if (!inHost && !(slideshowActive && neutralSurface && !isExternalControl)) return;
    mindMapView.scope.dispatch(event);
  };
  docRef.addEventListener('keydown', onDocKeyDown, true);

  return {
    async openDocument(doc: DoNoteMindBraidDocumentInput): Promise<void> {
      if (destroyed) return;
      const tfile = new TFile(doc.path, doc.name, doc.basename, 'md');
      tfile.stat.size = doc.content.length;
      fileRegistry.set(doc.path, tfile);
      contentCache.set(doc.path, doc.content);
      if (doc.readOnly) readOnlyPaths.add(doc.path);
      else readOnlyPaths.delete(doc.path);
      activeFile = tfile;
      workspaceBus.trigger('file-open', tfile);
    },
    async refreshDocument(path: string, content: string): Promise<void> {
      if (destroyed) return;
      const tfile = fileRegistry.get(path);
      if (!tfile) return;
      contentCache.set(path, content);
      tfile.stat.mtime = Date.now();
      tfile.stat.size = content.length;
      vaultBus.trigger('modify', tfile);
    },
    async applyTemplateAnnotation(path: string, templateId: string): Promise<void> {
      if (destroyed || !path || !templateId) return;
      await plugin.applyTemplateAnnotationForPath(path, templateId);
    },
    async setLanguage(lang: 'zh-CN' | 'en'): Promise<void> {
      if (destroyed) return;
      await plugin.setMindMapLanguage(normalizeLang(lang));
    },
    async setAppearanceMode(mode: 'light' | 'dark'): Promise<void> {
      if (destroyed) return;
      await plugin.setAppearanceMode(mode === 'dark' ? 'dark' : 'light');
    },
    getStoreSnapshot(): unknown {
      return storeRef.current ? structuredClone(storeRef.current) : null;
    },
    getActivePath(): string | null {
      return activeFile?.path ?? null;
    },
    hasActiveModalOrEdit(): boolean {
      if (destroyed || !hostEl.isConnected) return false;
      return Boolean(
        hostEl.querySelector(
          '.obmind-node-editor, .obmind-note-popover:not([hidden]), .obmind-search-results:not([hidden]), .obmind-presenter-stage, .obmind-slideshow-bar, .obmind-export-dialog, .obmind-decoration-popover'
        )
      );
    },
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      docRef.removeEventListener('keydown', onDocKeyDown, true);
      try {
        void mindMapView?.onClose();
      } catch {}
      try {
        mindMapView?.unload();
      } catch {}
      try {
        plugin.unload();
      } catch {}
      vaultBus.clear();
      workspaceBus.clear();
      unregisterBridge();
      hostEl.replaceChildren();
    },
  };
}

export function listMindBraidTemplates(language: 'zh-CN' | 'en' = 'zh-CN') {
  const norm = normalizeLang(language);
  return listMindMapScenarioTemplates(norm).map((tpl) => ({
    id: tpl.id,
    title: tpl.name,
    defaultNoteTitle: tpl.defaultNoteTitle,
    description: tpl.description,
    category: tpl.layoutEngineId,
    markdown: tpl.markdown,
    initialAnnotation: createTemplateInitialDocumentAnnotation('__template__', tpl),
  }));
}

export function createDemoMarkdown(language: 'zh-CN' | 'en' = 'zh-CN'): string {
  const templates = listMindMapScenarioTemplates(normalizeLang(language));
  return templates[0]?.markdown || '# 新建思维导图\n\n## 核心主题\n- 关键要点 1\n- 关键要点 2\n';
}

export function previewMindMapImportFile(filename: string, bytes: Uint8Array) {
  const lower = String(filename || '').toLowerCase();
  if (lower.endsWith('.md') || lower.endsWith('.markdown') || lower.endsWith('.txt')) {
    const text = new TextDecoder('utf-8').decode(bytes);
    const base = String(filename || 'Untitled.md').replace(/\.[^.]+$/, '') || '导入思维导图';
    const doc = parseMarkdown(text, {
      path: filename || 'Untitled.md',
      basename: base,
      name: filename || 'Untitled.md',
      extension: 'md',
    });
    let nodeCount = 0;
    const countWalk = (node: { children: readonly any[] }) => {
      nodeCount += 1;
      for (const c of node.children) countWalk(c);
    };
    countWalk(doc.root);
    return {
      format: 'markdown',
      title: doc.root.text || base,
      nodeCount,
      markdown: text,
      warnings: [],
    };
  }
  const workbook = BUILT_IN_MIND_MAP_IMPORT_REGISTRY.parse({
    name: filename,
    bytes,
  });
  const firstSheet = workbook.sheets[0];
  if (!firstSheet) {
    throw new Error('导入文件中未找到有效的思维导图画布。');
  }
  const plan = createMindMapMarkdownImportPlan(workbook, firstSheet.id);
  const title = plan.suggestedBasename || firstSheet.title || '导入思维导图';
  const markdown = plan.content.trim().startsWith('#')
    ? plan.content
    : `# ${title}\n\n${plan.content}`;
  return {
    format: workbook.format || 'archive',
    title,
    nodeCount: plan.topicCount,
    markdown,
    warnings: plan.diagnostics.map((d) => d.message),
  };
}

export function migrateMindBraidStorePaths(
  store: unknown,
  pathMap: Record<string, string>
): unknown {
  if (!store || typeof store !== 'object') return store;
  const entries = Object.entries(pathMap || {}).filter(([a, b]) => a && b && a !== b);
  if (!entries.length) return store;
  const next = structuredClone(store) as Record<string, any>;

  // 兼容 MindBraid v3 字段名（annotations / documentAnnotations）及 authoredDecks / slideshowDecks
  for (const [oldPath, newPath] of entries) {
    if (next.annotations && typeof next.annotations === 'object') {
      next.annotations = migrateAnnotationStorePath(next.annotations, oldPath, newPath);
    }
    if (next.documentAnnotations && typeof next.documentAnnotations === 'object') {
      if (Object.prototype.hasOwnProperty.call(next.documentAnnotations, oldPath)) {
        const rec = next.documentAnnotations[oldPath];
        delete next.documentAnnotations[oldPath];
        next.documentAnnotations[newPath] =
          rec && typeof rec === 'object' ? { ...rec, path: newPath } : rec;
      }
    }
    if (next.deckStore && typeof next.deckStore === 'object') {
      next.deckStore = migrateMindMapDeckStorePath(next.deckStore, oldPath, newPath);
    }
    if (next.slideshowDecks && typeof next.slideshowDecks === 'object') {
      next.slideshowDecks = migrateMindMapDeckStorePath(next.slideshowDecks, oldPath, newPath);
    }
    if (next.authoredDecks && typeof next.authoredDecks === 'object') {
      const docs = next.authoredDecks.documents;
      if (docs && typeof docs === 'object' && Object.prototype.hasOwnProperty.call(docs, oldPath)) {
        docs[newPath] = docs[oldPath];
        delete docs[oldPath];
      }
    }
  }
  return next;
}
