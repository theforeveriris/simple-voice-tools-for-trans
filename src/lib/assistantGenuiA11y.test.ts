import { describe, it, expect } from 'vitest';
import { auditGenUiA11y, genUiA11yIssueKeys } from './assistantGenuiA11y';

describe('auditGenUiA11y', () => {
  it('正常的组件没有问题', () => {
    const report = auditGenUiA11y('<button aria-label="运行">运行</button><p>说明</p>');
    expect(report.hasIssues).toBe(false);
  });

  it('按钮有文本内容时不算缺名称', () => {
    const report = auditGenUiA11y('<button>确定</button>');
    expect(report.issues).not.toContain('unnamed-control');
  });

  it('空的交互元素缺可读名称', () => {
    const report = auditGenUiA11y('<button></button><input type="text">');
    expect(report.issues).toContain('unnamed-control');
  });

  it('div 冒充按钮被指出', () => {
    const report = auditGenUiA11y('<div onclick="doIt()">点我</div>');
    expect(report.issues).toContain('fake-button');
  });

  it('带 role 的 div 不算冒充按钮', () => {
    const report = auditGenUiA11y('<div role="button" onclick="doIt()">点我</div>');
    expect(report.issues).not.toContain('fake-button');
  });

  it('跳过 h1/h2 后的深层标题被指出', () => {
    expect(auditGenUiA11y('<h3>标题</h3>').issues).toContain('heading-order');
    expect(auditGenUiA11y('<h2>标题</h2><h3>子标题</h3>').issues).not.toContain('heading-order');
  });

  it('组件自己声明 lang 被指出', () => {
    expect(auditGenUiA11y('<html lang="en">x</html>').issues).toContain('missing-lang');
  });

  it('问题映射到 i18n 键', () => {
    const keys = genUiA11yIssueKeys(['unnamed-control', 'fake-button']);
    expect(keys).toEqual(['assistant.genuiA11yUnnamed', 'assistant.genuiA11yFakeButton']);
  });
});
