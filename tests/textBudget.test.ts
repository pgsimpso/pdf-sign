import { describe, it, expect, vi, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { SettingsModal } from '../src/components/SettingsModal';
import { PdfWorkspace } from '../src/components/PdfWorkspace';
import { PageOverlay } from '../src/components/PageOverlay';
import { SignatureStudioModal } from '../src/components/SignatureStudioModal';
import type { AppSettings, PlacedStamp } from '../src/types';

const COMPONENTS_DIR = path.resolve(__dirname, '../src/components');

function countWords(text: string): number {
  const cleaned = text
    .replace(/&amp;|&apos;|&quot;|&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 0;
  return cleaned.split(' ').filter(Boolean).length;
}

/**
 * Evaluates all possible rendered text strings of a JSX child/expression subtree
 * using the real TypeScript TSX AST (so `=>` inside props never interferes).
 */
function getRenderedVariants(node: ts.Node): string[] {
  if (ts.isJsxText(node)) {
    const t = node.getText().replace(/\s+/g, ' ');
    return t.trim() ? [t] : [''];
  }

  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return [node.text];
  }

  if (ts.isTemplateExpression(node)) {
    let text = node.head.text;
    for (const span of node.templateSpans) {
      text += '2' + span.literal.text;
    }
    return [text];
  }

  if (ts.isJsxExpression(node)) {
    if (!node.expression) return [''];
    return getRenderedVariants(node.expression);
  }

  if (ts.isParenthesizedExpression(node)) {
    return getRenderedVariants(node.expression);
  }

  if (ts.isConditionalExpression(node)) {
    return [
      ...getRenderedVariants(node.whenTrue),
      ...getRenderedVariants(node.whenFalse),
    ];
  }

  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
    return ['', ...getRenderedVariants(node.right)];
  }

  if (ts.isJsxFragment(node)) {
    return combineChildVariants(node.children);
  }

  if (ts.isJsxElement(node)) {
    return combineChildVariants(node.children);
  }

  if (ts.isJsxSelfClosingElement(node)) {
    return [''];
  }

  // Known identifier / property access inside buttons or headings (e.g. preset.label, label, preset, signedSigFields)
  if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
    return ['Word'];
  }

  return [''];
}

function combineChildVariants(children: ts.NodeArray<ts.JsxChild>): string[] {
  let acc = [''];
  for (const child of children) {
    const nextVariants = getRenderedVariants(child);
    const combined: string[] = [];
    for (const prefix of acc) {
      for (const suffix of nextVariants) {
        const joined = `${prefix} ${suffix}`.replace(/\s+/g, ' ').trim();
        combined.push(joined);
      }
    }
    // Deduplicate to avoid combinatorial blowup
    acc = Array.from(new Set(combined));
  }
  return acc;
}

function getTagName(el: ts.JsxElement | ts.JsxSelfClosingElement): string {
  const tag = ts.isJsxElement(el) ? el.openingElement.tagName : el.tagName;
  return tag.getText();
}

function getStringAttr(
  el: ts.JsxElement | ts.JsxSelfClosingElement,
  attrName: string
): string | null {
  const attrs = ts.isJsxElement(el) ? el.openingElement.attributes : el.attributes;
  for (const prop of attrs.properties) {
    if (
      ts.isJsxAttribute(prop) &&
      prop.name.getText() === attrName &&
      prop.initializer &&
      ts.isStringLiteral(prop.initializer)
    ) {
      return prop.initializer.text;
    }
  }
  return null;
}

function parseComponentAsts(): Array<{ name: string; sourceFile: ts.SourceFile }> {
  return fs
    .readdirSync(COMPONENTS_DIR)
    .filter((f) => f.endsWith('.tsx'))
    .sort()
    .map((name) => {
      const fullPath = path.join(COMPONENTS_DIR, name);
      const code = fs.readFileSync(fullPath, 'utf-8');
      const sourceFile = ts.createSourceFile(
        fullPath,
        code,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX
      );
      return { name, sourceFile };
    });
}

describe('UI Strict Text Budget (TSX AST Enforced)', () => {
  const files = parseComponentAsts();

  it('keeps every heading (h1, h2, h3) strictly between 1 and 3 words', () => {
    const violations: string[] = [];

    for (const { name, sourceFile } of files) {
      const visit = (node: ts.Node) => {
        if (ts.isJsxElement(node)) {
          const tag = getTagName(node);
          if (tag === 'h1' || tag === 'h2' || tag === 'h3') {
            const variants = combineChildVariants(node.children);
            for (const text of variants) {
              const words = countWords(text);
              if (words < 1 || words > 3) {
                violations.push(`${name} <${tag}> (${words} words): "${text}"`);
              }
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sourceFile);
    }

    expect(violations).toEqual([]);
  });

  it('keeps every button strictly between 0 (icon-only) and 2 words across all render branches', () => {
    const violations: string[] = [];

    for (const { name, sourceFile } of files) {
      const visit = (node: ts.Node) => {
        if (ts.isJsxElement(node) && getTagName(node) === 'button') {
          const variants = combineChildVariants(node.children);
          for (const text of variants) {
            const words = countWords(text);
            if (words > 2) {
              violations.push(`${name} <button> (${words} words): "${text}"`);
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sourceFile);
    }

    expect(violations).toEqual([]);
  });

  it('keeps every empty state at max 5 words + at most 1 action button', () => {
    const violations: string[] = [];
    let emptyStatesChecked = 0;

    for (const { name, sourceFile } of files) {
      const visit = (node: ts.Node) => {
        if (ts.isJsxElement(node)) {
          const stateId = getStringAttr(node, 'data-empty-state');
          if (stateId) {
            emptyStatesChecked++;
            let buttonCount = 0;
            const copyParts: string[] = [];

            const inspectEmptyState = (child: ts.Node) => {
              if (ts.isJsxElement(child) && getTagName(child) === 'button') {
                buttonCount++;
                return; // Don't count button label as empty-state body copy
              }
              if (ts.isJsxText(child)) {
                const t = child.getText().replace(/\s+/g, ' ').trim();
                if (t) copyParts.push(t);
                return;
              }
              ts.forEachChild(child, inspectEmptyState);
            };
            ts.forEachChild(node, inspectEmptyState);

            const copyText = copyParts.join(' ');
            const words = countWords(copyText);
            if (buttonCount > 1) {
              violations.push(
                `${name} empty-state "${stateId}" has ${buttonCount} buttons (max 1)`
              );
            }
            if (words < 1 || words > 5) {
              violations.push(
                `${name} empty-state "${stateId}" has ${words} words (max 5): "${copyText}"`
              );
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sourceFile);
    }

    expect(emptyStatesChecked).toBeGreaterThanOrEqual(4);
    expect(violations).toEqual([]);
  });

  it('forbids prose paragraphs over 5 words anywhere in UI components', () => {
    const violations: string[] = [];

    for (const { name, sourceFile } of files) {
      const visit = (node: ts.Node) => {
        if (ts.isJsxElement(node) && getTagName(node) === 'p') {
          const variants = combineChildVariants(node.children);
          for (const text of variants) {
            const words = countWords(text);
            if (words > 5) {
              violations.push(`${name} <p> (${words} words): "${text}"`);
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sourceFile);
    }

    expect(violations).toEqual([]);
  });

  it('forbids static prose text blocks over 5 words anywhere in UI components', () => {
    const violations: string[] = [];

    for (const { name, sourceFile } of files) {
      const visit = (node: ts.Node) => {
        if (ts.isJsxText(node)) {
          const text = node.getText().replace(/\s+/g, ' ').trim();
          const words = countWords(text);
          if (words > 5) {
            violations.push(`${name} JsxText (${words} words): "${text}"`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sourceFile);
    }

    expect(violations).toEqual([]);
  });

  it('keeps total static JSX copy across all components under 140 words', () => {
    let totalWords = 0;

    for (const { sourceFile } of files) {
      const visit = (node: ts.Node) => {
        if (ts.isJsxText(node)) {
          totalWords += countWords(node.getText());
        }
        ts.forEachChild(node, visit);
      };
      visit(sourceFile);
    }

    expect(totalWords).toBeLessThanOrEqual(140);
  });
});

describe('UI Comprehension & Render Regressions', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const baseSettings: AppSettings = {
    defaultDateFormat: 'MM/DD/YYYY',
    defaultTextSizeMode: 'auto',
    defaultTextSizePt: 48,
    defaultTextFont: 'sans',
    defaultTextColor: '#172542',
    defaultTextBold: false,
    defaultTextItalic: false,
    activeSignatureId: null,
    activeInitialsId: null,
    autoCheckUpdates: false,
    updateChannel: 'stable',
    saveSessions: true,
    clearSessionOnExport: true,
    flattenOnExport: false,
  };

  it('SettingsModal mutes fixed stepper and uses neutral 14px Aa preview in Match PDF (auto) mode', () => {
    const autoHtml = renderToStaticMarkup(
      React.createElement(SettingsModal, {
        settings: baseSettings,
        isDesktop: true,
        updateState: null,
        sessionCount: 0,
        onClearSessions: () => {},
        onSave: () => {},
        onCheckUpdates: () => {},
        onDownloadUpdate: () => {},
        onInstallUpdate: () => {},
        onClose: () => {},
      })
    );

    expect(autoHtml).toContain('Match PDF');
    expect(autoHtml).toContain('opacity-60');
    expect(autoHtml).toContain('font-size:14px');
    expect(autoHtml).not.toContain('font-size:20px');
    expect(autoHtml).toContain('grid-cols-8');
    expect(autoHtml).toContain('Auto-save drafts');
    expect(autoHtml).toContain('Clear after export');
    expect(autoHtml).not.toContain('Delete draft on save');

    const fixedHtml = renderToStaticMarkup(
      React.createElement(SettingsModal, {
        settings: { ...baseSettings, defaultTextSizeMode: 'fixed', defaultTextSizePt: 48 },
        isDesktop: true,
        updateState: null,
        sessionCount: 0,
        onClearSessions: () => {},
        onSave: () => {},
        onCheckUpdates: () => {},
        onDownloadUpdate: () => {},
        onInstallUpdate: () => {},
        onClose: () => {},
      })
    );

    expect(fixedHtml).toContain('font-size:20px');
  });

  it('PdfWorkspace clearly distinguishes local drafts from exported PDFs', () => {
    const commonProps = {
      doc: {} as never,
      pages: [{ pageIndex: 0, width: 612, height: 792, rotation: 0 }],
      zoom: 1,
      stamps: [],
      selectedStampId: null,
      editingStampId: null,
      tool: 'select' as const,
      defaultDateFormat: 'MM/DD/YYYY' as const,
      lastSavedAt: '2026-05-05T12:00:00.000Z',
      onSelectStamp: () => {},
      onEditStamp: () => {},
      onUpdateStamp: () => {},
      onDeleteStamp: () => {},
      onManualPlace: () => {},
      onJumpToStamp: () => {},
      onCancelTool: () => {},
      scrollContainerRef: { current: null },
    };

    const draftHtml = renderToStaticMarkup(
      React.createElement(PdfWorkspace, {
        ...commonProps,
        saveStatus: 'saved',
        lastExportedAt: null,
        hasUnsavedChanges: true,
      })
    );
    expect(draftHtml).toContain('Draft saved');
    expect(draftHtml).not.toContain('>Saved<');

    const exportedHtml = renderToStaticMarkup(
      React.createElement(PdfWorkspace, {
        ...commonProps,
        saveStatus: 'saved',
        lastExportedAt: '2026-05-05T12:05:00.000Z',
        hasUnsavedChanges: false,
      })
    );
    expect(exportedHtml).toContain('Exported');

    const errorHtml = renderToStaticMarkup(
      React.createElement(PdfWorkspace, {
        ...commonProps,
        saveStatus: 'error',
        lastExportedAt: null,
        hasUnsavedChanges: true,
      })
    );
    expect(errorHtml).toContain('Draft unsaved');
  });

  it('PageOverlay quick-date popover deduplicates identical formatted dates on month === day', () => {
    const dateStamp: PlacedStamp = {
      id: 'date-1',
      pageIndex: 0,
      kind: 'date',
      rect: { x: 0.2, y: 0.2, width: 0.2, height: 0.04 },
      text: '05/05/2026',
    };
    const renderOverlay = () =>
      renderToStaticMarkup(
        React.createElement(PageOverlay, {
          pageIndex: 0,
          pageInfo: { pageIndex: 0, width: 612, height: 792, rotation: 0 },
          pageWidthPx: 612,
          pageHeightPx: 792,
          stamps: [dateStamp],
          selectedStampId: 'date-1',
          editingStampId: 'date-1',
          tool: 'select',
          defaultDateFormat: 'MM/DD/YYYY',
          onSelectStamp: () => {},
          onEditStamp: () => {},
          onUpdateStamp: () => {},
          onDeleteStamp: () => {},
          onManualPlace: () => {},
        })
      );

    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 5, 12, 0, 0)); // May 5, 2026
    const sameDayHtml = renderOverlay();
    expect(sameDayHtml.match(/>05\/05\/2026</g)?.length).toBe(1);
    expect(sameDayHtml).toContain('>2026-05-05<');
    expect(sameDayHtml).toContain('>May 5, 2026<');
    expect(sameDayHtml).toContain('col-span-2');

    vi.setSystemTime(new Date(2026, 8, 30, 12, 0, 0)); // Sep 30, 2026
    const diffDayHtml = renderOverlay();
    expect(diffDayHtml).toContain('>09/30/2026<');
    expect(diffDayHtml).toContain('>2026-09-30<');
    expect(diffDayHtml).toContain('>Sep 30, 2026<');
    expect(diffDayHtml).toContain('>30/09/2026<');
  });

  it('SignatureStudioModal renders visual color swatches for initials ink selection', () => {
    const html = renderToStaticMarkup(
      React.createElement(SignatureStudioModal, {
        signatures: [],
        activeSignatureId: null,
        activeInitialsId: null,
        initialMode: 'initials',
        onSelectSignature: () => {},
        onSaveSignature: () => {},
        onDeleteSignature: () => {},
        onClose: () => {},
      })
    );
    expect(html).toContain('aria-label="Navy"');
    expect(html).toContain('aria-label="Black"');
    expect(html).toContain('aria-label="Blue"');
    expect(html).not.toContain('>navy<');
    expect(html).not.toContain('>black<');
    expect(html).not.toContain('>blue<');
  });
});
