import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import ts from 'typescript';

const COMPONENTS_DIR = path.resolve(__dirname, '../src/components');

function parseComponentAsts(): Array<{ name: string; sourceFile: ts.SourceFile }> {
  return fs
    .readdirSync(COMPONENTS_DIR)
    .filter((f) => f.endsWith('.tsx'))
    .sort()
    .map((name) => {
      const fullPath = path.join(COMPONENTS_DIR, name);
      const code = fs.readFileSync(fullPath, 'utf-8');
      const sourceFile = ts.createSourceFile(fullPath, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      return { name, sourceFile };
    });
}

function getTagName(el: ts.JsxElement | ts.JsxSelfClosingElement): string {
  return (ts.isJsxElement(el) ? el.openingElement.tagName : el.tagName).getText();
}

function getAttr(
  el: ts.JsxElement | ts.JsxSelfClosingElement,
  attrName: string
): ts.JsxAttribute | undefined {
  const attrs = ts.isJsxElement(el) ? el.openingElement.attributes : el.attributes;
  for (const prop of attrs.properties) {
    if (ts.isJsxAttribute(prop) && prop.name.getText() === attrName) {
      return prop;
    }
  }
  return undefined;
}

function getStringAttr(el: ts.JsxElement | ts.JsxSelfClosingElement, attrName: string): string | null {
  const attr = getAttr(el, attrName);
  if (!attr?.initializer) return null;
  if (ts.isStringLiteral(attr.initializer)) return attr.initializer.text;
  if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
    if (ts.isStringLiteral(attr.initializer.expression)) return attr.initializer.expression.text;
    if (attr.initializer.expression.kind === ts.SyntaxKind.TrueKeyword) return 'true';
  }
  return null;
}

function hasAnyVisibleText(node: ts.Node): boolean {
  if (ts.isJsxText(node)) return node.getText().trim().length > 0;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text.trim().length > 0;
  if (ts.isTemplateExpression(node)) return true;
  if (ts.isJsxExpression(node) && node.expression) {
    if (ts.isIdentifier(node.expression) || ts.isPropertyAccessExpression(node.expression)) return true;
    return hasAnyVisibleText(node.expression);
  }
  if (ts.isConditionalExpression(node)) {
    return hasAnyVisibleText(node.whenTrue) || hasAnyVisibleText(node.whenFalse);
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
    return hasAnyVisibleText(node.right);
  }
  if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
    return node.children.some((c) => hasAnyVisibleText(c));
  }
  return false;
}

describe('UI Accessibility Guardrails (TSX AST Enforced)', () => {
  const files = parseComponentAsts();

  it('requires every *Modal.tsx component to expose role="dialog" and aria-modal="true"', () => {
    const violations: string[] = [];
    const modalFiles = files.filter((f) => f.name.endsWith('Modal.tsx'));
    expect(modalFiles.length).toBeGreaterThanOrEqual(2);

    for (const { name, sourceFile } of modalFiles) {
      let hasDialog = false;
      const visit = (node: ts.Node) => {
        if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
          if (getStringAttr(node, 'role') === 'dialog' && getStringAttr(node, 'aria-modal') === 'true') {
            hasDialog = true;
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sourceFile);
      if (!hasDialog) {
        violations.push(`${name} is missing role="dialog" + aria-modal="true"`);
      }
    }

    expect(violations).toEqual([]);
  });

  it('requires every <input type="range"> to have an aria-label or id', () => {
    const violations: string[] = [];

    for (const { name, sourceFile } of files) {
      const visit = (node: ts.Node) => {
        if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
          if (getTagName(node) === 'input' && getStringAttr(node, 'type') === 'range') {
            if (!getAttr(node, 'aria-label') && !getAttr(node, 'id')) {
              violations.push(`${name}: <input type="range"> missing aria-label or id`);
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sourceFile);
    }

    expect(violations).toEqual([]);
  });

  it('requires every icon-only <button> to have aria-label or title', () => {
    const violations: string[] = [];

    for (const { name, sourceFile } of files) {
      const visit = (node: ts.Node) => {
        if (ts.isJsxElement(node) && getTagName(node) === 'button') {
          if (!hasAnyVisibleText(node) && !getAttr(node, 'aria-label') && !getAttr(node, 'title')) {
            const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
            violations.push(`${name}:${line + 1}: icon-only <button> missing aria-label or title`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sourceFile);
    }

    expect(violations).toEqual([]);
  });

  it('forbids non-semantic clickable <div> elements unless they are event-propagation guards or interactive canvas/stamp surfaces', () => {
    const violations: string[] = [];

    for (const { name, sourceFile } of files) {
      if (name === 'PageOverlay.tsx') continue; // Canvas/stamp surface uses pointer drag + tabIndex
      const visit = (node: ts.Node) => {
        if (ts.isJsxElement(node) && getTagName(node) === 'div') {
          const onClickAttr = getAttr(node, 'onClick');
          if (onClickAttr) {
            const hasRole = Boolean(getAttr(node, 'role'));
            const hasTabIndex = Boolean(getAttr(node, 'tabIndex'));
            const handlerText = onClickAttr.getText(sourceFile);
            const isStopPropagationOnly = /^\s*onClick=\{\(e\)\s*=>\s*e\.stopPropagation\(\)\}\s*$/.test(handlerText);
            if (!isStopPropagationOnly && !(hasRole && hasTabIndex)) {
              const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
              violations.push(`${name}:${line + 1}: <div onClick> must be a <button> or expose role + tabIndex`);
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sourceFile);
    }

    expect(violations).toEqual([]);
  });

  it('isolates PdfWorkspace stacking context below TopBar so placed stamps never paint over header menus', () => {
    const topBarCode = fs.readFileSync(path.join(COMPONENTS_DIR, 'TopBar.tsx'), 'utf-8');
    const workspaceCode = fs.readFileSync(path.join(COMPONENTS_DIR, 'PdfWorkspace.tsx'), 'utf-8');

    expect(topBarCode).toMatch(/<header[^>]*\bz-40\b/);
    expect(workspaceCode).toMatch(/\bisolate\b[^"']*\bz-0\b|\bz-0\b[^"']*\bisolate\b/);
  });
});
