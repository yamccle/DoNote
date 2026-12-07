/**
 * [INPUT]: 依赖 @milkdown/crepe (7.23.1) 与 @milkdown/kit 的 ProseMirror / Remark / CommonMark / GFM / History 命令。
 * [OUTPUT]: 导出 createDoNoteMilkdownEditor(options) 与 MILKDOWN_CREPE_VERSION，供 DoNote 懒加载离线使用。
 * [POS]: Milkdown Crepe 离线编译入口，负责全中文化交互、零语法工具栏命令桥、[[ 双链触发与链接芯片插入、本地图片上传解析与 CSP 洁净封装。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import '@milkdown/crepe/theme/common/style.css';
import '@milkdown/crepe/theme/frame.css';

import { Crepe } from '@milkdown/crepe';
import { editorViewCtx } from '@milkdown/kit/core';
import { undoCommand, redoCommand } from '@milkdown/kit/plugin/history';
import {
  createCodeBlockCommand,
  insertHrCommand,
  insertImageCommand,
  toggleEmphasisCommand,
  toggleInlineCodeCommand,
  toggleStrongCommand,
  turnIntoTextCommand,
  wrapInBlockquoteCommand,
  wrapInBulletListCommand,
  wrapInHeadingCommand,
  wrapInOrderedListCommand,
} from '@milkdown/kit/preset/commonmark';
import {
  insertTableCommand,
  toggleStrikethroughCommand,
} from '@milkdown/kit/preset/gfm';
import { callCommand, insert, replaceAll } from '@milkdown/kit/utils';

export const MILKDOWN_CREPE_VERSION = '7.23.1';

export interface DoNoteMilkdownOptions {
  root: HTMLElement;
  defaultValue?: string;
  readonly?: boolean;
  onMarkdownChange?: (markdown: string) => void;
  onUploadImage?: ((file: File) => Promise<string>) | null;
  resolveImageUrl?: ((src: string) => Promise<string> | string) | null;
  onLinkClick?: (href: string) => void;
  onBracketTrigger?: () => void;
}

export interface DoNoteMilkdownHandle {
  getMarkdown: () => string;
  setMarkdown: (markdown: string) => void;
  insertMarkdown: (markdown: string) => void;
  insertText: (text: string) => void;
  insertLink: (label: string, href: string, opts?: { stripLeadingBrackets?: boolean }) => void;
  insertImage: (src: string, alt?: string) => void;
  getSelectionText: () => string;
  replaceSelection: (text: string) => void;
  execCommand: (cmd: string, payload?: unknown) => void;
  setReadonly: (value: boolean) => void;
  focus: () => void;
  destroy: () => Promise<void>;
}

export async function createDoNoteMilkdownEditor(
  options: DoNoteMilkdownOptions,
): Promise<DoNoteMilkdownHandle> {
  const {
    root,
    defaultValue = '',
    readonly = false,
    onMarkdownChange,
    onUploadImage,
    resolveImageUrl,
    onLinkClick,
    onBracketTrigger,
  } = options;

  const featureConfigs: Record<string, unknown> = {
    [Crepe.Feature.Placeholder]: {
      text: '直接开始写作，点击上方工具栏，或输入 / 插入标题、表格、公式与双链…',
      mode: 'block',
    },
    [Crepe.Feature.Toolbar]: {
      boldLabel: '加粗',
      italicLabel: '斜体',
      strikethroughLabel: '删除线',
      codeLabel: '行内代码',
      linkLabel: '插入链接',
      latexLabel: '行内公式',
    },
    [Crepe.Feature.LinkTooltip]: {
      inputPlaceholder: '输入或粘贴链接地址…',
    },
    [Crepe.Feature.CodeMirror]: {
      searchPlaceholder: '搜索编程语言…',
      noResultText: '未找到匹配语言',
      previewLabel: '预览',
      previewOnlyByDefault: true,
      previewToggleText: (previewOnlyMode: boolean) => (previewOnlyMode ? '编辑源码' : '收起源码'),
    },
    [Crepe.Feature.Latex]: {
      inlineEditConfirm: '应用公式',
      katexOptions: { throwOnError: false, strict: false },
    },
    [Crepe.Feature.ImageBlock]: {
      inlineUploadPlaceholderText: '粘贴图片链接或上传本地图片',
      inlineUploadButton: '上传图片',
      inlineConfirmButton: '确认',
      blockUploadPlaceholderText: '粘贴图片链接或拖入本地图片',
      blockUploadButton: '上传本地图片',
      blockConfirmButton: '确认插入',
      blockCaptionPlaceholderText: '输入图片说明（可选）…',
      ...(onUploadImage
        ? {
            onUpload: onUploadImage,
            inlineOnUpload: onUploadImage,
            blockOnUpload: onUploadImage,
          }
        : {}),
      ...(resolveImageUrl ? { proxyDomURL: resolveImageUrl } : {}),
    },
    [Crepe.Feature.BlockEdit]: {
      textGroup: {
        label: '文本与标题',
        text: { label: '正文段落' },
        h1: { label: '一级标题' },
        h2: { label: '二级标题' },
        h3: { label: '三级标题' },
        h4: { label: '四级标题' },
        h5: null,
        h6: null,
        quote: { label: '引用块' },
        divider: { label: '分割线' },
      },
      listGroup: {
        label: '列表与待办',
        bulletList: { label: '无序列表' },
        orderedList: { label: '有序列表' },
        taskList: { label: '待办清单' },
      },
      advancedGroup: {
        label: '科研与多媒体',
        image: { label: '插入图片' },
        codeBlock: { label: '代码块' },
        table: { label: '可视化表格' },
        math: { label: 'LaTeX 数学公式' },
      },
      buildMenu: (builder: {
        addGroup: (key: string, label: string) => {
          addItem: (
            key: string,
            item: { label: string; icon: string; onRun: () => void },
          ) => void;
        };
      }) => {
        if (!onBracketTrigger) return;
        const g = builder.addGroup('donote-links', 'DoNote 知识库联动');
        g.addItem('donote-wikilink', {
          label: '关联笔记 / PDF 页码 / 视频双链',
          icon: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
          onRun: () => {
            onBracketTrigger();
          },
        });
      },
    },
  };

  const crepe = new Crepe({
    root,
    defaultValue,
    features: {
      [Crepe.Feature.Cursor]: true,
      [Crepe.Feature.ListItem]: true,
      [Crepe.Feature.LinkTooltip]: true,
      [Crepe.Feature.ImageBlock]: true,
      [Crepe.Feature.BlockEdit]: true,
      [Crepe.Feature.Placeholder]: true,
      [Crepe.Feature.Toolbar]: true,
      [Crepe.Feature.CodeMirror]: true,
      [Crepe.Feature.Table]: true,
      [Crepe.Feature.Latex]: true,
      [Crepe.Feature.TopBar]: false,
      [Crepe.Feature.AI]: false,
    },
    featureConfigs: featureConfigs as never,
  });

  if (onMarkdownChange) {
    crepe.on((listener) => {
      listener.markdownUpdated((_ctx, markdown, prevMarkdown) => {
        if (markdown !== prevMarkdown) {
          onMarkdownChange(markdown);
        }
      });
    });
  }

  await crepe.create();
  if (readonly) crepe.setReadonly(true);

  const getView = () => {
    try {
      return crepe.editor.ctx.get(editorViewCtx);
    } catch {
      return null;
    }
  };

  // 点击 donote:// 双链芯片或外链时，直接交由宿主跳转
  const onDomClick = (ev: MouseEvent) => {
    const target = ev.target as HTMLElement | null;
    const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!anchor || !onLinkClick) return;
    const href = anchor.getAttribute('href') || '';
    if (!href) return;
    if (href.startsWith('#donote-') || href.startsWith('donote://') || ev.ctrlKey || ev.metaKey) {
      ev.preventDefault();
      ev.stopPropagation();
      onLinkClick(href);
    }
  };

  // 监测输入 "[[" 触发多模态双链补全弹窗
  let lastBracketAt = 0;
  const onDomInput = () => {
    if (!onBracketTrigger) return;
    const view = getView();
    if (!view || !view.state.selection.empty) return;
    const { from } = view.state.selection;
    if (from < 2) return;
    const before = view.state.doc.textBetween(Math.max(0, from - 2), from, '\n', '\n');
    if (before === '[[' || before === '【【') {
      const now = Date.now();
      if (now - lastBracketAt > 300) {
        lastBracketAt = now;
        onBracketTrigger();
      }
    }
  };

  // 剪贴板粘贴本地图片自动落库
  const onDomPaste = (ev: ClipboardEvent) => {
    if (!onUploadImage || !ev.clipboardData) return;
    const imgFile = [...ev.clipboardData.files].find((f) => /^image\//i.test(f.type));
    if (!imgFile) return;
    ev.preventDefault();
    ev.stopPropagation();
    void onUploadImage(imgFile).then((savedSrc) => {
      if (savedSrc) handle.insertImage(savedSrc, imgFile.name || '粘贴图片');
    });
  };

  root.addEventListener('click', onDomClick, true);
  root.addEventListener('input', onDomInput);
  root.addEventListener('paste', onDomPaste, true);

  const handle: DoNoteMilkdownHandle = {
    getMarkdown() {
      return crepe.getMarkdown();
    },
    setMarkdown(markdown: string) {
      crepe.editor.action(replaceAll(String(markdown ?? '')));
    },
    insertMarkdown(markdown: string) {
      crepe.editor.action(insert(String(markdown ?? '')));
    },
    insertText(text: string) {
      const view = getView();
      if (!view) return;
      const { from, to } = view.state.selection;
      const tr = view.state.tr.insertText(String(text ?? ''), from, to);
      view.dispatch(tr.scrollIntoView());
      view.focus();
    },
    insertLink(label: string, href: string, opts = {}) {
      const view = getView();
      const text = String(label || href || '链接');
      if (!view) {
        crepe.editor.action(insert(`[${text}](${href}) `));
        return;
      }
      const { state } = view;
      let from = state.selection.from;
      const to = state.selection.to;
      if (opts.stripLeadingBrackets && from >= 2) {
        const before = state.doc.textBetween(from - 2, from, '\n', '\n');
        if (before === '[[' || before === '【【') {
          from -= 2;
        }
      }
      const linkMarkType = state.schema.marks.link;
      const canInsertInline = state.doc.resolve(from).parent.inlineContent;
      if (linkMarkType && canInsertInline) {
        let tr = state.tr.delete(from, to);
        const mark = linkMarkType.create({ href: String(href || '') });
        tr = tr.insert(from, state.schema.text(text, [mark]));
        tr = tr.insertText(' ', from + text.length);
        view.dispatch(tr.scrollIntoView());
        view.focus();
      } else {
        crepe.editor.action(insert(`\n\n[${text}](${href}) `));
        view.focus();
      }
    },
    insertImage(src: string, alt = '插图') {
      try {
        crepe.editor.action(callCommand(insertImageCommand.key, { src, alt }));
      } catch {
        crepe.editor.action(insert(`\n![${alt}](${src})\n`));
      }
    },
    getSelectionText() {
      const view = getView();
      if (!view) return '';
      const { from, to } = view.state.selection;
      return from === to ? '' : view.state.doc.textBetween(from, to, '\n');
    },
    replaceSelection(text: string) {
      const view = getView();
      if (!view) return;
      const { from, to } = view.state.selection;
      const tr = view.state.tr.insertText(String(text ?? ''), from, to);
      view.dispatch(tr.scrollIntoView());
      view.focus();
    },
    execCommand(cmd: string, payload?: unknown) {
      const run = (key: unknown, arg?: unknown) => {
        try {
          crepe.editor.action(callCommand(key as never, arg as never));
        } catch {}
      };
      switch (cmd) {
        case 'paragraph':
          run(turnIntoTextCommand.key);
          break;
        case 'heading':
          run(wrapInHeadingCommand.key, Number(payload) || 1);
          break;
        case 'bold':
          run(toggleStrongCommand.key);
          break;
        case 'italic':
          run(toggleEmphasisCommand.key);
          break;
        case 'strike':
          run(toggleStrikethroughCommand.key);
          break;
        case 'code':
          run(toggleInlineCodeCommand.key);
          break;
        case 'bulletList':
          run(wrapInBulletListCommand.key);
          break;
        case 'orderedList':
          run(wrapInOrderedListCommand.key);
          break;
        case 'taskList':
          crepe.editor.action(insert('\n- [ ] 待办事项\n'));
          break;
        case 'blockquote':
          run(wrapInBlockquoteCommand.key);
          break;
        case 'hr':
          run(insertHrCommand.key);
          break;
        case 'codeBlock':
          run(createCodeBlockCommand.key, '');
          break;
        case 'table':
          run(insertTableCommand.key, { row: 3, col: 3 });
          break;
        case 'math':
          crepe.editor.action(insert('\n$$\nE = mc^2\n$$\n'));
          break;
        case 'undo':
          run(undoCommand.key);
          break;
        case 'redo':
          run(redoCommand.key);
          break;
        default:
          break;
      }
    },
    setReadonly(value: boolean) {
      crepe.setReadonly(Boolean(value));
    },
    focus() {
      getView()?.focus();
    },
    async destroy() {
      root.removeEventListener('click', onDomClick, true);
      root.removeEventListener('input', onDomInput);
      root.removeEventListener('paste', onDomPaste, true);
      await crepe.destroy();
    },
  };

  return handle;
}
