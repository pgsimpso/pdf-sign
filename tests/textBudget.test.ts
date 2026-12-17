import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import ts from 'typescript';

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
});
